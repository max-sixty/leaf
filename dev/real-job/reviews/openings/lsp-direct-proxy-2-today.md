The session ended 233 s after the request (idle), played beside today and plain.

### On the page, the words new in this version, 38 s

Duo direct proxy review
Letting Duo traffic bypass the proxy: review in progress
No verdict yet. Someone behind a company proxy has all their Duo traffic sent through it today. With this branch they can set duo.proxy.mode to direct, and Duo should then connect straight to GitLab while keeping their custom certificates. Without the setting, nothing should change.
Three commits, 13 files, 455962df against main.
What the verdict waits for
Type check, lint and the tests of the changed files
Whether custom certificates survive direct mode on real connections
Whether any Duo traffic still uses the proxy in direct mode
Whether closing old connections can hang or break a request
The change
The routing itself is in the first file; the next three decide when it applies. Tests are last.

### The terminal shows the page's address, 40 s

### In the chat, 91 s

The type check and the 303 tests in the changed files pass. I'm now testing direct mode against a real proxy and TLS server, and checking a suspected stale-login problem in the workflow executor.

### On the page, the words new in this version, 108 s

Type check and tests pass: the whole repository compiles and all 303 tests in the six changed test files pass. Lint is still running.

### On the page, the words new in this version, 205 s

Don’t merge yet: direct proxy mode works, but the branch can reuse an old login
Someone behind a company proxy can set duo.proxy.mode to direct, and Duo’s requests to GitLab then skip the proxy and keep their certificate settings. That part held up on real connections. But the branch also changes when the workflow connection is rebuilt, and that brings back a login GitLab has replaced, even for people who never use the new setting.
What should happen before this merges?
A user moves from GitLab server A to server B, and B rejects their token. On main, agentic chat then refuses to connect. On this branch, any later settings change lets it connect to A again with A’s token (evidence). I recommend fixing that first: it is one condition and a test. Once you pick, I’ll make any edits here with tests and leave them uncommitted. I won’t merge or push.
Merge as it stands no edits
Direct mode ships now. The old-login problem ships too, for everyone, and needs a follow-up.
Fix the old login, then merge one condition, one test
A rejected login stays rejected. The certificate gap stays, which no request in direct mode reaches today.
Fix the login and the certificate gap, then merge two small edits, two tests
Also makes remote MCP servers honour custom certificates when there is no proxy. That is a fault main already has, so it widens what this branch changes.
Findings

1. A rejected login comes back after any settings change (fix before merging)
   When GitLab rejects a token, the API client announces it and the executor drops its connection details. The client still holds the last good server and token, though. The branch’s new listener reads those on every settings change, such as adding a workspace folder, and restores the connection without checking that the login is still valid.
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
  Runs on every settings change, including after a rejected login.
  Rejected login, then a settings change
  Starting a workflow
  main
  Refused, no connection made
  This branch
  Connects with the old server and old token
  Branch, rebuilding only while details exist
  Refused, and the file’s other 115 tests pass
  I ran this with a temporary test on the executor, using mocked services, and separately confirmed that the real API client keeps server A’s address and token after B rejects the login. I did not reproduce it in an editor. A workflow first needs its own short-lived token, so the likely case is chat, which reuses a cached one.

2. One of the two direct connection types ignores certificate settings (not reached today)
   The branch promises that direct mode keeps custom certificates (fetch.ts:19). It does for API requests and WebSockets. The connection used by fetchBase passes them as requestTls, which undici’s plain Agent ignores; it reads connect.
   diff --git a/packages/lib_fetch/src/node/fetch.ts b/packages/lib_fetch/src/node/fetch.ts
   index 7c21c1b6..54ddc6ed 100644
   --- a/packages/lib_fetch/src/node/fetch.ts
   +++ b/packages/lib_fetch/src/node/fetch.ts
   @@ -339,6 +362,10 @@ export class Fetch extends FetchBase implements LsFetch {
   return new ProxyAgent(this.#agentOptions);

- #createDirectDispatcher(): Dispatcher {
- return new Agent(this.#getDispatcherOptions());
- }
-

async #fetchLogged(
input: RequestInfo | URL,
init: LsRequestInit,
These options carry the certificates as requestTls, which Agent does not read.
Only remote MCP servers use fetchBase, and they never ask for direct mode, so no user meets this through the new setting yet. The branch’s certificate test checks only the other connection type, so it passes. 3. Some traffic still uses the proxy in direct mode (worth documenting)
Remote MCP servers, telemetry, and the lookup of a Git remote’s default branch don’t pass the setting on.
The Duo CLI’s own API requests don’t either.
All GitLab API requests from the language server go direct, not only Duo features.
The setting isn’t in the docs, and the branch doesn’t say which traffic it covers.
The commit describes “scoped GitLab and Duo LSP traffic”, so I read these as limits rather than faults.
What I checked
Local HTTPS and WebSocket server with a self-signed certificate, behind a local proxy. Results were the same with the certificate supplied and with checking turned off.
Connection
Default, proxy set
Direct, proxy set
API request
Connects through the proxy
Connects, proxy skipped
WebSocket
fetchBase (MCP)
Proxy skipped, certificate refused
The type check passes, as do lint and formatting on the changed files and all 303 tests in the six changed test files. I did not run the rest of the test suite.
Shutdown now waits for open connections to finish, which could hang on a long stream, but I found no production code that calls it.
I did not test in an editor, against a real GitLab server, or with the compiled CLI.
The whole change

### In the chat, 220 s

The checks are finished and the verdict is on the page. I'm looking over how it renders before I hand it to you.

### On the page, the words new in this version, 228 s

Someone behind a company proxy can set duo.proxy.mode to direct, and Duo’s requests to GitLab then skip the proxy and keep their certificate settings. That part held up on real connections. But the branch also changes when the workflow connection is rebuilt, and that can bring back the previous login after GitLab rejects a new one, even for people who never use the new setting.
A user moves from GitLab server A to server B, and B rejects their token. On main, agentic chat then refuses to connect. On this branch, after any later settings change it can connect to A again with A’s token (evidence). I recommend fixing that first: it is one condition and a test. Once you pick, I’ll make any edits here with tests and leave them uncommitted. I won’t merge or push.

### In the chat, 232 s

**Don't merge this yet.** Direct proxy mode works for GitLab API and WebSocket connections, but the branch adds a login bug that also affects people who never turn the setting on. If GitLab rejects a new token, a later settings change can reconnect Duo workflows to the previous server with the old token; `main` refuses to connect.

The fix is one condition plus a test. I tried the condition temporarily and it worked, and the branch is unchanged. The review also covers a smaller certificate gap and the traffic that still uses the proxy:

http://127.0.0.1:39105/…/?t=…

The page asks whether to merge as is, fix the login bug first (my recommendation), or fix the certificate gap too. If you pick a fix, I'll make it with tests and leave it uncommitted.

The type check, lint and the 303 tests in the changed test files pass; I didn't run the rest of the suite. I reproduced the login bug in a test with mocked services, not in an editor or against a real GitLab server.
