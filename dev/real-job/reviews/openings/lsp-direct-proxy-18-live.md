The session ended 360 s after the request (idle), played beside one other of its side.

### In the chat, 4 s

I'll start the reviewer now and build the page while it works.

### On the page, the words new in this version, 67 s

Duo direct proxy: merge?
Should the Duo direct proxy mode merge?
Branch review against main: 3 commits, 13 files, 638 lines added and 107 removed.
No verdict yet. The review is running. Each fault appears here once it has been shown to be real, and the verdict and the merge question follow at the end.
What the change sets out to do
Someone works behind a proxy that their editor or system is set up to use. On main, the language server sends its GitLab and Duo traffic through that proxy, and they can’t exempt Duo. This branch adds a setting, duo.proxy.mode. Set to direct, it is meant to skip the proxy for Duo traffic while keeping custom certificates. Unset, it means inherit, which is meant to behave as before.
Where the setting is read
What it then sends directly
src/common/api.ts
Requests made through the GitLab API client, and the GitLab cable WebSocket
direct_connection_client.ts
Code suggestions requested straight from the AI gateway
node_executor.ts
The connection an agentic flow runs over
The parts that matter most
The transport picks a proxied or a direct connection for each request. The executor and the API client decide when to ask for the direct one.
The whole patch

### The terminal shows the page's address, 71 s



### In the chat, 72 s

The page is up; faults land there as they're proven: http://127.0.0.1:45419/…/?t=…

### In the chat, 77 s

The review page is open, but there is no verdict yet: http://127.0.0.1:45419/…/?t=…

It shows what the branch sets out to do and its diff, with the parts that matter first. A reviewer is testing the change now. Each fault goes on the page as soon as it's proven, and the verdict and the merge question follow, so please hold the merge until then.

### On the page, the words new in this version, 181 s

No verdict yet, but one fault below should be fixed before merging. The review is still running. Each fault appears here once it has been shown to be real, and the verdict and the merge question follow at the end.
Faults found so far
A flow can connect to the previous GitLab instance with the previous token fix before merge
You are signed in to instance A and switch to B, but B refuses the new token. The language server drops A’s connection details. Then any setting changes, and this branch puts A’s address and token back. The next agentic flow connects to A.
Same steps on
What happened when a flow started
main
Nothing reached A. The flow stopped with “GitLab API configuration details ... are unavailable”.
This branch
A received UPGRADE /api/v4/ai/duo_workflows/ws auth=Bearer token-A, while the API was marked invalid.
The reviewer ran this with the real API client, config service and executor against two local servers. The workflow-token request was stubbed to succeed. The real one runs before the socket opens and may stop many of these flows, which the reviewer is checking now.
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
New in this branch: every settings change rebuilds the connection details.
The API client keeps the old instance and token after a failed sign-in, so this check passes.
Suggested fix: when a setting changes, refresh the connection details only if they are already set, keeping their address and token. Add a test in which a refused sign-in is followed by a settings change.

### In the chat, 196 s

The first fault is on the page, and it should be fixed before you merge: http://127.0.0.1:45419/…/?t=…

After a refused sign-in to a new GitLab instance, any settings change can send the next agentic flow to the old instance with the old token. `main` doesn't do this. The reviewer reproduced it with the workflow-token request stubbed, and is now checking whether the real request would stop it. The review is still running, so there is no final verdict yet.

### On the page, the words new in this version, 345 s

