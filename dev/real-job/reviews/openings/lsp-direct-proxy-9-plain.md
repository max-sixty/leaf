The session ended 481 s after the request (idle), played beside today and plain and half.

### In the chat, 14 s

The core wiring is clear. Next I'm checking the callers that weren't changed, the TLS claim, and the executor's stale-state behaviour.

### In the chat, 288 s

All three suspicions are confirmed. Last step: see whether the CLI itself crashes end to end, check that Bun is how the LSP binary ships, and run the CLI suite.

### In the chat, 418 s

The CLI suite passes. My CLI repro used the wrong entry file (it's `index.tsx`), so I'm rerunning it, with `main`'s fetch file as the control.

### In the chat, 435 s

The entry point needs a build-time constant, so I'll define it and rerun the same comparison.

### In the chat, 479 s

**Don't merge this today.** It crashes the Bun-compiled CLI at startup for anyone who has turned certificate checks off, even if they never touch the new setting. On Bun, `direct` mode also doesn't bypass the proxy for HTTP requests. The language server binaries are compiled with Bun too (`scripts/compile_lsp_executables.sh`).

## Blockers

**1. Changing TLS settings throws on Bun** (`packages/lib_fetch/src/node/fetch.ts:296`)
- **Cause:** Bun replaces `undici` with its own version, whose dispatchers have no `close()`. `oldDirectDispatcher?.close()` therefore throws a `TypeError`.
- **CLI:** with `NODE_TLS_REJECT_UNAUTHORIZED=0`, startup dies in `#configureNetwork`. With `main`'s `fetch.ts` swapped in, it gets past that point to the token check.
- **Language server:** from reading the code, the same throw happens in the config listener before `configureApi` (`src/common/api.ts:184`). The first config that sets a custom CA, or ignores certificate errors, would leave the user unauthenticated until another config change arrives.
- **Also affected:** `destroy()` throws on Bun for the same reason, but only tests call it today.
- **Fix:** check that `close` exists before calling it, and add a test that runs on Bun.

**2. `direct` mode still uses the proxy for HTTP on Bun**
- **Cause:** Bun's fetch reads the proxy environment variables and ignores the `agent` and `dispatcher` options this change relies on.

| Request in `direct` mode | Node | Bun 1.3.14 |
|---|---|---|
| HTTP(S) `get` | bypasses proxy | **goes through proxy** |
| WebSocket | bypasses proxy | bypasses proxy |

- **Fix:** Bun needs its own way to bypass the proxy. The current tests only check which agent object is passed, so they can't catch this.

## Should fix

**3. Rejected credentials come back** (`node_executor.ts:281`, `310-326`)
- When a token is rejected, the executor clears its connection details. Any later config change now rebuilds them from `GitLabAPI`, which never clears its old instance and token.
- In a temporary test, a workflow that was correctly refused after invalidation opened a client after an unrelated config change. On `main`, config changes don't touch these details.
- **Fix:** only refresh the details if they already exist, or clear the stored values when the token is rejected.

**4. The direct dispatcher ignores TLS settings** (`fetch.ts:365`, `422`)
- It passes `requestTls`, which undici's `Agent` ignores; it needs `connect`.
- On Node, `fetchBase` in `direct` mode failed with `DEPTH_ZERO_SELF_SIGNED_CERT`, both with a custom CA and with certificate checks off.
- Nothing calls `fetchBase` in `direct` mode yet, but this contradicts the documented promise to preserve TLS options.

## Worth clarifying
- **Coverage:** remote MCP servers, telemetry, git remote lookups and the CLI's own API client still use the proxy. The config comment says "Duo traffic", so either narrow that wording or cover them.
- **Documentation:** the new `duo.proxy.mode` setting isn't documented.

## Checks
- **Passing:** type-check, ESLint, Prettier, 930 affected unit tests and all 92 CLI test files. None of them caught the problems above.
- **Not run:** the network end-to-end suite, which needs real GitLab services. Run `test:network-e2e:bun` before merging a fix.

The blocker 1 fix is small, but blocker 2 needs a design decision. If you need something in today, you could fix 1, 3 and 4 and state that `direct` mode is Node-only for now. That only makes sense if the users asking for it aren't on the compiled binaries.

I left the working tree unchanged; my test scripts are in `/tmp/probe`.
