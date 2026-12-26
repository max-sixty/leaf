The session ended 696 s after the request (idle), played beside nothing else.

### On the page, the words new in this version, 54 s

Duo direct proxy review
Should the direct proxy mode for Duo be merged?
Someone behind a company proxy sets duo.proxy.mode to direct. Today every Duo request goes through the proxy the language server found at startup. With this branch, the requests it covers connect straight to the server and keep their certificate settings. Without the setting, requests are meant to go on using the proxy.
Branch review against main: 3 commits, 13 files, 638 lines added and 107 removed.
No verdict yet. The review is running, and each fault will appear here once it has been shown.
How the change works
config_service.ts adds the setting, inherit or direct. A missing value means inherit.
node/fetch.ts takes the mode with each request, and keeps a second, proxy-free connection pool for direct ones.
Three callers pass the mode on: the GitLab API client (api.ts), code completion’s direct connection (direct_connection_client.ts) and the workflow executor’s WebSocket (node_executor.ts).
The whole diff
The connection code comes first, then its callers, then types and tests.

### The terminal shows the page's address, 56 s



### In the chat, 58 s

The diff is up, with no verdict yet: http://127.0.0.1:38761/…/?t=…

The review is running in the background, and each fault goes on that page as soon as it has been shown. The merge recommendation follows when the review ends. There is nothing for you to do until then.

### On the page, the words new in this version, 225 s

