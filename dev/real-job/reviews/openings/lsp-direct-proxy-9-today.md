The session ended 528 s after the request (idle), played beside today and plain and half.

### In the chat, 26 s

The change adds an opt-in "direct" mode so Duo traffic can bypass the inherited proxy. I'll put the diff on a page first so you can start reading, then test it.

### On the page, the words new in this version, 50 s

Duo direct proxy review
Should the Duo direct proxy branch be merged?
No verdict yet. The change is below to read while I test it.
What it sets out to do
Someone's editor is set to use a proxy that other tools need, and GitLab Duo's requests go through it too. With this branch they can set duo.proxy.mode to direct, and the language server's Duo and GitLab requests should skip the proxy and still use their custom certificates. Without the setting, nothing should change.
Three commits, e75ddedf to 455962df, compared with main; 13 files, +638 −107.
What the verdict waits for
Check
Result
Unit tests for the touched files, type check, lint
Pending
Does all Duo traffic honour the setting?
Do custom certificates still work in direct mode?
Shutdown, and changing the setting while running
The whole change
Transport first, then the callers, then config and types, then tests.

### The terminal shows the page's address, 54 s



### In the chat, 89 s

The change is ready to read, no verdict yet: http://127.0.0.1:37271/…/?t=…

### On the page, the words new in this version, 170 s

303 tests in the six touched test files pass; type check passes; lint still running

### In the chat, 181 s

The type check finished in 0.4s, which suggests it checked nothing, so I'm rerunning it per project. I'm also chasing a possible problem with old credentials.

### On the page, the words new in this version, 320 s

