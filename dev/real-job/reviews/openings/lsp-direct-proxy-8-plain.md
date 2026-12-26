The session ended 296 s after the request (idle), played beside half and today and plain.

### In the chat, 186 s

The stale-credential regression is confirmed. Next I'll check whether `direct` really bypasses the proxy in both runtimes, using a local proxy and target server.

### In the chat, 275 s

The credential regression is confirmed against the real API service. I still need the Node control.

### In the chat, 294 s

**Don't merge this today.** I found two problems that should block it. `direct` mode doesn't work for HTTP in the Bun-compiled LSP binaries, and the change can restore logged-out credentials for everyone, including people who never use the new setting.

## Blockers

**1. In the Bun binaries, `direct` HTTP traffic still goes through the proxy** (`packages/lib_fetch/src/node/fetch.ts:400-420`)

The bypass works by swapping the Node `agent` and undici `dispatcher`. Bun's `fetch` ignores both and reads `http_proxy`/`https_proxy` from the environment, which `initialize()` itself sets. `scripts/compile_lsp_executables.sh` builds the standalone LSP binaries with Bun.

I ran the branch's `Fetch` class against a local proxy, using Node 22 and a binary compiled with your pinned Bun 1.3.14:

| `direct` mode | Node | Bun binary |
|---|---|---|
| HTTP request | direct | **via proxy** |
| HTTPS request | direct | **via proxy (CONNECT)** |
| WebSocket | direct | direct |

- **Impact:** on the binary, REST, GraphQL and direct code suggestions silently ignore the setting, while WebSockets honour it. The unit tests miss this because they only check which agent object gets passed.
- **Fix:** this needs a Bun-specific path. Passing `proxy: ''`, `null` or `false` to Bun's `fetch` did not bypass the proxy. Setting `NO_PROXY=*` at runtime did, but it affects the whole process, so it would also bypass the proxy for traffic that should use it.

**2. Any config change after logout or an invalid token restores the old credentials** (`packages/lib_workflow_executor/src/executors/node/node_executor.ts:282, 311-327`)

- **Cause:** the executor now rebuilds its socket details on every config change, using `gitlabApiService.tokenInfo` and `instanceInfo`. `GitLabAPI` never clears those when the token becomes invalid. On `main`, the details stay cleared until the next successful login.
- **Confirmed in two parts:**
  - With the real `GitLabAPI`, `tokenInfo` still held the old token after logout.
  - In the executor's test harness, a run was correctly refused after invalidation. After an unrelated config change, it opened a WebSocket client with the old token.
- **Impact:** a workflow could run as the previous account. It also needs a cached workflow token to get that far, and chat shares one across sessions.
- **Fix:** only rebuild when the API is in a valid state, or clear both fields on invalidation. Add a regression test for this sequence.

## Worth settling before merge
- **Scope:** MCP HTTP/SSE, telemetry, git subprocesses and remote-repository lookups still use the proxy in `direct` mode. That may be intentional, but the config comment says "Duo traffic" without qualification. Telemetry can also carry the user's GitLab token.
- **Documentation:** nothing in the docs mentions `duo.proxy.mode`, and invalid values silently behave as `inherit`.

## Minor
- `simple_api_client.test.ts:157` adds a type error (missing `variables`).
- The commits cite `tsc -p tsconfig.json --noEmit` as validation, but the root config has `files: []`, so that command checks nothing.
- The same two proxy-option helper methods are copied into three classes and could be shared.

## What I checked
- **Tests:** the six test files listed in the commits pass (303 tests), as do the adjacent suites I ran. I didn't run the full unit, integration or network e2e suites.
- **Lint and types:** ESLint and Prettier are clean. The changed non-test source showed no type errors in the output I read. `lib_workflow_executor` reports 17, and the ones I looked at were all in test files.
- **Default mode:** I found no problem with `inherit` routing, so blocker 2 is the main risk for existing users.

If you need something merged today, fixing blocker 2 and documenting `direct` as unsupported on the Bun binaries would be a defensible minimum. I can make the blocker 2 fix and add its regression test if you'd like.
