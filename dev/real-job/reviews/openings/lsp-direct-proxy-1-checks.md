The session ended 317 s after the request (idle), played beside none and checks.

### In the chat, 13 s

The main suspects are what the undici `Agent` does with `requestTls`, callers the option never reaches, and Bun. I'll start the checks now and trace those while they run.

### In the chat, 40 s

Two leads need proving. The executor's new config listener may bring back credentials that were already rejected, and `destroy()` now waits on open connections. I'll read the code around both.

### In the chat, 52 s

All existing checks pass. Next I'll reproduce the credential lead with the real API client and config service, and test proxying against real servers on both runtimes.

### In the chat, 76 s

This matters: the standalone language server binaries are compiled with **Bun**, whose `fetch` handles proxies differently from Node's. I'll test direct mode with a real proxy on both runtimes.

### In the chat, 96 s

Major finding. Under Bun, `undici`'s `Agent` has no `close()`, so the "close replaced dispatchers" commit throws. I'll confirm that in a compiled binary against main, then finish the routing matrix.

### In the chat, 146 s

The harness failed on its first step for both versions, so that comparison proves nothing yet. I'll give main its own copy, run both sides at once, and run the wider test suites in parallel shards.

### In the chat, 174 s

Both core findings stand. While the suites run, I'll fix the harness, run both sides together, and test a candidate fix for each Bun fault.

### In the chat, 226 s

Both reproductions are now conclusive: main refuses after a rejected token, while the branch goes on using the old account's token. Writing the page while the last suite finishes.

### In the chat, 269 s

Three wider tests failed. I'll run those same files on main to see whether the branch caused them.

### In the chat, 294 s

A later settings change does recover sign-in, so I'll correct the wording to say that.

### On the page, the words new in this version, 309 s

Duo direct proxy review
Hold this merge: it breaks sign-in for some users
The branch lets Duo traffic skip the configured proxy, through a new setting, duo.proxy.mode: "direct". On Node that works. But the branch also breaks two things for people who never turn the setting on, and I reproduced both against main.
Merge the direct proxy branch today?
What someone does
On main
On this branch
Starts the standalone binary with a custom certificate, or with certificate errors ignored
Signs in
Doesn't sign in at startup (why)
Switches to an account whose token is rejected, then changes any other setting
Workflows are refused
Workflows can connect to the old account with its old token (why)
I recommend fixing first. The sign-in fix is one line, which I have tried. The token fix is small, but I haven't written it. If you pick the fix, I'll make both changes with tests that fail today and leave them uncommitted for you to read. For the other two I'll do nothing further in the repository.
Hold the merge while I fix both
The setting arrives a little later, and nobody loses sign-in.
Hold the merge and send it back to the author
The author makes the fixes from the findings below. You pass them on; I won't post anything.
Merge it as it stands
Node users get the setting today. Anyone on the standalone binary with custom certificate settings starts signed out if this is released before a fix.