No verdict yet; the wider test suites are still running. One bug is confirmed that should be fixed before merging.
Must fix: after signing out, Duo Chat can reconnect with the old token
Someone uses Duo Chat, signs out, and then any setting changes, even the log level. On main, sending another chat message is refused because no account is connected. On this branch, the language server opens the chat connection with the signed-out account's token. This happens to everyone, whether or not they use the new proxy setting.
Step
main
This branch
With the fix below
Signed in
Connects
Signed out
Refused
Then the log level changes
Connects with the old token
The branch now rebuilds the connection details on every settings change. It reads the account from the API client, which keeps the last valid account after a sign-out or a failed token check.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
index 4b7697cd..e5ced389 100644
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -267,39 +272,35 @@ export class DefaultNodeExecutor implements NodeExecutor, Executor {
this.#disposables.add(this.#actionExecutor);
this.#secretRedactor = secretRedactor;
- this.#setSocketConnectionDetails(gitlabApiService, lsFetch);
+ this.#setSocketConnectionDetails(gitlabApiService, lsFetch, configService);
this.#disposables.add(
configService.onConfigChange((config) => {
this.#setSslConfig(config);
this.#setTelemetry(config);
+ this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
}),
);
this.#setSslConfig(configService.get());
this.#setTelemetry(configService.get());
}
- #setSocketConnectionDetails(gitlabApiService: GitLabApiService, lsFetch: LsFetch) {
- if (gitlabApiService.instanceInfo && gitlabApiService.tokenInfo) {
- const gitlabInstanceUrl = gitlabApiService.instanceInfo.instanceUrl;
- const webSocketOptions = lsFetch.getWebSocketOptions(gitlabInstanceUrl);
- this.#socketConnectionDetails = {
- gitlabInstanceUrl,
- token: gitlabApiService.tokenInfo.token,
- ...webSocketOptions,
- };
- }
+ #setSocketConnectionDetails(
+ gitlabApiService: GitLabApiService,
+ lsFetch: LsFetch,
+ configService: ConfigService,
+ ) {
+ this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, configService.get());
gitlabApiService.onApiReconfigured((data) => {
if (data.isInValidState) {
- const gitlabInstanceUrl = data.instanceInfo.instanceUrl;
- token: data.tokenInfo.token,
+ this.#socketConnectionDetails = this.#buildSocketConnectionDetails(
+ data.instanceInfo.instanceUrl,
+ data.tokenInfo.token,
+ lsFetch,
+ configService.get(),
+ );
} else {
this.#socketConnectionDetails = undefined;
Runs on every settings change and undoes the reset that sign-out made.
A guard fixes it: refresh the details only while a connection is already allowed. I tried this on a temporary copy. The sign-out case is refused again, and all 115 existing tests for this file pass, including the two for the new setting. It still needs its own regression test.
@@ -278,7 +278,9 @@
- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+ if (this.#socketConnectionDetails) {
+ }
How I ran it: the real config service, API client and executor, with faked GitLab responses and a faked chat socket. I also faked the workflow token as still cached. In the product, the shared chat token stays cached until shortly before it expires and is never revoked. Whether GitLab accepts the old token depends on whether signing out also revoked it.
Source: node_executor_with_retry.ts, #revokeActiveToken: “The chat token is shared across all chat workflows, so it is never revoked.”
Worth knowing: some Duo traffic still uses the proxy
I ran requests against a local HTTPS server with its own certificate authority, behind a local proxy. In direct mode, GitLab API calls and WebSockets skipped the proxy and accepted the custom certificate. Two kinds of request never receive the setting:
Usage telemetry (snowplow_service.ts:281). When it is forwarded to the GitLab instance it carries the user's GitLab token, so that token still goes by way of the proxy. If the proxy can't reach GitLab, the events are lost.
Remote MCP servers (transport_factory.ts:89 and :106). These may be meant to stay on the proxy. If they are switched over later, custom certificates will fail: the same local test gave DEPTH_ZERO_SELF_SIGNED_CERT on that path (fetchBase) in direct mode, and worked through the proxy.
Neither breaks anything that works today. The commit message promises only “scoped GitLab and Duo LSP traffic”, so this could be a follow-up, but whoever documents the setting should say so.
Small points
The new GraphQL test has a type error: simple_api_client.test.ts:157 leaves out the required variables. The commits' type check missed it because the root tsconfig.json lists no files, so that command checks nothing. The test itself passes.
No user documentation mentions duo.proxy.mode, and a mistyped value is silently treated as inherit.
What I checked
The six touched test files
303 tests pass
Wider unit suites for the language server and affected packages
Running
Type check of src/common, src/node, lib_fetch, lib_config, lib_core
One error, in the new test
Type check of lib_workflow_executor
Errors in test files this branch doesn't touch; I saw only the first ten lines of output
Lint and formatting
Pass
Real requests through a local proxy, Node only
API calls and WebSockets honour the setting and the certificate
Not tested
A real GitLab instance or corporate proxy, an editor, the Bun runtime, integration tests
When it's on, duo.proxy.mode: direct makes the language server's GitLab and Duo requests skip the editor or system proxy. Three commits, e75ddedf to 455962df; 13 files, +638 −107 against main.

### In the chat, 469 s

Three failures are in a file the branch doesn't touch. I'll see whether my environment (an AI agent sets `AI_AGENT`) causes them.

### On the page, the words new in this version, 490 s

Duo direct proxy: don’t merge yet, one small fix first
The new setting works in my local proxy test. But the branch also adds a bug for everyone: after signing out, Duo Chat can reconnect with the old account's token. A guard of a few lines fixes it. Nothing else I found blocks merging.
What should happen to this branch today?
If you pick the first option, I'll add the guard and a regression test to your review branch, leave them uncommitted, and show you the result here. I won't merge or push anything.
Fix it here, then merge
The merge can still happen today. You have a small extra change to review.
Send it back to the author
The author makes the fix, so the merge waits for them. I'll draft the review comment for you to post.
Merge as it is and fix it later
The proxy setting lands now. Until the fix follows, a signed-out user's old token can be used again. You do the merge.
Two new tests have type errors: simple_api_client.test.ts:157 leaves out the required variables, and node_executor.test.ts:404 passes a config where the mock's type expects undefined. The commits' type check missed it because the root tsconfig.json lists no files, so that command checks nothing. Both tests pass when run.
3,490 tests pass. Three others, in a file this branch doesn’t touch, failed only because my session sets AI_AGENT; without it that file passes.
One error, in a new test
17 errors, all in test files; one is from this branch

### In the chat, 526 s

Don't merge this branch yet: it needs one small fix first. After someone signs out, any later settings change lets Duo Chat reconnect with the old account's token, even if they never use the new proxy setting. `main` refuses that connection.

I tried a fix of a few lines on a temporary copy, and it stops the reconnect. Your branch is unchanged. The new setting itself worked for GitLab API calls and WebSockets in a local proxy test, but I haven't tried it with a real GitLab instance, a corporate proxy or an editor.

The page has the evidence, the fix and some smaller points. It asks whether I should fix it here, send it back to the author, or leave it for you to merge as is: http://127.0.0.1:37271/…/?t=…
