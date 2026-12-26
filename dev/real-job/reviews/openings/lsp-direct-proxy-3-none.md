The session ended 417 s after the request (idle), played beside none and checks.

### In the chat, 113 s

Tests, types and lint are clean so far. I'm now writing throwaway tests against a real local proxy to check two suspicions, and then I'll build the Leaf page.

### In the chat, 366 s

The review is done: one regression to fix before merging. I'm finishing the CLI tests and building the page now.

### On the page, the words new in this version, 411 s

Duo direct proxy review
Fix one regression, then merge direct proxy mode
With duo.proxy.mode: "direct", requests and WebSockets to GitLab skipped a real local proxy every time, and the default still used it. But an open Duo session can now come back to life on an account the user has left. The fix is one condition.
Fix the old-account reconnect before merging?
A user is signed in to GitLab A with a Duo chat open. They switch to GitLab B and B rejects the token. Then they change any setting, even the log level, and send a message in that open chat:
Message sent in the open chat
main
This branch
Branch + fix
After B rejects the token
Refused
After the next settings change
Connects to A with A’s token
I'd fix it first: the change is small and I have already tried it on a copy. If you choose the fix, I'll add it with a regression test on review and leave it uncommitted. I won't merge under either choice.
Fix it, then merge
You review one extra condition and a test before merging today.
Merge as it stands
Open sessions can reconnect to the previous account until a follow-up lands. I'll draft the follow-up issue here.
Why the old account comes back
A rejected token clears the session's connection details, but the API client keeps the last valid instance and token. The branch now rebuilds the details from those on every settings change.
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
  Runs on every settings change, including after the details were cleared on purpose.
  The fix I tried
  Refresh the details only if the session still has some. The reconnect stopped, and all the existing executor tests passed, including the one that switches to direct mode.
  @@ -278,7 +278,9 @@

- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);

* if (this.#socketConnectionDetails) {
* }
  Limits. It needs a cached workflow token, which chat sessions share until it expires. I reproduced a rejected token, not a sign-out. On main, a new session opened in this state already connects to A. The fix leaves that older bug alone.
  Smaller points, none blocking
  Direct mode loses custom certificates on one path nobody uses yet. fetchBase(…, direct) rejected a server whose CA was configured, and also ignored “ignore certificate errors”. The direct dispatcher passes requestTls, which undici's plain Agent does not read; it needs connect. No caller passes direct mode to fetchBase. The same option is on main, where MCP servers over HTTPS use this path when there is no proxy. fetch.ts
  The setting covers more, and less, than “Duo traffic”. In the language server it applies to every GitLab API call, including token checks. MCP servers and telemetry still use the proxy, and the Duo CLI's REST calls would ignore it, though the CLI has no way to set it today. The comment on the setting should say so. config_service.ts
  Client authors can't find it. docs/supported_messages.md lists the settings a client can send, and this one is missing.
  The same two helpers are copied into three classes. #getLsFetchOptions and #getLsFetchOptionsArgs could be one shared function.
  What I checked
  Unit tests
  6,845 passed, 7 skipped, none failed
  Types, ESLint, Prettier
  Clean; the last two on the changed files
  Real proxy and TLS server
  HTTP, HTTPS and WebSocket: inherit went through the proxy, direct did not. Custom CA and ignored certificate errors worked in both.
  CLI unit tests
  All 92 test files passed
  Not run
  The integration suite, which needs live GitLab and tinyproxy; CLI end-to-end tests; a real editor
  Compared 455962df with main at c36254e6; main has not moved since the branch started. The commits cite !3462, the merge request, and #2490, its issue; I read neither.
  The whole patch

### The terminal shows the page's address, 412 s

### In the chat, 416 s

Don't merge this yet: it has one regression, and the fix is a single condition. Direct proxy mode itself works, but an open Duo chat can reconnect to the previous GitLab account with its old token. That happens when a switch to another account is rejected and the user then changes any setting.

I reproduced this on the branch but not on main, and the fix stopped it in a scratch copy. The full unit suite, CLI unit tests and type check pass. I didn't run the integration or CLI end-to-end tests, or try it in a real editor.

The review page has the evidence, the proposed fix and four smaller points that don't block the merge:

http://127.0.0.1:33371/…/?t=…

It asks whether to fix this first or merge as is. If you pick the fix, I'll add it with a regression test on `review`, uncommitted. Nothing in your repository has changed so far, and the merge is yours either way.
