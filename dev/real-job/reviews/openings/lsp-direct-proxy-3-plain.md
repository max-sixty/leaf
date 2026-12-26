The session ended 137 s after the request (idle), played beside plain and today.

### In the chat, 18 s

The main diff is clear. Next I'm checking the runtime assumptions: undici's TLS options, Bun's undici shim, stale credentials, and callers that don't pass the mode.

### In the chat, 99 s

The CLI run failed for an unrelated reason: a bundler-injected version constant was missing. I'll retry with it defined, using a separate copy of main as the control.

### In the chat, 135 s

**Don't merge this yet.** The branch makes the Duo CLI crash at startup when it runs under Bun with certificate checks disabled. The fix is small. There's also a stale-credentials regression that I'd fix in the same pass.

## Must fix

**1. The CLI crashes at startup under Bun with `NODE_TLS_REJECT_UNAUTHORIZED=0`** (`packages/lib_fetch/src/node/fetch.ts:296`)

`updateAgentOptions` now calls `oldDirectDispatcher?.close().catch(...)`. Bun replaces `undici` with its own version, whose `Agent` has no `close()` method, so the call throws. A small compiled Bun binary had the same gap, so the shipped CLI binary should be affected too.

I ran `duo run` from source under Bun, against an unreachable server:

|                 | Setting on (`=0`)                                         | Setting off (`=1`)                |
| --------------- | --------------------------------------------------------- | --------------------------------- |
| **main**        | gets as far as the API connection                         | gets as far as the API connection |
| **this branch** | `TypeError: oldDirectDispatcher?.close is not a function` | gets as far as the API connection |

- **Who is affected:** anyone who changes TLS options under Bun, even if they never use direct mode. Node is fine.
- **Same problem in `destroy()`:** lines 174 and 176 also throw under Bun, though I found no production code that calls it.
- **Fix:** only call `close()` if it exists, in all three places, and add a test that runs under Bun. The Jest tests run on Node, so they can't catch this.

## Should fix

**2. Old credentials come back after a failed login** (`packages/lib_workflow_executor/src/executors/node/node_executor.ts:315`)

- **Cause:** when a token is rejected, the executor clears its connection details, but `GitLabAPI` keeps the previous `instanceInfo` and `tokenInfo`. The new config-change handler rebuilds the connection from those old values.
- **Effect:** after a rejected token or a failed switch to another instance, any later settings change restores the old instance and token. A workflow could then connect with them instead of failing with `INVALID_API_CONFIGURATION`.
- **Evidence:** a temporary test confirmed the executor rebuilds the details after an invalid event. That `GitLabAPI` keeps the old values comes from reading `src/common/api.ts:231-241`.
- **Fix:** only refresh details that already exist, or clear the stored values when the token is rejected.

## Not blocking

**3. Direct mode doesn't keep TLS settings for native `fetch`** (`fetch.ts:365`). The direct `Agent` is given `requestTls`, which undici's `Agent` ignores; it needs `connect`. In Node, a custom CA and `rejectUnauthorized: false` both failed with `requestTls` and worked with `connect`. Nothing uses direct mode on that path today, but it contradicts the new comments.

**4. Some traffic still uses the proxy in direct mode.** Remote MCP servers, telemetry and git remote lookups don't pass the setting. That may be intentional, but the config comment says "Duo traffic", so confirm the scope, especially for MCP.

**5. Smaller points**

- `duo.proxy.mode` isn't validated, so a typo like `"Direct"` silently keeps using the proxy.
- The new setting has no documentation.
- The same options helper is copied into three classes.

## What I checked

- **Passed:** 403 unit tests in the affected areas, 57 CLI tests, ESLint on the changed files, and the build and type-check.
- **Not run:** the full test suite, and the CLI network tests, which need a real GitLab token. Run `test:network-e2e:bun` after the fix, but add a case for this crash if it doesn't already cover `NODE_TLS_REJECT_UNAUTHORIZED=0`.

Your branch is unchanged. If you still want to merge today, I can fix 1 and 2 and add regression tests.
