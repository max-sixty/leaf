The session ended 343 s after the request (idle), played beside none and checks.

### In the chat, 68 s

The branch's tests, type-check and lint all pass. I'm now testing a suspected bug in a scratch copy: the workflow executor may bring back an old token after sign-out. The Leaf page comes after that.

### In the chat, 261 s

Three failures in one test file the branch doesn't touch. I'm running that file on `main` too, so I know whether the branch caused them.

### In the chat, 294 s

The three failures come from my own session: it sets `AI_AGENT`, which those tests read. I'm rerunning the file without that variable, along with the CLI tests.

### On the page, the words new in this version, 338 s

Direct proxy review
Fix one regression, then merge direct proxy mode
A user signs out of GitLab, then changes any setting. On this branch, the part of the language server that runs Duo workflows picks their old token up again. On main the token stays cleared. The fix is a small guard. The feature itself routes traffic as intended.
Branch review at 455962df, three commits, 13 files. The commits reference merge request !3462, which I have not opened.
How should this branch go forward?
Token used for workflows
main
This branch
With the guard
Signed in
current
After sign-out
none
After sign-out and a settings change
old token
I recommend adding the guard first, because the change is small and the fault involves credentials. If you pick that, I'll add it with a regression test and leave both uncommitted for you to look over. I won't merge anything.
Add the guard here, then merge
I make the change on this branch. You review a few extra lines before merging today.
Send it back to the author
I draft a review comment with the failing case and the suggested guard. The merge waits for the author.
Merge as it is and fix it afterwards
Direct mode lands now, and so does the regression, for every user whether or not they turn direct mode on.
The regression: a settings change restores the old token
Signing out clears the workflow connection details, but GitLabAPI keeps its last instanceInfo and tokenInfo. The branch now rebuilds the connection details on every settings change and checks only that those two values exist, so it rebuilds them from the signed-out session.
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
  New: runs on every settings change, including after sign-out.
  Both values survive sign-out, so this check passes.
  What I tested. I ran the real config service, API client, fetch layer and executor against a local stand-in for GitLab, on both main and the branch. The step that fetches a workflow token was stubbed. In the real code, a chat's workflow token is cached until shortly before it expires, so that step can still succeed after sign-out. I have not tested whether the editor's sign-in check blocks the chat first.
  The guard
  Refresh the details only when there are some. A new sign-in still builds them with the current proxy mode. With this in a scratch copy, the old token stayed cleared and the existing executor tests passed.
  index e5ced389..96d6a2cf 100644
  @@ -278,7 +278,9 @@ export class DefaultNodeExecutor implements NodeExecutor, Executor {

- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);

* if (this.#socketConnectionDetails) {
  What direct mode covers
  Someone sets duo.proxy.mode to direct because their editor's proxy is meant for other tools. These connections then skip the proxy. The default, inherit, still uses it.
  Traffic
  In direct mode
  How I know
  GitLab REST calls and sign-in checks
  Direct
  Ran through a local proxy, which saw none of them
  WebSocket connections
  Ran the fetch layer's options in a real connection. Unit tests cover both callers, workflows and ActionCable
  GraphQL and direct code suggestions
  Read the code; unit tests cover it
  Telemetry, MCP servers, public Git remote lookups
  Still proxied
  Read the code; these calls never pass the mode
  Custom certificate authorities and “ignore certificate errors” both worked on direct REST calls.
  Smaller points that need not block the merge
  One unused path ignores certificate settings. fetchBase in direct mode rejected a server that my custom certificate authority should have allowed. Only MCP calls fetchBase, and it never asks for direct mode, so nobody hits this today. The cause is that the direct dispatcher is given requestTls, an option undici's plain Agent does not read. main builds its no-proxy dispatcher the same way.
  The setting is undocumented. The branch adds no documentation, so users won't learn that telemetry and MCP stay on the proxy.
  The Duo CLI would apply the mode only partly. Its workflow socket would go direct while its REST client stayed on the proxy. I found no way to set the mode from the CLI today.
  Checks
  Tests in the six changed test files
  303 passed
  Type-check, ESLint and Prettier on the changed files
  Passed
  Full unit suite
  No failures from this branch. 6,842 passed. Three more failed only because my session sets AI_AGENT, and passed once I unset it
  Duo CLI tests
  All 92 test files passed
  Integration and end-to-end suites
  Not run
  The whole change

### The terminal shows the page's address, 339 s

### In the chat, 342 s

Don't merge this branch as it stands. It has one regression to fix first, and the fix is small. The full review is here: http://127.0.0.1:33205/…/?t=…

After a user signs out, any settings change makes the Duo workflow executor pick up their old token again. This doesn't happen on `main`, and it affects users who never turn direct mode on. I reproduced it by calling the executor directly with the workflow-token step stubbed. I haven't checked whether the editor's sign-in check would block the chat first.

Direct mode itself sends GitLab and Duo traffic around the proxy as intended. Telemetry, MCP servers and public Git remote lookups still use the proxy, and the branch doesn't document that. The unit and CLI tests pass, but I didn't run the integration or end-to-end suites.

The page asks how you want to proceed. If you choose the fix, I'll add it with a regression test and leave both uncommitted for you to review. I haven't changed anything in your repo.