No verdict yet. The review is still running. It has found one fault that would block the merge.
Faults found so far
In the compiled binaries, setting a certificate option throws an error
Someone running a compiled language server turns on ignoreCertificateErrors, or sets their own certificate. The settings update throws, even if they never touch the new proxy setting. main doesn’t have this fault.
The binaries are built with Bun, which replaces undici with a stub whose connection pools have no close(). This branch calls close() in two places. The Jest tests run on Node, where the method exists, so they pass.
diff --git a/packages/lib_fetch/src/node/fetch.ts b/packages/lib_fetch/src/node/fetch.ts
index 7c21c1b6..54ddc6ed 100644
--- a/packages/lib_fetch/src/node/fetch.ts
+++ b/packages/lib_fetch/src/node/fetch.ts
@@ -165,9 +170,17 @@ export class Fetch extends FetchBase implements LsFetch {
async destroy(): Promise {
this.#proxy?.destroy();
+ if (this.#dispatcher && this.#dispatcher !== this.#directDispatcher) {
+ await this.#dispatcher.close();
+ }
+ await this.#directDispatcher?.close();
}
- async fetchBase(input: RequestInfo | URL, init?: RequestInit): Promise {
+ async fetchBase(
+ input: RequestInfo | URL,
+ init?: RequestInit,
+ options?: LsFetchOptions,
+ ): Promise {
if (!this.#initialized) {
throw new Error('LsFetch not initialized. Make sure LsFetch.initialize() was called.');
@@ -271,11 +291,14 @@ export class Fetch extends FetchBase implements LsFetch {
this.#agentOptions = newOptions;
this.#httpsAgent = this.#createHttpsAgent();
+ const oldDirectDispatcher = this.#directDispatcher;
+ this.#directDispatcher = this.#createDirectDispatcher();
+ oldDirectDispatcher?.close().catch(() => {});
if (this.#proxy) {
this.#proxy = this.#createProxyAgent();
this.#dispatcher = new EnvHttpProxyAgent(this.#getDispatcherOptions());
} else {
- this.#dispatcher = new Agent(this.#getDispatcherOptions());
+ this.#dispatcher = this.#directDispatcher;
.close is undefined under Bun, so this throws before .catch can help.
Shutdown throws for the same reason.
A small program using this branch’s Fetch, compiled with the project’s Bun 1.3.14, printed:
Agent.close undefined, EnvHttpProxyAgent.close undefined
updateAgentOptions THROWS TypeError: ...close is not a function
destroy THROWS TypeError: ...close is not a function
Still being confirmed: in src/common/api.ts the failing call comes just before the one that sets the server address and token. Read from the code, that settings change would therefore never reach the API client. The reviewer is now trying this in a real compiled server, against main.
Smallest fix: allow for the missing method, as in oldDirectDispatcher?.close?.()?.catch(() => {}), do the same in destroy(), and add a test that runs under Bun.

### In the chat, 238 s

The review has found a fault that would block the merge, and it's now on the page with the lines that cause it: http://127.0.0.1:38761/…/?t=…

In the compiled binaries, turning on a certificate option throws an error, even for people who never use the new proxy setting. The reviewer is checking how far the damage goes in a real compiled server. The review is still running, so there is no final verdict yet.

### On the page, the words new in this version, 515 s

Someone behind a company proxy sets duo.proxy.mode to direct. Today every Duo request goes through the proxy the language server found at startup. This branch means to connect the requests it covers straight to the server, keeping their certificate settings, and to leave everyone else’s requests as they are.
No verdict yet. The review is still running. So far, the compiled binaries have two serious faults: one stops some users’ servers from reaching GitLab, and the other leaves the new setting without effect on API requests.
In the compiled binaries, setting a certificate option can cut the server off from GitLab
Someone running a compiled language server turns on ignoreCertificateErrors, or sets their own certificate. The settings update throws before the server address and token are set, even if they never touch the new proxy setting. main doesn’t have this fault.
The reviewer then ran both compiled servers with httpAgentOptions.ca set and the certificate already trusted through NODE_EXTRA_CA_CERTS. The one from main signs in and calls the API. The one from this branch sends GitLab no requests at all. It recovers only if a different settings change arrives later.
In the compiled binaries, direct still sends API requests through the proxy
Someone behind a proxy sets duo.proxy.mode to direct in a compiled language server. Their GitLab API requests keep going through the proxy, and nothing warns them. The setting is new, so main has no equivalent.
The branch picks the route with the agent and dispatcher options. Bun’s fetch ignores both and reads http_proxy and https_proxy itself. The language server also writes any system proxy it detects into those variables.
@@ -204,8 +221,8 @@ export class Fetch extends FetchBase implements LsFetch {
{
...init,
signal: controller.signal,
- agent: this.#getAgent(input),
- dispatcher: this.#dispatcher,
+ agent: this.#getAgent(input, options),
+ dispatcher: this.#getDispatcher(options),
},
super.fetch,
);
Bun ignores this line and the next, so the choice of route has no effect there.
The reviewer ran this branch’s compiled server against a logging proxy and a fake GitLab. The proxy saw the same requests in both modes:
GET personal_access_tokens/self
GET version
POST graphql
POST code_suggestions/direct_access
Under Node, direct does avoid the proxy. Under Bun, WebSockets avoided it too, tested over ws://.
Fix: no one-line change is known. Passing proxy as an empty string, null or false to Bun’s fetch still used the proxy. Direct mode needs another way to connect under Bun, or a clear warning that this build doesn’t support it.

### On the page, the words new in this version, 526 s

No verdict yet. The review is still running. So far, the compiled binaries have two serious faults: one stops some users’ servers from reaching GitLab, and the other leaves the new setting without effect on API requests. A third, less serious fault can bring back a signed-out user’s token.
After sign-out, a settings change can bring the old token back into an open workflow
Someone signs out, or their token is rejected, while a workflow or chat is open. Any setting then changes, and they send another message. If the workflow token is still cached, the message opens a WebSocket with the previous account’s token. It should fail with INVALID_API_CONFIGURATION.
The new settings handler rebuilds the connection details from the API service, which keeps the old address and token after they become invalid.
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
this.#setSslConfig(configService.get());
this.#setTelemetry(configService.get());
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
Runs on every settings change, including after the connection details were cleared.
Two temporary Jest tests showed it. The API service reported an invalid state but still returned the old token and address. An executor told that the API was invalid, then given a settings change, created its WebSocket client with:
{"gitlabInstanceUrl":"https://gitlab-base-url.example.com/","token":"mock_token"}
That test mocks the workflow token service. That a cached token gets this far in production comes from reading the code.
main has part of this: an executor created after the token became invalid already reads the old values. One that was already open stays cleared.
Smallest fix: on a settings change, refresh only when connection details are already set. Keep their address and token, and replace just the transport options.

### In the chat, 540 s

A third fault is on the page: http://127.0.0.1:38761/…/?t=…

- **Blocks the merge:** in the compiled binaries, setting a certificate option can stop the server from reaching GitLab at all. This is now confirmed by running compiled servers from `main` and from this branch.
- **Serious:** in those same binaries, `direct` mode still sends API requests through the proxy.
- **Less serious:** after sign-out, a settings change can bring the old token back into a workflow that is already open.

The review is still running, and the merge recommendation comes when it ends.

### On the page, the words new in this version, 678 s

Don’t merge it today. In the compiled binaries, the branch stops people with certificate options set from signing in, even if they never use the new setting.
What should happen to the branch?
I recommend fixing the sign-in and old-token faults, and adding a warning where direct can’t work yet. Those are small changes that make the branch safe for people who don’t use the setting. The cost is that direct still won’t cover API requests in the compiled binaries.
Who
main
This branch
With the small fixes
Compiled binary, certificate option set
Signs in
Sends GitLab no requests
Compiled binary, direct set
No such setting
API requests use the proxy, with no warning
API requests use the proxy, with a warning
Running under Node, direct set
Avoids the proxy
Signed out with a workflow open, then a setting changes
Next message fails, as it should
Next message can use the old token
If you pick either kind of fix, I’ll make it on this branch with tests, leave it uncommitted, and ask you again about merging. The other two picks start no work.
Merge it as it is
The three faults ship. You do the merge.
Make the small fixes first
Fixes the sign-in and old-token faults, and warns that direct doesn’t cover API requests in the compiled binaries.
Hold it until direct works in the binaries
Fixes the same two faults and finds another way to send requests under Bun. No working way that affects only Duo’s requests is known yet, so this is open-ended.
Leave the branch unmerged
Nothing changes for users, and the setting isn’t offered.
The three faults that matter
Someone running a compiled language server turns on ignoreCertificateErrors, or sets their own certificate. The settings update then throws before the server address and token are set, even if they never touch the new proxy setting. main doesn’t have this fault.
The Duo CLI fails the same way when NODE_TLS_REJECT_UNAUTHORIZED=0 is set. Compiled from main it signs in. Compiled from this branch it reports “not authenticated” and sends no requests.
For the language server, the reviewer ran both compiled versions against a fake GitLab, with httpAgentOptions.ca set and the certificate already trusted through NODE_EXTRA_CA_CERTS. The one from main signs in and calls the API. The one from this branch sends GitLab no requests at all. It recovers only if a different settings change arrives later.
Smallest fix: allow for the missing method, as in oldDirectDispatcher?.close?.()?.catch(() => {}), do the same in destroy(), and add a test that runs under Bun. In a scratch copy, the change to those two places stopped both errors under Bun and passed the type-check.
Under Node, direct avoided a real proxy for HTTP, HTTPS and both kinds of WebSocket. Under Bun, WebSockets avoided it too, tested over ws://.
Fix: no one-line change is known. Passing proxy as an empty string, null or false to Bun’s fetch still used the proxy, and so did node:https. Setting no_proxy while running did avoid it, but for the whole process. Direct mode needs another way to connect under Bun, or a clear warning that this build doesn’t support it.
Should direct cover all Duo traffic?
Someone sets direct because their proxy blocks Duo. The setting’s comment says it controls “Duo traffic”, but remote MCP servers, Snowplow telemetry and the Git remote lookup (git_remote_repository_info.ts) still use the proxy. I recommend correcting the description, since that keeps this change small and the rest can follow separately.
I’ll include your pick if you choose one of the fixes above. By itself it starts no work.
Keep the coverage and describe it accurately
The description lists what direct covers. Those three kinds of traffic still need the proxy.
Extend it to all three
The setting does what its comment says. The change grows, with more to test, and the limit in the compiled binaries still has to be solved for any of it sent with fetch.
Smaller faults and what was checked
Five small faults
A new test has a type error: simple_api_client.test.ts:157 lacks the required variables. tsc -p packages/lib_core --noEmit fails on it, but the normal build doesn’t.
The type-check listed in the commit messages checks nothing. The root tsconfig.json has "files": [], so tsc -p tsconfig.json --noEmit always passes.
Under Node, fetchBase in direct mode ignores a custom certificate authority and failed with DEPTH_ZERO_SELF_SIGNED_CERT. undici’s Agent needs connect rather than requestTls. Nothing calls it this way yet, and main builds its no-proxy Agent the same way.
The code that turns the setting into request options is copied into three classes. One shared function would do.
duo.proxy.mode has no user documentation.
What was run
The six test files the branch touches: 303 passed.
A wider unit run over src/common and four packages: 2,837 passed and 3 failed. The same 3 fail on main, and pass once the reviewer’s AI_AGENT shell variable is unset.
bun run compile passed, but entirely from cache.
Direct type-checks were clean for src/common, src/node, lib_config, lib_fetch and cli. lib_core has the error listed above.
ESLint and Prettier were clean on the changed files.
Not checked
Windows and macOS binaries, a real GitLab instance, or a company proxy that inspects TLS.
The integration, browser and network end-to-end tests.
wss:// in direct mode under Bun, because the test certificate was rejected.
A direct type-check of lib_workflow_executor, which a rootDir configuration error prevented.
Whether the editor extensions send duo.proxy.mode.

### On the page, the words new in this version, 691 s

Someone sets direct because their proxy is meant for other tools. The setting’s comment says it controls “Duo traffic”, but remote MCP servers, Snowplow telemetry and the Git remote lookup (git_remote_repository_info.ts) still use the proxy. I recommend correcting the description, since that keeps this change small and the rest can follow separately.

### In the chat, 695 s

The review is finished, and I recommend not merging today: http://127.0.0.1:38761/…/?t=…

In the compiled binaries, this branch stops people with certificate options set from signing in, even if they never use the new proxy setting. That fix is small; making `direct` mode work fully in those binaries is not.

The page asks you two things: what should happen to the branch, and whether `direct` should cover all Duo traffic. If you pick a fix, I'll make it with tests and leave it uncommitted. Nothing was tested on Windows or macOS binaries or against a real GitLab server.
