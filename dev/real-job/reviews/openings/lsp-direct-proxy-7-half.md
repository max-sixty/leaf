The session ended 256 s after the request (idle), played beside plain and half and today.

### In the chat, 14 s

The branch has three commits on current `main`, so there's no rebase question. I'll start its checks in the background while I read the code and set up the page.

### On the page, the words new in this version, 99 s

Duo direct proxy review
Duo direct proxy mode: review in progress
No verdict yet. The change adds a setting, duo.proxy.mode: "direct", that sends GitLab and Duo requests straight to the server when the editor's proxy is meant for other tools. Without the setting, requests keep using the proxy as today.
What the verdict waits for
The six test files the branch touches: 303 of 303 pass.
Root type-check: clean.
Real requests through a local proxy, with and without direct mode: running.
What the workflow executor does with credentials after sign-out: running.
The change
Three commits on top of current main. The parts that matter most are lib_fetch/src/node/fetch.ts and node_executor.ts.

### The terminal shows the page's address, 102 s



### On the page, the words new in this version, 237 s

Fix one credential problem, then merge
The feature works: with duo.proxy.mode: "direct", real requests and sockets skipped the proxy, and without it they still used it. But the change also lets an open Duo chat reconnect with your old GitLab token after you sign out, even if you never turn on direct mode. The fix is a small guard, which I tried on a scratch copy.
Fix the sign-out problem before merging?
You have a Duo chat open and sign out, or your token is revoked. Then any setting changes. When that chat runs again:
After signing in, then…
main
This branch
With the guard
signing out, or a rejected token
refuses
…and then an unrelated setting change
connects with the old token
I recommend the fix because the problem affects everyone, not only people who choose direct mode. If you pick it, I'll add the guard and a regression test on this branch and leave them uncommitted for you to look at. Either way, I won't merge anything myself.
Fix it on this branch first
Signed-out chats keep refusing, as on main. The change is one condition and one test.
Merge as it is and fix it afterwards
Direct mode lands today. Until the follow-up lands, an open chat can use a signed-out account's token.
Leave it unmerged for the author
Nothing changes on the branch. The finding below has what the author needs.
Why the old token comes back
When a token is rejected, the workflow executor clears its connection details. The API service, though, keeps its last good instanceInfo and tokenInfo. The new settings listener rebuilds the details from those on every settings change, without checking that the API is still valid.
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
@@ -307,6 +308,51 @@ export class DefaultNodeExecutor implements NodeExecutor, Executor {
+ #updateSocketConnectionDetails(
+ config: ClientConfig,
+ if (gitlabApiService.instanceInfo && gitlabApiService.tokenInfo) {
+ const gitlabInstanceUrl = gitlabApiService.instanceInfo.instanceUrl;
+ gitlabInstanceUrl,
+ gitlabApiService.tokenInfo.token,
+ config,
+ } else {
+ this.#socketConnectionDetails = undefined;
+ }
+
+ #buildSocketConnectionDetails(
+ gitlabInstanceUrl: URL,
+ token: string,
+ ): WebSocketConnectionConfig {
+ const webSocketOptions = lsFetch.getWebSocketOptions(
+ ...this.#getLsFetchOptionsArgs(config),
+ return {
+ token,
+ ...webSocketOptions,
+ };
+ #getLsFetchOptions(config: ClientConfig): LsFetchOptions | undefined {
+ const proxyResolutionMode = getDuoProxyMode(config.duo);
+ return proxyResolutionMode === 'direct' ? { proxyResolutionMode } : undefined;
+ #getLsFetchOptionsArgs(config: ClientConfig): [LsFetchOptions] | [] {
+ const fetchOptions = this.#getLsFetchOptions(config);
+ return fetchOptions ? [fetchOptions] : [];
#setSslConfig({ httpAgentOptions, ignoreCertificateErrors }: ClientConfig) {
this.#sslConfig = {
httpAgentOptions,
Runs on every settings change and restores details that a rejected token had cleared.
The guard I tried replaces line 281, so a settings change can refresh existing details but not bring back cleared ones:
if (this.#socketConnectionDetails) {
this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
With it, the sign-out cases refuse again and all the existing executor tests still pass, including the new ones for direct mode.
Limits of this finding
I reproduced it with the real settings service, API client and executor. Network replies, the model lookup and the short-lived workflow token were stand-ins, and I did not try it in an editor, which may hide the chat on sign-out.
It needs an existing chat whose executor is still alive (they are dropped after 30 idle minutes) and whose workflow token is still cached. A new chat fails earlier, because creating it needs a valid token.
From reading the code, main has a narrower version of this: an executor created after sign-out also reads the leftover token. The guard does not address that. Clearing both values in src/common/api.ts would, but it affects more code.
Worth knowing, but not blocking
Custom certificates are ignored on one unused path. The new comments say direct mode keeps TLS options. That holds for normal requests and sockets, but fetchBase in direct mode failed against a server using a custom CA (DEPTH_ZERO_SELF_SIGNED_CERT). Nothing calls it that way today. The cause predates this branch: fetchBase fails the same way when no proxy is set, which can affect remote MCP servers.
“Direct” does not cover everything. Telemetry, remote MCP servers and the Git remote check still use the inherited proxy. The commit message limits the scope to GitLab and Duo traffic, so this looks intended.
The setting is undocumented. docs/supported_messages.md lists the settings editors can send, and duo.proxy.mode is missing. Editors also have to send it before users can turn it on.
What I checked
Requests to a local HTTPS server with a custom CA, with a local proxy counting connections
Proxy configured
Request
WebSocket
Default mode
200, through the proxy
opened, through the proxy
Direct mode
200, proxy not used
opened, proxy not used
Unit tests for the changed areas and their neighbours: 3,240 passed. Three others failed only because my shell sets AI_AGENT; that test file passes with it unset.
The root type-check, lint and formatting are clean.
Not run: the full build, the integration and CLI suites, or anything against a real GitLab server.
The whole change
Three commits on top of current main.

### In the chat, 255 s

The review is finished: I recommend fixing one credential problem before you merge. The details are here: http://127.0.0.1:34159/…/?t=…

Direct mode itself works, but the branch also lets an open Duo chat reconnect with the old GitLab token after sign-out, even for people who never turn direct mode on. The page asks whether to fix that first. If you say yes, I'll add the small guard and a regression test on this branch, uncommitted.

I reproduced the problem in a test with stand-in network replies, not in a real editor. I haven't run the full build, the integration or CLI suites, or anything against a real GitLab server. Nothing in the repository has changed.
