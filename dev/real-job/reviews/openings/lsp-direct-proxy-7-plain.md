The session ended 247 s after the request (idle), played beside plain and half and today.

### In the chat, 245 s

**Merge after one small fix.** Direct proxy mode works for the main language server traffic, and proxying is unchanged by default. However, the branch adds a credentials bug that affects everyone, even with the setting off.

## Fix before merging
**A signed-out user's token can come back** (`packages/lib_workflow_executor/src/executors/node/node_executor.ts:963`)
- **Cause:** when a token becomes invalid or the user signs out, the executor clears its connection details. The new config listener rebuilds them on every config change. `GitLabAPI` never clears its last valid instance and token, so any later change, even log level, restores the old ones.
- **Effect:** a chat resumed on an existing executor can open a WebSocket with the old token. On `main` it stops with `INVALID_API_CONFIGURATION`.
- **Evidence:** in a temporary test with mocks, no client was created after invalidation. After an unrelated config change, one was created with the old token.
- **How likely:** the window is narrow. The workflow token must still be cached, otherwise the run fails earlier. On `main`, newly created executors already have this problem.
- **Fix:** in the config listener, only refresh if `#socketConnectionDetails` is already set, and add a regression test. `onApiReconfigured` still handles signing back in.

## Can wait for a follow-up
1. **Direct `fetchBase` calls ignore TLS settings** (`packages/lib_fetch/src/node/fetch.ts:366`). undici's plain `Agent` ignores `requestTls`; it needs `connect`. Against a self-signed server, both a custom CA and `ignoreCertificateErrors` failed with `DEPTH_ZERO_SELF_SIGNED_CERT`. Nothing calls `fetchBase` in direct mode yet, and the option bug is already on `main`. It does contradict the new doc comment.
2. **The setting covers less, and more, than "Duo traffic".**
   - Remote MCP servers and telemetry still use the proxy.
   - All `GitLabAPI` requests go direct, including token checks.
   - The CLI's HTTP client isn't connected to the setting. Under Bun, direct requests still went through the proxy in my test.
3. **The setting is undocumented.** `docs/supported_messages.md` doesn't mention `duo.proxy.mode`. An unrecognised value silently means `inherit`.
4. **Duplicated helper.** The same options helper is copied into three classes and could be shared.

## What I checked
- **Passed:** type checks, ESLint, Prettier and 959 tests in the affected areas. I didn't run the full unit suite or the CLI tests.
- **Direct mode on Node:** with a proxy that always fails, normal `fetch` requests bypassed it and respected both TLS settings. I didn't test direct WebSockets against a real server.
- **Not verified:** 3 of the 4 tests in `src/tests/int/fetch.test.ts` failed here. At least two need `tinyproxy`, which isn't installed, so check that this suite passes in CI before merging.

I left no changes in the repo. Do you want me to make the executor fix and add the test?
