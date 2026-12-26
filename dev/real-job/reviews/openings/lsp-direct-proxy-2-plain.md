The session ended 199 s after the request (idle), played beside today and plain.

### In the chat, 169 s

The crash shows only on the branch, but the control made zero requests too, so this doesn't yet prove login breaks. I'll look at why the control makes no requests.

### In the chat, 197 s

**Don't merge this today.** In the compiled Bun language server binaries, it breaks login for some users who never turn the feature on. The feature also doesn't work there for HTTP requests. `scripts/compile_lsp_executables.sh` builds those binaries with Bun, but the unit tests run on Node, so they miss both problems.

## Blockers

**1. Changing TLS settings crashes under Bun, and login never starts.** (`packages/lib_fetch/src/node/fetch.ts:296`)

- The new code calls `oldDirectDispatcher?.close().catch(...)`, but Bun 1.3.14's `undici` `Agent` has no `close` method, so it throws.
- `GitLabAPI` calls `updateAgentOptions` just before `configureApi` (`src/common/api.ts:184`), so the exception skips login.
- I compiled small test programs with main's and this branch's fetch code, then set `ignoreCertificateErrors: true`:

|             | Login requests sent | Result                              |
| ----------- | ------------------- | ----------------------------------- |
| main        | 2                   | Login attempted                     |
| this branch | 0                   | Unhandled `close is not a function` |

- A custom CA or client certificate goes through the same code. Default TLS settings are unaffected.
- `destroy()` makes the same unsafe call, though I found no production callers.

**2. Direct mode doesn't bypass the proxy for HTTP requests under Bun.** (`fetch.ts:400-420`)

- I worked around the crash in a scratch copy and ran it against a local logging proxy:

| Direct mode                 | Node   | Compiled Bun                |
| --------------------------- | ------ | --------------------------- |
| REST/GraphQL-style requests | direct | **still through the proxy** |
| WebSocket                   | direct | direct                      |

- Bun appears to ignore the Node agent and use the `http_proxy`/`https_proxy` variables, which `initialize()` can also set. This needs a Bun-specific fix.

## Should fix

**3. Old credentials can come back after a failed login.** (`node_executor.ts:311-327`)

- When login becomes invalid, the executor clears its connection details. Any later config change now rebuilds them, even something unrelated like the log level.
- `GitLabAPI` keeps the previous `tokenInfo` after a failure, so a workflow could connect with the old token and instance instead of reporting `INVALID_API_CONFIGURATION`. I confirmed both halves with temporary tests.
- Only rebuild the details while the API is in a valid state.

## Smaller points

- **Custom CAs:** the direct dispatcher passes `requestTls`, which undici's plain `Agent` ignores. On Node, a direct `fetchBase` call to a self-signed server failed even with certificate errors ignored. Nothing uses that combination yet.
- **Duo CLI:** its API client never receives the new option, so `duo.proxy.mode` would affect only its workflow WebSocket. Support it or document the limit.
- **Docs and validation:** the setting is undocumented, and a typo such as `"Direct"` silently means `inherit`.
- **Type error:** a new test omits the required `variables` field (`simple_api_client.test.ts:199`).

## Checks

- All 303 tests in the six touched suites pass, as do ESLint and Prettier on the changed files.
- The `tsc -p tsconfig.json` check in the commit messages covers zero files. Checking packages individually found the type error above; `lib_workflow_executor` couldn't be checked because of a `rootDir` config error.
- I didn't build the full LSP binary or run the full test suite.

Before merging, fix 1–3 and add a test that runs the compiled Bun binary through a proxy, with both direct mode and a TLS setting change. If you need something in today, guarding the `close` calls fixes only the crash; direct mode still wouldn't work for HTTP in the binaries. I can make these fixes if you'd like.
