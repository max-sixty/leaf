The session ended 247 s after the request (idle), played beside checks and none.

### In the chat, 64 s

I'm testing two suspected faults against the real code: a stale token being reused after sign-out, and TLS options being lost in direct mode. After that I'll build the Leaf page.

### On the page, the words new in this version, 185 s

Duo proxy: merge?
Direct proxy mode works, but it can bring back a signed-out user’s token
The branch adds a setting, duo.proxy.mode: "direct", that makes the language server reach GitLab without going through the editor or system proxy. I ran it against a real local proxy and it does that. I would fix one fault before merging. The full unit suite is still running, so this verdict could change.
Merge this branch today?
Someone uses agentic chat, signs out, and then any setting changes in their editor. If a chat message reaches the language server after that:
Version
What the next chat message does
main
Refused with “invalid API configuration”
This branch
Opens a connection with the old token
This branch with the fix
Refused, as on main
This affects everyone, including people who never turn on direct mode. I recommend the fix because it is one small edit. If you pick it, I’ll make the edit with a regression test and leave it uncommitted for you. The other two picks start no work.
Fix the token fault, then merge
You merge after looking over one more small change.
Merge as it is
Direct mode ships now, and so does the fault until a follow-up lands.
Don’t merge today
main stays as it is. People who need direct mode keep waiting.
Why the old token comes back
On sign-out, the flow runner clears its connection details, so nothing can connect. The GitLab API client doesn’t clear its own copy of the last valid token. The branch now rebuilds the connection details on every settings change, and it reads that leftover copy without checking whether the user is still signed in.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
index 4b7697cd..e5ced389 100644
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -267,39 +272,35 @@ export class DefaultNodeExecutor implements NodeExecutor, Executor {
this.#disposables.add(this.#actionExecutor);
this.#secretRedactor = secretRedactor;

- this.#setSocketConnectionDetails(gitlabApiService, lsFetch);

* this.#setSocketConnectionDetails(gitlabApiService, lsFetch, configService);
  this.#disposables.add(
  configService.onConfigChange((config) => {
  this.#setSslConfig(config);
  this.#setTelemetry(config);
* this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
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

* #setSocketConnectionDetails(
* gitlabApiService: GitLabApiService,
* lsFetch: LsFetch,
* configService: ConfigService,
* ) {
* this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, configService.get());
  gitlabApiService.onApiReconfigured((data) => {
  if (data.isInValidState) {

- const gitlabInstanceUrl = data.instanceInfo.instanceUrl;
- token: data.tokenInfo.token,

* this.#socketConnectionDetails = this.#buildSocketConnectionDetails(
* data.instanceInfo.instanceUrl,
* data.tokenInfo.token,
* lsFetch,
* configService.get(),
* );
  } else {
  this.#socketConnectionDetails = undefined;
  @@ -307,6 +308,51 @@ export class DefaultNodeExecutor implements NodeExecutor, Executor {
* #updateSocketConnectionDetails(
* config: ClientConfig,
* if (gitlabApiService.instanceInfo && gitlabApiService.tokenInfo) {
* const gitlabInstanceUrl = gitlabApiService.instanceInfo.instanceUrl;
* gitlabInstanceUrl,
* gitlabApiService.tokenInfo.token,
* config,
* } else {
* this.#socketConnectionDetails = undefined;
* }
*
* #buildSocketConnectionDetails(
* gitlabInstanceUrl: URL,
* token: string,
* ): WebSocketConnectionConfig {
* const webSocketOptions = lsFetch.getWebSocketOptions(
* ...this.#getLsFetchOptionsArgs(config),
* return {
* token,
* ...webSocketOptions,
* };
* #getLsFetchOptions(config: ClientConfig): LsFetchOptions | undefined {
* const proxyResolutionMode = getDuoProxyMode(config.duo);
* return proxyResolutionMode === 'direct' ? { proxyResolutionMode } : undefined;
* #getLsFetchOptionsArgs(config: ClientConfig): [LsFetchOptions] | [] {
* const fetchOptions = this.#getLsFetchOptions(config);
* return fetchOptions ? [fetchOptions] : [];
  #setSslConfig({ httpAgentOptions, ignoreCertificateErrors }: ClientConfig) {
  this.#sslConfig = {
  httpAgentOptions,
  New: runs on every settings change, not only a proxy change.
  Both values are still set after sign-out, so this check passes.
  The same can happen when someone switches to an account whose token is rejected: the previous account’s token is the one left over.
  How I reproduced it
  I ran the real settings service, API client, workflow token cache and flow runner together, with network replies and the socket faked. I signed in and chatted, signed out, changed openTabsContext, then sent another chat message. The branch created a second socket client with the old token; main did not. The chat gets that far because its separate workflow token stays cached after sign-out.
  I did not test an editor. Its interface may block chat after sign-out, which would make this harder to reach. I also don’t know whether signing out revokes the token on the GitLab side; if it does, the connection would be rejected there.
  The fix I tried
  Refresh the details only if they exist, keeping the address and token already in them. With it, the sequence above is refused again and the branch’s existing flow runner tests pass. I removed the trial edit afterwards.
  @@ -280,3 +280,11 @@

- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);

* if (this.#socketConnectionDetails) {
* const { gitlabInstanceUrl, token } = this.#socketConnectionDetails;
  Smaller points, none blocking
  Point
  What it means
  Some traffic still uses the proxy
  Remote MCP servers, telemetry and the check that identifies a Git remote don’t follow the setting. The commit message says “scoped GitLab and Duo” traffic, so this may be intended, but the setting’s own comment says “Duo traffic”.
  The setting is undocumented and unchecked
  docs/supported_messages.md doesn’t mention it. A misspelled value such as "Direct" silently keeps the proxy, with no warning.
  One request path loses a custom certificate
  In direct mode fetchBase ignores the configured certificate authority, and my test request failed with DEPTH_ZERO_SELF_SIGNED_CERT. Nothing calls it in direct mode today. It would matter if MCP servers were added to the setting.
  destroy() can wait on an open stream
  It now waits for connections to finish, and was still waiting after 3 seconds with a stream open. Only integration tests call it today.
  What I checked
  Check
  Result
  HTTPS request through a local proxy, custom certificate
  Default mode used the proxy; direct mode bypassed it. Both returned 200.
  Type-check and build
  Passed, from Turbo’s cached results for these sources
  Lint and formatting, changed files
  Passed
  Unit tests
  Running
  Integration, CLI and browser tests; a real editor; a live WebSocket
  Not run
  The whole change
  13 files, 638 lines added and 107 removed, in three commits.

### The terminal shows the page's address, 188 s

### In the chat, 189 s

The review page is up while the full unit suite finishes: http://127.0.0.1:44699/…/?t=…

### On the page, the words new in this version, 220 s

The branch adds a setting, duo.proxy.mode: "direct", that makes the language server reach GitLab without going through the editor or system proxy. I ran it against a real local proxy and it does that. I would fix one fault before merging. The full unit suite passes, but it doesn’t cover this case.
Tries to connect with the old token
All 447 suites passed: 6,845 tests, 7 skipped. I unset AI_AGENT, a variable my own shell sets that makes three unrelated tests fail.

### On the page, the words new in this version, 241 s

### In the chat, 245 s

I'd fix one fault before you merge: after someone signs out, any settings change can make the language server reuse their old token for the next agentic chat message. `main` refuses that message, and the fault doesn't depend on the new proxy setting being on.

The review is ready: http://127.0.0.1:44699/…/?t=…

The page asks whether to fix, merge as is, or hold. If you pick the fix, I'll make the small edit with a regression test and leave it uncommitted. Nothing in the repository has changed yet.

Direct mode itself works: it bypassed a real local proxy in my test. The full unit suite passes but doesn't cover the sign-out case. I reproduced the fault with the real language server code but a faked network, not in an editor, whose interface may block chat after sign-out. I didn't run the integration, CLI or browser tests.