Branch review against main: 3 commits, 13 files, 638 lines added and 107 removed. It refers to !3462.
Don’t merge it yet. One fault can send an old access token to an instance the user has left. The fix is a few lines and a test. The rest of the feature worked when tested, and with the setting unset, requests still use the proxy as before.
Fix the old-token fault before merging?
Someone is signed in to GitLab instance A and switches to B, but B refuses the new token. They then change any setting and start an agentic flow:
Version
What happens when the flow starts
Nothing reaches A. The flow stops, saying the API details are unavailable.
A receives a connection request carrying A’s old token.
With the fix (not built)
Should behave as on main.
I recommend fixing first, because the fault is new here and involves credentials. How often it would happen is uncertain: see the limits of the test.
Fix the fault first
I make the fix with its test on this branch and leave it uncommitted, then ask here whether to commit and merge.
Merge as it is
I merge review into your local main and push nothing. The fault goes in with it, to be fixed later.
Why the old token comes back
A refused sign-in clears the flow’s connection details. This branch now rebuilds them on every settings change, from an instance and token that the API client never cleared, and without checking that the sign-in is valid.
The fix: on a settings change, refresh the details only if they are already set, keeping their address and token. The test is a refused sign-in followed by a settings change.
Limits of the test: it ran the real API client, config service and executor against two local servers, but the workflow-token request was stubbed to succeed. From reading the code, a fresh token request would often fail first and hide the fault. Chat flows share a cached token that isn’t cleared on sign-out, so they can get past that step until it expires. Signing out follows the same code path, but only the refused switch was run.
What A received
UPGRADE /api/v4/ai/duo_workflows/ws auth=Bearer token-A
api.isInValidState=false
Is it enough for “direct” to cover only some traffic?
Someone sets the mode to direct because their proxy is meant for other tools. From reading the code, this is what each kind of traffic then does:
Traffic
With direct set
GitLab API, cable WebSocket, code suggestions, agentic flows
Skips the proxy
Telemetry, including events sent to the GitLab instance
Still uses the proxy
Git remote lookups
Still use the proxy
MCP servers over HTTP or SSE
Duo CLI
Can’t set the mode, and its API client ignores it
The commit message says “scoped GitLab and Duo LSP traffic”, so the limit may be intended, and I recommend documenting it. If your users’ proxy can’t reach GitLab at all, telemetry and remote lookups are real gaps. Whichever you pick, I’ll leave the work uncommitted for you to see.
Keep the scope and document it
I add the setting, and what it leaves out, to docs/supported_messages.md, where it is missing today.
Cover telemetry and remote lookups too
All of the language server’s own GitLab traffic skips the proxy. The branch grows, and the new paths need tests and another review. I document the setting as well.
Smaller faults and checks
Four smaller points, none blocking the merge
Changing TLS settings can break an MCP request in progress. New here, and rare. With no proxy, packages/lib_fetch/src/node/fetch.ts:294-296 closes a connection pool that MCP servers over HTTP or SSE also use. A request awaiting a redirect failed with ClientClosedError, while an ordinary one already under way succeeded. Delay the close, or accept it.
Shutting down the fetch layer can hang. New here. destroy() at fetch.ts:171-177 waits for open connections, and with a stream open it was still waiting after 3 seconds. Only integration tests call it today. Use the dispatcher’s own destroy() or add a time limit.
Direct fetchBase requests ignore TLS options. The underlying bug is already on main. With certificate errors ignored, get returned 200 but fetchBase failed with DEPTH_ZERO_SELF_SIGNED_CERT. Nothing calls it in direct mode yet, but MCP connections without a proxy already hit it. Pass connect: this.#agentOptions in #createDirectDispatcher.
Upkeep, from reading only. An unrecognised mode silently behaves as inherit. The same two helper methods are copied into api.ts, direct_connection_client.ts and node_executor.ts.
What was run: everything passed apart from the faults above
Check
Result
Type-check, bun run compile
Passed, 58 of 58 tasks, all from cache
Type-check, bun run compile:integration
Passed, not cached
The 6 changed test files
303 tests passed
Tests for lib_fetch, lib_config, lib_core, lib_ai_configuration, src/common, src/node
2,766 tests in 212 suites passed
ESLint and Prettier on changed files
Clean
Dead proxy, switched to direct while running
Sign-in recovers
Dead proxy, direct from startup
Sign-in works
Not checked
A real GitLab instance, a real corporate proxy, or an editor sending the setting
WebSockets under Bun, and the CLI and webview tests
The proxy integration tests, which need tinyproxy and access to gitlab.com
Someone works behind a proxy that their editor or system is set up to use. On main, the language server sends its GitLab and Duo traffic through that proxy, with no setting for Duo alone. This branch adds a setting, duo.proxy.mode. Set to direct, it is meant to skip the proxy for Duo traffic while keeping custom certificates. Unset, it means inherit, which is meant to behave as before.

### In the chat, 359 s

The review is done, and I recommend not merging yet: http://127.0.0.1:45419/…/?t=…

One fault, new on this branch, can send a user's old token to a GitLab instance they've left. The fix is a few lines and a test. The page asks whether to fix it before merging, and whether “direct” should also cover telemetry and Git remote lookups.

The tests, type-check and lint that were run all passed. The fault was reproduced with the workflow-token request stubbed, so how often users would hit it is uncertain. Nothing was tried against a real GitLab instance or a corporate proxy. Your branch is unchanged.
