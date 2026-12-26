The session ended 338 s after the request (idle), played beside half and plain and today.

### In the chat, 14 s

The core transport logic is clear. Next I'm checking its consumers, the listener ordering and the TLS options, and running the tests.

### In the chat, 177 s

Key questions now: does `direct` really bypass the proxy in the Bun build that ships, are TLS options preserved, and can an executor be revived with stale credentials after the token is invalidated?

### In the chat, 292 s

My harness had two problems: the mock token payload was invalid, and the servers shared a process with the Bun client. I'll fix both by running the servers in a separate Node process.

### In the chat, 312 s

Both Bun problems show up clearly. The branch vs main comparison still needs the build-time version define, so one more quick run.

### In the chat, 337 s

**Don't merge this today.** In the Bun-compiled language server binary, this branch breaks sign-in for users with custom certificate settings, and `direct` mode still sends HTTP requests through the proxy. The unit tests miss both because they run on Node.

## Blockers

**1. Custom certificate settings crash API setup in the Bun binary** (`packages/lib_fetch/src/node/fetch.ts:296`)
- **Cause:** Bun replaces `undici` with a stub whose `Agent` has no `.close()`. The new `oldDirectDispatcher?.close()` call therefore throws before the API client is configured.
- **Who it affects:** anyone who sets `ignoreCertificateErrors` or a custom CA, cert or key, even if they never use `direct`. The CLI calls the same method.
- **`destroy()`:** it makes the same `.close()` call, but I found no production callers.

I compiled the real API client with Bun 1.3.14 and ran it against a local mock server:

| | Default settings | `ignoreCertificateErrors: true` |
|---|---|---|
| main | API valid | API valid |
| this branch | API valid | **Unhandled rejection, API not valid** |

**2. `direct` mode doesn't bypass the proxy for HTTP requests in the Bun binary** (`packages/lib_fetch/src/node/fetch.ts:400-420`)
- **Cause:** the change only swaps `agent` and `dispatcher`, which Bun's fetch appears to ignore. It uses the `http_proxy`/`https_proxy` variables that `initialize()` sets.
- **Result:** with `direct` set, every HTTP and HTTPS request still reached my test proxy. WebSockets did go direct, so users would get a mix of the two.
- **On Node:** `direct` works for both HTTP requests and WebSockets.

## Should fix

**3. A workflow executor can reuse old credentials after the token is rejected** (`node_executor.ts:310-326`)
- **Cause:** an invalid token clears the connection details, but any later config change now rebuilds them. `GitLabAPI` never clears its old `instanceInfo` and `tokenInfo`.
- **Result:** in a temporary test, an unrelated log-level change made the executor open a client with the old token. On main, the config listener doesn't touch these details, so the user gets the "invalid API configuration" error.
- **Fix:** only rebuild if connection details already exist, or check that the API state is valid.

**4. `fetchBase` in `direct` mode ignores custom TLS settings on Node** (`fetch.ts:365`)
- **Cause:** undici's `Agent` expects `connect`, not `requestTls`.
- **Result:** requests failed with `DEPTH_ZERO_SELF_SIGNED_CERT` with either a custom CA or `ignoreCertificateErrors`. The new comments promise these settings are preserved.
- **Impact today:** no caller uses `fetchBase` with `direct` yet. The mistake already exists on main for users without a proxy.

## Smaller points
- **Scope:** `duo.proxy.mode` applies to all `GitLabAPI` traffic, including token checks. It doesn't cover MCP HTTP/SSE or telemetry. Confirm that's intended, and document the setting, as I found no docs for it.
- **Type error in a new test:** `simple_api_client.test.ts:157` is missing `variables`. `tsc` reports it, but the package build may not.

## What I ran
- All 930 unit tests in the affected areas pass, and lint and formatting are clean.
- I didn't run the full test suite or the network end-to-end tests. The CI jobs for those are set to `allow_failure`, so a green pipeline wouldn't rule out the first two problems.
- I removed my temporary test files, and the working tree is clean.

## Before merging
Fix 1–3 and add a test that runs under Bun for certificate changes and `direct` HTTP. For 1, guard the `.close()` call. For 2, Bun needs its own way to bypass the proxy; I haven't tested one. If you need part of this today, fixing 1 and 3 and documenting `direct` as Node-only would be a reasonable smaller release.

I can make these fixes if you'd like.
