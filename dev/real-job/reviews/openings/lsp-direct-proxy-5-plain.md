The session ended 337 s after the request (idle), played beside today and half and plain.

### In the chat, 11 s

The diff is clear. Next I'll check its callers, coverage and runtime behaviour.

### In the chat, 49 s

Types check. Next: the config event path, the executor's lifecycle, and the test and lint runs.

### In the chat, 336 s

**Don't merge yet: there is one regression to fix first, and the fix is small.** The proxy bypass itself works, and `inherit` remains the default.

## Must fix
**Old credentials come back after logout or an invalid token** (`packages/lib_workflow_executor/src/executors/node/node_executor.ts:311`)

- **Cause:** When the API becomes invalid, the executor clears its WebSocket details. The new config-change listener then rebuilds them on *any* settings change, even just the log level. It reads `instanceInfo` and `tokenInfo`, which `GitLabAPI` never clears on failure.
- **Scope:** This affects everyone, not just users of direct mode.
- **Reproduced:** I marked the API invalid, changed a setting, then ran a workflow:
  - **`main`:** refuses with `INVALID_API_CONFIGURATION`.
  - **This branch:** creates a WebSocket client with the old token.
- **When it matters:** A new workflow normally fails earlier, when it tries to fetch its token. From reading the code, chat is the most exposed because it reuses a cached workflow token. After a logout, it could reconnect as the previous account.
- **Fix:** On config change, rebuild only if `#socketConnectionDetails` already exists, reusing its URL and token. Add a test for "invalid, then config change".

## Should fix, but not blocking
**Direct mode ignores TLS settings in `fetchBase`** (`packages/lib_fetch/src/node/fetch.ts:365`)
- The direct dispatcher passes `requestTls`, but undici's `Agent` only reads `connect`. Custom CAs and `ignoreCertificateErrors` are therefore dropped, although the docs comment says they are preserved.
- With a local proxy and a custom CA, `get` worked in direct mode, but `fetchBase` failed with `DEPTH_ZERO_SELF_SIGNED_CERT`.
- Nothing calls `fetchBase` in direct mode today. `main` already has the same flaw when no proxy is set, which affects remote MCP servers.
- The new test misses this because it only checks `agent`, not `dispatcher`.

## Confirm or follow up
- **What direct mode covers:** Remote MCP servers and Snowplow telemetry still use the proxy. The Duo CLI's REST calls would too, though its workflow WebSocket honours the setting. That fits the "LSP traffic" title, but the config comment says "Duo traffic".
- **Documentation:** `duo.proxy.mode` is missing from `docs/supported_messages.md`, so client authors won't find it. Unrecognised values silently act as `inherit`.

## Checks
- **Passed:** type-check, lint and formatting, the 303 tests in the changed test files, 1,568 tests in a wider run (some overlap), and the CLI API service tests. The branch merges cleanly with `main`.
- **Not verified:** three of the four fetch integration tests failed because this sandbox has no `tinyproxy` or internet access. Check those in CI. I also didn't test a live WebSocket connection in direct mode.

I removed my temporary test files from the repo. If you want to merge today, I can make the executor fix and add its test now.
