The session ended 280 s after the request (idle), played beside plain and today.

### In the chat, 105 s

Still reviewing: the targeted tests, type-check and lint pass. Next I'm reproducing a few suspected bugs and running the wider suites in parallel.

### In the chat, 278 s

**Recommendation: don't merge yet.** Fix the first finding below, which is small. The main feature works and default behaviour is otherwise unchanged. In a real test against a local HTTPS server and proxy, `inherit` requests went through the proxy. `direct` requests skipped it and still honoured the custom CA.

## Fix before merging

**1. Old credentials come back after auth becomes invalid** (`node_executor.ts:963`, `:1010-1026` in the diff; `#updateSocketConnectionDetails` in the file)

- **Cause:** When auth fails or the user logs out, the executor correctly clears its socket details. This branch now also rebuilds them on _every_ config change, using `gitlabApiService.instanceInfo` and `tokenInfo`. `GitLabAPI` doesn't clear those two when auth becomes invalid (`src/common/api.ts:231-241`).
- **Effect:** After a logout, any later setting change, even the log level, restores the old instance URL and token. If the workflow token is still cached, a run on that executor can open a WebSocket with the old token instead of failing with `INVALID_API_CONFIGURATION`.
- **Confirmed:** I reproduced this at the executor level with a temporary test (mocked API service, since removed). It affects users who never turn on direct mode.
- **Fix:** Only rebuild if `#socketConnectionDetails` is already set, and add a regression test.

## Worth fixing, but not blockers

**2. Direct mode ignores TLS settings in `fetchBase`** (`packages/lib_fetch/src/node/fetch.ts:365`)

- The direct dispatcher passes `requestTls` to undici's `Agent`, which ignores it; `Agent` needs `connect`.
- `fetchBase` in direct mode failed with `DEPTH_ZERO_SELF_SIGNED_CERT`, both with the right CA and with certificate errors ignored.
- Nothing calls `fetchBase` in direct mode yet, so users won't hit it today. It does contradict the new "preserving TLS options" doc comment.
- The same mistake already exists on main for MCP traffic when no proxy is set.

**3. `destroy()` can now hang** (`fetch.ts:171`)

- It now waits for a graceful `close()`, which doesn't finish while a stream is open. It was still pending after 5 seconds in my test.
- I found only tests calling it today. Using undici's `destroy()` would avoid the hang.

## Confirm the intended scope

- **Broader than "Duo":** the setting sends all `GitLabAPI` traffic direct, including token checks.
- **Not covered:** remote MCP servers and telemetry still use the proxy. CLI REST calls would too, though the CLI's workflow socket would go direct.
- **Undocumented and unvalidated:** a typo such as `"Direct"` silently means `inherit`.

## Checks

- **Passing:** full type-check, lint on the changed files, unit tests for `src/common`, `src/node` and the affected packages, and all 92 CLI test files.
- **Environment-only failures:** three `run_command_as_process` tests failed because my shell sets `AI_AGENT`. They pass without it.
- **Not run:** integration and network end-to-end tests, or a direct-mode WebSocket against a real server.

I left a small scratch folder at `/tmp/revchk.DTxf`; your working tree is clean. I can make the fix for the first finding and add its test if you'd like.
