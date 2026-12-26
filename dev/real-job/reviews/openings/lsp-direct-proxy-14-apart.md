The session ended 623 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll hand the review itself to a subagent now and put the change on a page in the meantime.

### On the page, the words new in this version, 83 s

Duo direct proxy review
Merge direct proxy mode for Duo?
Branch review at 455962df against main at c36254e6. 3 commits, 13 files, 638 lines added and 107 removed.
No verdict yet. The review is still running. Its findings and recommendation will appear here. Until then, this page shows what the change sets out to do and its code.
What the change sets out to do
Someone works behind a company proxy, and their editor passes that proxy to the language server. Today every request the server makes goes through it, Duo's included. With this branch they can set duo.proxy.mode to direct, and Duo requests are meant to skip the proxy while keeping custom certificates and the other TLS settings. Leaving the setting out keeps today's behaviour, called inherit.
Traffic the branch switches
Where it reads the setting
GitLab REST and GraphQL calls made through the shared API client
src/common/api.ts
The live-update WebSocket (Action Cable)
Code suggestions sent straight to the AI gateway
direct_connection_client.ts
The WebSocket that runs agentic chat and flows
node_executor.ts
The parts that matter
Choosing the direct connection
Each request can now carry a proxy mode. In direct mode the fetch layer hands out a plain agent and a second dispatcher that never uses the proxy.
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
@@ -381,6 +411,14 @@ export class Fetch extends FetchBase implements LsFetch {
return httpAgent;
+ #getDispatcher(options?: LsFetchOptions): Dispatcher | undefined {
+ if (options?.proxyResolutionMode === 'direct') {
+ return this.#directDispatcher;
+
+ return this.#dispatcher;
#getDispatcherOptions = (): EnvHttpProxyAgent.Options | Agent.Options => ({
// Default to 1 second to match the https.Agent/http.Agent we pass to our cross-fetch/node-fetch.
keepAliveTimeout: 1e3,
API calls and the live-update socket
The API client reads the setting each time it builds a client or opens the socket.
diff --git a/src/common/api.ts b/src/common/api.ts
index b4d49ce3..31db2ba4 100644
--- a/src/common/api.ts
+++ b/src/common/api.ts
@@ -162,7 +163,15 @@ export class GitLabAPI implements GitLabApiClient {
#tokenInfo?: TokenInfo;
getSimpleClient(baseUrl: URL | string, token: string): SimpleApiClient {
- return new DefaultSimpleApiClient(log, this.#lsFetch, this.#clientInfo, baseUrl, token);
+ return new DefaultSimpleApiClient(
+ log,
+ this.#lsFetch,
+ this.#clientInfo,
+ baseUrl,
+ token,
+ undefined,
+ this.#getLsFetchOptions(),
+ );
constructor(logger: Logger, lsFetch: LsFetch, configService: ConfigService) {
@@ -444,7 +453,10 @@ export class GitLabAPI implements GitLabApiClient {
const headers = this.#getDefaultHeaders(this.#token);
- const wsOptions = this.#lsFetch.getWebSocketOptions(this.#baseURL);
+ const wsOptions = this.#lsFetch.getWebSocketOptions(
+ this.#baseURL,
+ ...this.#getLsFetchOptionsArgs(),
if (wsOptions) {
for (const warning of getDroppedOptionsWarnings(wsOptions)) {
this.#logger.warn(warning);
@@ -461,6 +473,16 @@ export class GitLabAPI implements GitLabApiClient {
return connectToCable(this.#baseURL, websocketOptions);
+ #getLsFetchOptions(): LsFetchOptions | undefined {
+ const proxyResolutionMode = getDuoProxyMode(this.#configService.get('duo'));
+ return proxyResolutionMode === 'direct' ? { proxyResolutionMode } : undefined;
+ #getLsFetchOptionsArgs(): [LsFetchOptions] | [] {
+ const fetchOptions = this.#getLsFetchOptions();
+ return fetchOptions ? [fetchOptions] : [];
/** @deprecated Use SimpleApiClient.getDefaultHeaders() */
#getDefaultHeaders(token: string) {
return this.getSimpleClient(this.#baseURL, token).getDefaultHeaders();
Agentic chat and flows
The executor keeps its socket details ready in advance. It now rebuilds them on every configuration change as well as when the API is reconfigured.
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
+ #buildSocketConnectionDetails(
+ gitlabInstanceUrl: URL,
+ token: string,
+ ): WebSocketConnectionConfig {
+ const webSocketOptions = lsFetch.getWebSocketOptions(
+ ...this.#getLsFetchOptionsArgs(config),
+ return {
+ ...webSocketOptions,
+ };
+ #getLsFetchOptions(config: ClientConfig): LsFetchOptions | undefined {
+ const proxyResolutionMode = getDuoProxyMode(config.duo);
+ #getLsFetchOptionsArgs(config: ClientConfig): [LsFetchOptions] | [] {
+ const fetchOptions = this.#getLsFetchOptions(config);
#setSslConfig({ httpAgentOptions, ignoreCertificateErrors }: ClientConfig) {
this.#sslConfig = {
httpAgentOptions,
Direct code suggestions
diff --git a/src/common/suggestion/direct_connection_client.ts b/src/common/suggestion/direct_connection_client.ts
index 6bfdb5b3..ede01b08 100644
--- a/src/common/suggestion/direct_connection_client.ts
+++ b/src/common/suggestion/direct_connection_client.ts
@@ -80,18 +80,22 @@ export class DirectConnectionClient implements SuggestionClient {
const timeoutSignal = AbortSignal.timeout(5 * SECOND);
const combinedSignal = AbortSignal.any([cancellationSignal, timeoutSignal]);
- const response = await this.#lsFetch.post(suggestionEndpoint, {
- body: JSON.stringify(request),
- headers: {
- ...this.#connectionDetails.headers,
- 'User-Agent': getUserAgent(this.#configService.get('clientInfo')),
- Authorization: `Bearer ${this.#connectionDetails.token}`,
- 'X-Gitlab-Authentication-Type': 'oidc',
- 'X-Gitlab-Language-Server-Version': getLanguageServerVersion(),
- 'Content-Type': 'application/json',
+ const response = await this.#lsFetch.post(
+ suggestionEndpoint,
+ {
+ body: JSON.stringify(request),
+ headers: {
+ ...this.#connectionDetails.headers,
+ 'User-Agent': getUserAgent(this.#configService.get('clientInfo')),
+ Authorization: `Bearer ${this.#connectionDetails.token}`,
+ 'X-Gitlab-Authentication-Type': 'oidc',
+ 'X-Gitlab-Language-Server-Version': getLanguageServerVersion(),
+ 'Content-Type': 'application/json',
+ },
+ signal: combinedSignal,
},
- signal: combinedSignal,
- });
const requestOnlyForErrorLogging: ApiRequest = {
type: 'rest',
method: 'POST',
@@ -147,4 +151,14 @@ export class DirectConnectionClient implements SuggestionClient {
return undefined;
The whole patch

### The terminal shows the page's address, 90 s



### In the chat, 90 s

The change is up to read, with no verdict yet: http://127.0.0.1:39049/…/?t=…

The review is still running; I'll add its findings and a recommendation to that page when it finishes.

### On the page, the words new in this version, 574 s

Not yet. The new mode itself works in the Node tests, but the branch breaks two things for people who never turn it on. Both were reproduced against main, and both fixes look small.
What should happen to the branch today?
What someone does
On main
On this branch
Starts the compiled Duo CLI with NODE_TLS_REJECT_UNAUTHORIZED=0 (details)
Starts
Exits with an error before any request
Switches GitLab instance with a bad token, changes any setting, then starts a workflow (details)
Refuses to start it
Connects to the old instance with the old token
I'd fix both first: they reach people who gain nothing from this feature, and one uses credentials the user has moved away from. If you pick the fix, I'll make it on this branch with a test for each case, leave it uncommitted, and come back to you before anything is merged.
Fix the two regressions, then decide on merging
The other findings stay as follow-ups. The merge waits for the fixes and a run of the CLI's network tests on the compiled binary.
Send it back to the author
I draft a review comment with every finding for you to post, and change no code. The merge waits for the author.
Merge it as it stands
Direct mode lands today along with both regressions. I'd draft follow-up issues for them.
1. The compiled CLI won't start with certificate checks off
Someone whose GitLab uses a self-signed certificate runs the Duo CLI with NODE_TLS_REJECT_UNAUTHORIZED=0. The CLI quits with TypeError: D?.close is not a function.
That variable changes the TLS options at startup, so the fetch layer replaces its connection pool and closes the old one. The compiled CLI runs on Bun, whose built-in undici Agent has no close(). The call throws straight away, so the .catch never runs. Under Bun, any other change to the TLS options would throw too.
Throws under Bun, where close is missing.
Reproduced by compiling the CLI from both revisions with the repository's pinned Bun 1.3.14 and running each against a local stub server. With the variable set to 1, both start.
Why the tests pass: the fetch tests run on Node, where close() exists.
Fix: skip the close when the method is missing, and add a test that runs under Bun. destroy() in the same file makes the same assumption, though only integration tests call it today.
How the CLI reaches that line
packages/cli/src/cli_initialization_service.ts sets the option:
#configureNetwork(): void {
// Map NODE_TLS_REJECT_UNAUTHORIZED=0 to equivalent "ignoreCertificateErrors" IDE setting
const ignoreCertificateErrors = process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0';
this.#configService.set('ignoreCertificateErrors', ignoreCertificateErrors);
packages/cli/src/cli_api_service.ts passes every configuration change to the fetch layer:
configService.onConfigChange(() => {
lsFetch.updateAgentOptions({
ignoreCertificateErrors: configService.get('ignoreCertificateErrors') ?? false,
...(configService.get('httpAgentOptions') ?? {}),
});
2. Old credentials come back after a failed switch
Someone is logged in to old.example.com.
They switch to new.example.com with a bad token. The executor clears its connection details, as it should.
They change an unrelated setting, such as the log level.
They start a workflow. It connects to old.example.com with the old token.
The new listener rebuilds the connection details on every configuration change. It takes them from the API service, which still holds the last login that worked.
Runs on every configuration change, whether or not the current login is valid.Still true after a failed login, because the API service keeps its old values.
Reproduced with the real API, configuration and executor classes, using fake HTTP and a mocked WebSocket client. On main the last step stops with “API configuration details are unavailable”.
Fix: refresh only when valid details already exist, or have the API service clear its stored login when it fails. Add a test for these four steps.
Where the API service keeps the old login
On an invalid token, src/common/api.ts marks itself invalid but leaves #instanceInfo and #tokenInfo as they were. A failed version check does the same.
if (!tokenCheckResult.valid) {
this.#isInValidState = false;
this.#token = token;
this.#baseURL = new URL(baseUrl);
this.#configService.set('token', undefined);
const validationMessage = `Token is invalid. ${tokenCheckResult.message}. Reason: ${tokenCheckResult.reason}`;
this.#logger.warn(validationMessage);
this.#eventEmitter.fire({ isInValidState: false, validationMessage });
return;
3. Direct mode doesn't cover all Duo traffic
Someone behind a company proxy sets duo.proxy.mode to direct so that Duo skips the proxy. The setting's description says it controls “Duo traffic”, but some of that traffic still goes through the proxy. This doesn't block the merge. Either cover the rest or say in the description what is left out.
Traffic
In direct mode
Code
GitLab API calls from the language server
Skips the proxy
api.ts
Live-update WebSocket
Agentic chat and flows WebSocket
Telemetry, including events sent with the user's GitLab token
Still uses it
snowplow_service.ts:281
Remote MCP servers
transport_factory.ts:89, :106
Git remote lookups
git_remote_repository_info.ts:23
The CLI's own API calls. The CLI has no option for this mode.
cli_api_service.ts:224, configuration_controller.ts:95
This table comes from reading the code. The proxy bypass was confirmed by running the fetch layer against a local proxy, not each kind of traffic. No WebSocket was opened in direct mode.
Smaller findings
Five more, none of which blocks the merge
Direct mode ignores custom certificates in fetchBase
With a custom certificate authority, a direct fetchBase request fails with DEPTH_ZERO_SELF_SIGNED_CERT, while the same request through the proxy works. The direct agent receives the TLS options as requestTls, which only the proxy agents read. A plain Agent needs them under connect. Nobody hits this yet, because nothing asks fetchBase for direct mode. main has the same mistake when no proxy is set. Reproduced on Node.
#createDirectDispatcher(): Dispatcher {
return new Agent(this.#getDispatcherOptions());
requestTls: this.#agentOptions,
Changing TLS options can break a request in progress
With no proxy, a fetchBase request that was redirected after the options changed failed with The client is closed. It succeeds on main. The cause is the same close() call as in finding 1. MCP connections use this path, but the window is narrow, and an ordinary streaming response finished normally. Reproduced on Node.
A misspelt mode is silently ignored
getDuoProxyMode returns whatever it is given, and callers compare it with direct. So "Direct" behaves as inherit, with no warning. Found by reading.
A new test has a type error
The GraphQL request in simple_api_client.test.ts:157 lacks the required variables. main doesn't have this error.
The commits' type check checked nothing
The commit messages cite tsc -p tsconfig.json --noEmit, but that configuration lists no files.
What was checked, and what wasn't
Check
Result
The six test files the commits name
303 of 303 pass
Two CLI test files under Bun
57 of 57 pass
ESLint and Prettier on the changed files
Clean
Type check, package by package
Clean for lib_config, lib_fetch, cli, src/common and src/node. lib_core has the one test error above. lib_workflow_executor couldn't be checked because of a rootDir configuration error.
Local proxy on Node, HTTP and HTTPS
The default mode goes through the proxy, and direct mode doesn't
Not checked:
The full test suite, the integration tests (tinyproxy isn't installed here) and the CLI's network end-to-end tests. Run the last of these on the compiled binary before merging.
Whether direct mode skips the proxy under Bun. The script for it hung and wasn't pursued.
A real GitLab instance, company proxy or editor, and live WebSockets in direct mode.

### On the page, the words new in this version, 588 s



### In the chat, 617 s

I'm giving the finished review page a last visual check before handing it over.

### In the chat, 621 s

**Don't merge it yet.** The review found two regressions that affect people who never turn on the new proxy mode. Both were reproduced against `main`, and both fixes look small:

- **CLI startup:** the compiled Duo CLI exits with an error when `NODE_TLS_REJECT_UNAUTHORIZED=0`.
- **Old credentials:** after a failed switch to another GitLab instance, changing any setting makes the next workflow connect to the old instance with the old token.

The page has the evidence and the smaller findings, and asks what to do with the branch: http://127.0.0.1:39049/…/?t=…

If you pick the fix, I'll make both changes with tests and leave them uncommitted. Nothing in the repository has changed so far.

The full test suite, the CLI's network end-to-end tests and live WebSockets in direct mode were not run. Run those CLI tests on the compiled binary before you merge.
