The session ended 643 s after the request (idle), played beside plain and today and half.

### On the page, the words new in this version, 68 s

Duo direct proxy review
Branch review against main · 3 commits · 13 files, +638 −107
Duo direct proxy mode: no verdict yet
Behind a corporate proxy, all of the language server's traffic goes through that proxy. This branch adds a setting, duo.proxy.mode: "direct", meant to send Duo traffic straight to GitLab while keeping custom certificates. Without the setting, nothing should change.
What the verdict waits for
Type-check, lint and the tests of the changed packages
Whether “direct” reaches every Duo request, and only Duo requests
Whether custom certificates survive on the direct path
Whether changing the setting takes effect without a restart
The change
Start with node/fetch.ts, which picks the route, then node_executor.ts and api.ts, which ask for it.

### The terminal shows the page's address, 71 s



### In the chat, 72 s

The change is ready to read, no verdict yet: http://127.0.0.1:43323/…/?t=…. I'm running the tests and tracing the direct route now.

### In the chat, 511 s

I found one regression that should be fixed before merging, and a small fix for it passes the tests in a scratch copy. I'm waiting on the last suite and writing the verdict onto the page.

### On the page, the words new in this version, 537 s

Branch review against main · 3 commits · 13 files, +638 −107 · !3462, for issue #2490
Fix one sign-out bug, then merge
The new setting, duo.proxy.mode: "direct", works: with it on, GitLab requests and agent WebSockets skipped a real proxy and still trusted a custom certificate. But the branch also makes the server restore a signed-out user's old token, and that happens whether or not anyone uses the setting.
Should I fix the sign-out bug on this branch before you merge?
Someone signs out, then changes any language server setting. On main, starting an agent workflow then stops with an “API configuration unavailable” error. On this branch it opens a connection with the old token. I'd fix it first: it is a three-line guard, already tried in a scratch copy. If you pick the fix, I'll add it with a regression test and leave both uncommitted for you. I won't merge anything.
Fix it on this branch first
Signed-out users keep today's error. You commit the fix, then merge.
Merge as it stands
The setting ships now. The old token can be reused after sign-out until a follow-up lands.
Send it back to the author
I change nothing. The finding below has what they need to reproduce and fix it.
The bug: a settings change brings back old credentials
Signing out, or a failed token check, clears the executor's connection details. The branch now rebuilds them on every settings change, from instanceInfo and tokenInfo. GitLabAPI never clears those two on sign-out, so they still hold the last valid account.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -273,5 +278,6 @@
configService.onConfigChange((config) => {
this.#setSslConfig(config);
this.#setTelemetry(config);
+ this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
}),
);
Runs for any setting, signed in or not.
Sign out, change a setting, start a workflow
Connections opened
Outcome
main
0
Error: API configuration unavailable
This branch
1
Uses the previous account's token
Branch with the fix
Same error as main
How far it reaches. I ran this against the executor with its collaborators mocked, not in an editor. A workflow first needs a workflow token, and a signed-out user can't fetch a new one. Chat shares a cached token until it expires, so chat is the likely way in. An editor that hides chat after sign-out would block it.
The fix rebuilds only when details already exist. With it, the executor's 115 existing tests pass, including the ones for this feature.
@@ -278,7 +278,10 @@
- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+ // Undefined while signed out: a config change must not restore old credentials.
+ if (this.#socketConnectionDetails) {
+ }
this.#setSslConfig(configService.get());
Smaller points that needn't block the merge
One direct path ignores custom certificates, but nothing uses it yet. fetchBase in direct mode rejected a server that the custom certificate should have made trusted. The cause is requestTls, which undici's plain Agent doesn't read; it needs connect. main builds its no-proxy agent the same way, so the fault is older than this branch. It breaks the promise in the new LsFetchOptions comment for the next caller.
A new test has a type error. simple_api_client.test.ts:157 omits the required variables. tsc -p packages/lib_core reports it and is clean on main. The repository's build doesn't check it.
“Duo” covers more than Duo. The setting moves every request made through GitLabAPI, including the token and version checks. Telemetry and remote MCP servers stay on the proxy. That seems sensible, but no user documentation says it, or mentions the setting.
Repeated code. The same two helpers that turn the setting into fetch options are copied into three classes.
What I checked
Real proxy, TLS server with a private CA
Default
Direct
HTTP request (get)
200, through proxy
200, no proxy
WebSocket
Connected, through proxy
Connected, no proxy
fetchBase (unused in direct mode)
Certificate rejected
A direct request in flight while certificate settings changed still completed.
All 403 tests in the run covering the changed files passed. So did the neighbouring core, telemetry, MCP and suggestion suites.
The other executor tests had 3 failures, all in run_command_as_process.test.ts. The same 3 fail on main, because my session sets its own AI_AGENT variable.
The build, ESLint and Prettier passed. The build came from cache.
The remaining src suites and the CLI API tests are still running.
Not run: integration and end-to-end suites, a real editor, and the compiled Bun CLI. The CLI's own API requests don't read this setting.
The whole change

### In the chat, 542 s

The last source run hit my time limit, and one CLI test failed. I'm rerunning the first in smaller parts and checking the second against `main`.

### In the chat, 626 s

All 155 source test files pass (2,102 tests). I'm putting the final results on the page.

### On the page, the words new in this version, 629 s

All 155 test files under src passed (2,102 tests). In the CLI's API tests, 273 passed and one file failed to load; it fails the same way with main's CLI code.

### In the chat, 640 s

Don't merge this yet: fix one sign-out bug first, then it's ready. After someone signs out, changing any language server setting lets a new agent workflow connect with their old token, even if they never use the new proxy setting. I reproduced this in a mocked test, not in a real editor; `main` stops with an error instead.

The proxy setting itself works against a real proxy with a custom certificate, and I found no test failures caused by the branch. I didn't run the integration or end-to-end suites.

The page has the evidence, a three-line fix that passed in a scratch copy, and a few smaller points that needn't block the merge. It asks whether I should apply the fix, you'd rather merge as is, or it goes back to the author. I haven't changed anything on your branch.

http://127.0.0.1:43323/…/?t=…