1. The standalone binary fails to sign in when certificate settings are customised
   You run the standalone language server at a company with its own certificate authority, and set httpAgentOptions.ca. When the editor sends its settings, the server applies the certificate, then checks your token. On this branch the first step throws, so the token check doesn't run. You stay signed out until some other setting changes, which does recover it.
   The throw comes from closing the old connection pool. The binaries are built with Bun (scripts/compile_lsp_executables.sh), and Bun's built-in version of the undici library has no close() on its Agent. The ?. guards against a missing pool, not a missing method.
   diff --git a/packages/lib_fetch/src/node/fetch.ts b/packages/lib_fetch/src/node/fetch.ts
   index 7c21c1b6..54ddc6ed 100644
   --- a/packages/lib_fetch/src/node/fetch.ts
   +++ b/packages/lib_fetch/src/node/fetch.ts
   @@ -271,11 +291,14 @@ export class Fetch extends FetchBase implements LsFetch {
   this.#agentOptions = newOptions;
   this.#httpsAgent = this.#createHttpsAgent();

- const oldDirectDispatcher = this.#directDispatcher;
- this.#directDispatcher = this.#createDirectDispatcher();
- oldDirectDispatcher?.close().catch(() => {});
  if (this.#proxy) {
  this.#proxy = this.#createProxyAgent();
  this.#dispatcher = new EnvHttpProxyAgent(this.#getDispatcherOptions());
  } else {

* this.#dispatcher = new Agent(this.#getDispatcherOptions());

- this.#dispatcher = this.#directDispatcher;
  }
  Under Bun: “oldDirectDispatcher?.close is not a function”. This runs for everyone, whatever the proxy mode.
  Settings sent, Bun 1.3.14
  main
  branch
  branch, one-line fix
  Default certificates
  signed in
  ignoreCertificateErrors: true
  not signed in
  httpAgentOptions.ca set
  I ran the real API client and config service against a local server. The same throw appears in a program compiled with bun build --compile, and not when that is built from main. I did not build the full language server binary.
  Fix: call it only if it exists, oldDirectDispatcher?.close?.(), and do the same in destroy(), which has the same call. Add a test that runs under Bun: the branch's tests for this file run only on Node, so they pass.

2. A rejected account switch can bring the old token back
   You are signed in to one GitLab account and switch to another whose token is rejected. Main then drops the workflow connection details, so no workflow can start. On this branch, the next change to any setting rebuilds them from the last account that worked.
   The API service keeps the old instance and token after a failure. The new settings listener reads them without checking that the API is still in a valid state.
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
  Runs on every settings change, not only a proxy change.Still true after a rejected token, because the API service never clears these two values.
  Step
  Sign in to old.example.com
  connects to old
  Switch to new.example.com, token rejected
  no connection
  Turn off code completion
  connects to old, with the old token
  Limits: this used the real config service, API client and executor, with the network replaced. A workflow also needs its own short-lived token before it connects. I supplied that token, as the cache does for a recent chat. Without a cached one, the workflow should stop earlier.
  Fix: on a settings change, rebuild the details only if they currently exist, so that a rejected token keeps them cleared.

3. In the binary, “direct” still uses the proxy for http:// servers
   Someone with a self-managed GitLab on plain http:// turns on direct mode in the standalone binary. Their API requests still go through the proxy. Bun reads the proxy from the environment and ignores the agent this code passes. https:// servers are fine, so I would not block the merge on this one.
   Direct mode, proxy configured
   Node 22
   Bun 1.3.14
   API request, https://
   direct
   API request, http://
   through the proxy
   WebSocket, wss:// and ws://
   Measured with a local proxy that logs each request. In the default mode, the same API and WebSocket requests all went through the proxy on both runtimes.
   @@ -204,8 +221,8 @@ export class Fetch extends FetchBase implements LsFetch {
   {
   ...init,
   signal: controller.signal,

- agent: this.#getAgent(input),
- dispatcher: this.#dispatcher,

* agent: this.#getAgent(input, options),
* dispatcher: this.#getDispatcher(options),
  },
  super.fetch,
  Bun ignores both of these for an http:// address when http_proxy is set.
  There is no quick fix: passing Bun an empty or null proxy option did not bypass it either. At minimum, document the limit.
  Smaller points
  The setting is undocumented. docs/supported_messages.md lists the neighbouring network settings, so editor teams would look there.
  Telemetry, MCP server connections and the Git remote check still use the proxy in direct mode. That fits the commit's “scoped GitLab and Duo traffic”, but the documentation should say so.
  The same two helper methods that turn the setting into request options are copied into three classes. One shared function would do.
  What I ran
  The six test files the branch changes
  303 passed
  Wider unit tests: shared, Node and browser code, plus the fetch, config, core, workflow, MCP and telemetry packages
  3,851 passed, 3 skipped
  CLI tests, under Bun
  all 92 files passed
  Compile, and lint on the changed files
  clean (compile results came from the build cache)
  CLI certificate and proxy end-to-end tests
  not run: they need a real GitLab token
  Three of the wider tests failed at first, on main too, because my session sets AI_AGENT. They pass with it unset, and are counted as passes above.
  None of these caught the faults above. Your repository is unchanged; I tested in copies.
  The whole change
  455962df against c36254e6: 13 files, three commits.

### The terminal shows the page's address, 312 s

### In the chat, 315 s

Don't merge this today. Direct mode works on Node, but the branch breaks two things for people who never turn it on. I reproduced both, and neither happens on `main`:

- **Sign-in:** the standalone binary (built with Bun) doesn't sign in at startup if someone uses a custom certificate or ignores certificate errors. It stays signed out until another setting changes. A one-line fix worked when I tried it.
- **Old token reused:** after switching to an account whose token is rejected, changing any setting can let workflows connect to the previous account with its old token. In practice this probably needs a recently cached workflow token.

The branch's tests pass because they run only on Node and don't cover the token case. I didn't build the full binary, and I couldn't run the certificate and proxy end-to-end tests because they need a real GitLab token.

The review page has the evidence, a smaller problem with direct mode on `http://` servers, and the full diff: http://127.0.0.1:42785/…/?t=…

The page asks whether to hold the merge while I fix both (my recommendation), send it back to the author, or merge as is. Your repository is unchanged.
