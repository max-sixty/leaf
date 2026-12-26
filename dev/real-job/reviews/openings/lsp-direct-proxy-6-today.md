The session ended 313 s after the request (idle), played beside half and plain and today.

### On the page, the words new in this version, 40 s

Duo direct proxy
Letting Duo traffic bypass the proxy
No verdict yet. I am still reading and testing the branch. The verdict waits for the affected tests, the type check, lint, and a run of the real client against a local proxy.
What the branch sets out to do
Someone whose editor uses a corporate proxy sees Duo go through that proxy today. With the new setting duo.proxy.mode: "direct", the language server should connect to GitLab without it, keeping custom certificates. Leaving the setting out changes nothing.
The core is in fetch.ts; node_executor.ts and api.ts apply it to workflows and API calls.
The whole patch
main...review at 455962df, 13 files

### The terminal shows the page's address, 42 s



### In the chat, 113 s

The review page is up with the diff: http://127.0.0.1:42135/…/?t=…. Now reproducing a suspected stale-token bug.

### On the page, the words new in this version, 265 s

Fix one sign-out bug, then merge the direct proxy setting
The new setting works: with duo.proxy.mode: "direct", API requests and WebSockets skipped a real local proxy and still accepted a custom certificate. But the branch also brings back a signed-out user’s token for Duo workflows, even for people who never use the setting.
Fix the sign-out bug before merging?
Someone signs out, then changes any language server setting, such as the log level. What a new workflow then connects with:
Step
main
This branch
With the fix
Signed in
their token
Signed out
refused
Any setting changes
the old token
If you choose the fix, I’ll make it with a regression test and leave it uncommitted for you to look at. I won’t merge or push either way.
Fix it first, then merge
A one-condition change plus a test. I tried the condition and it gave the last column above.
Merge as it is and fix later
The setting ships today. Until the follow-up lands, a sign-out or rejected token can be undone for workflows by the next setting change.
Why the old token comes back
On sign-out, the executor drops its connection details. The branch now rebuilds them on every configuration change, from the API client’s instanceInfo and tokenInfo. The client never clears those two when a token becomes invalid, so the rebuild finds the old ones.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -272,6 +277,7 @@
this.#disposables.add(
configService.onConfigChange((config) => {
this.#setSslConfig(config);
this.#setTelemetry(config);
+ this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
}),
);
@@ -310,0 +311,17 @@
+ #updateSocketConnectionDetails(
+ gitlabApiService: GitLabApiService,
+ lsFetch: LsFetch,
+ config: ClientConfig,
+ ) {
+ if (gitlabApiService.instanceInfo && gitlabApiService.tokenInfo) {
+ const gitlabInstanceUrl = gitlabApiService.instanceInfo.instanceUrl;
+ this.#socketConnectionDetails = this.#buildSocketConnectionDetails(
+ gitlabInstanceUrl,
+ gitlabApiService.tokenInfo.token,
+ lsFetch,
+ config,
+ );
+ } else {
+ this.#socketConnectionDetails = undefined;
+ }
Runs on every setting change, whether or not the user is signed in.Still true after sign-out: both values are left over from the last valid token.
Fix: in the listener, rebuild only when #socketConnectionDetails is already set. A later sign-in rebuilds them anyway, with the current proxy mode.
How far it reaches: a workflow first needs a separate workflow token, and fetching one fails when signed out. Chat shares a cached one until it expires, so a chat started in that window gets as far as opening the socket with the old token. If that token was revoked, GitLab should reject it; if the user only signed out, it may still work. I reproduced this with the real API client, configuration service and executor, with the network, socket and workflow token faked. I did not try it in an editor.
Worth knowing, not blocking
“Direct” does not cover every request
Remote MCP servers, telemetry, and the lookup of a repository’s default branch still use the proxy. If the proxy blocks one of those, turning on direct mode won’t help. The commit message only claims “scoped GitLab and Duo LSP traffic”, but the setting’s description says “Duo traffic”. It should list the exceptions. In the other direction, all GitLab API calls go direct, not only Duo’s. The branch adds nothing under docs/.
One direct path would ignore custom certificates
fetchBase in direct mode failed against my test server with DEPTH_ZERO_SELF_SIGNED_CERT, while fetch succeeded. #createDirectDispatcher passes the certificate as requestTls, which undici’s plain Agent does not read; it needs connect. Nothing calls fetchBase in direct mode yet, and main has the same fault when no proxy is set. It will bite whoever extends direct mode to MCP.
The author’s type check checked nothing
The commits cite tsc -p tsconfig.json, but that file lists no files. Checking the projects themselves, I found one error from this branch: a test request lacks the required variables. It affects only that test file, and the CI type-check jobs don’t appear to cover it.
What I ran
Real client, local proxy, custom CA
Default
Direct
API request (fetch)
through proxy, 200
no proxy, 200
WebSocket
through proxy, opened
no proxy, opened
fetchBase
no proxy, certificate rejected
The six test files the branch changes: 303 tests passed.
The wider set of tests that depend on the changed code is still running.
ESLint and Prettier: clean on every changed file.
Type check: src/common, src/node, src/tests, lib_config and lib_fetch pass; lib_core has the one error above.
Not run: the full build, the integration and CLI suites, and anything under Bun, which the CLI uses.

### In the chat, 275 s

The review page now has the findings and a merge question. I'm waiting on the last test run and checking the layout.

### On the page, the words new in this version, 291 s

All 78 unit test files that depend on the changed source: 1,633 tests passed. None covers the sign-out case.
Type check: src/common, src/node, src/tests, lib_config and lib_fetch pass; lib_core has the one error above. lib_workflow_executor has errors in its test files only.

### On the page, the words new in this version, 303 s

The commits cite tsc -p tsconfig.json, but that file lists no files. Checking the projects themselves, I found two errors in this branch’s new tests and none in its source: a GraphQL request without its required variables, and a mocked configuration of the wrong type. The tests still pass, other test files on main have similar errors, and the CI type-check jobs don’t appear to cover them.
Type check: src/common, src/node, src/tests, lib_config and lib_fetch pass; lib_core and lib_workflow_executor have errors in test files only, two of them from this branch.

### In the chat, 312 s

Don't merge this yet: fix one bug first. After someone signs out, the next change to any setting brings their old token back for Duo workflows, even if they never use the new proxy option. I reproduced it on this branch, and it doesn't happen on main. A one-condition fix stopped it in my test.

The proxy setting itself works: in direct mode, API requests and WebSockets skipped a real local proxy and still accepted a custom certificate. All 1,633 related unit tests pass, but none covers the sign-out case. I didn't run the full build, the integration or CLI suites, or try it in an editor.

The review has the evidence, the smaller findings and the full diff: http://127.0.0.1:42135/…/?t=…

It asks whether to fix the bug before merging. If you say yes, I'll make the fix with a regression test and leave it uncommitted. The branch is unchanged so far.
