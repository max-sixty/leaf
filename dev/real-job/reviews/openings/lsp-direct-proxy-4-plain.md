The session ended 253 s after the request (idle), played beside plain and today and half.

### In the chat, 108 s

Unit tests for the changed areas pass (403). I'm now running the type-check and lint, plus checks of two suspected bugs: TLS options in direct mode, and stale credentials after a config change.

### In the chat, 252 s

**Don't merge it yet: fix finding 1 first.** It's a small fix. The main feature works, and default behaviour is unchanged when the setting is absent.

I sent real traffic through a local proxy using the branch's Node code. In `direct` mode, fetch and WebSocket requests never touched the proxy. In `inherit` mode they all did.

## Fix before merging

**1. A config change can bring back credentials that were already invalidated** (`packages/lib_workflow_executor/src/executors/node/node_executor.ts:281`, `:311`)

- **Cause:** when a token becomes invalid or the user signs out, the executor clears its socket details. `GitLabAPI` still keeps the old `instanceInfo` and `tokenInfo`. The new config listener rebuilds the socket details from those on any config change, even an unrelated one.
- **Confirmed:** in a temporary test, I invalidated the API and then fired an unrelated config change. The executor created a WebSocket client with the old token instead of reporting `INVALID_API_CONFIGURATION`.
- **When it matters:** an existing workflow or chat session, probably only while its workflow token is still cached. Without that, an earlier API call should fail first. On `main`, a newly created executor could already pick up stale details, but an existing one stayed cleared.
- **Fix:** in the config listener, do nothing if `#socketConnectionDetails` is undefined. Otherwise rebuild using its existing URL and token. Add a test for invalidation followed by a config change.

## Can follow later

**2. The setting is undocumented and unvalidated.** `duo.proxy.mode` isn't in `docs/supported_messages.md`, which IDE client authors rely on. A typo such as `"Direct"` silently means `inherit`. Config is merged, so clients must send `"inherit"` to switch back; leaving the key out keeps `direct`.

**3. Remote MCP servers still use the proxy.** `transport_factory.ts:89` and `:106` don't pass the new option. That may be intentional, but the config comment says it covers "Duo traffic", so document the exception.

**4. The direct dispatcher ignores custom TLS settings** (`packages/lib_fetch/src/node/fetch.ts:365`). It passes `requestTls`, which undici's plain `Agent` ignores; it needs `connect`. With that same option shape, a local server's certificate was rejected despite the custom CA, and `connect` worked. `main` already has this bug when no proxy is set. No current caller uses `fetchBase` in direct mode, so this feature doesn't trigger it yet.

**5. One new test has a type error** (`simple_api_client.test.ts:157`, missing `variables`). The author's `tsc -p tsconfig.json` check couldn't catch it, because that config has `"files": []` and checks nothing.

## Checks
- **Tests:** 954 unit tests passed across the changed areas and related code.
- **Lint and types:** ESLint is clean on the changed files. Type-checks pass for `src/common`, `src/node`, `lib_fetch`, `lib_config` and `cli`. `lib_core` has only the error in finding 5. My standalone check of `lib_workflow_executor` stopped on a `rootDir` config error, so that package has no separate result.
- **Not run:** the full build, integration tests, browser tests, and any test against an HTTPS or corporate proxy. My proxy test used plain HTTP and `ws://` only.

I left no changes in the repo. I can make the fix for finding 1 and add its test if you'd like.
