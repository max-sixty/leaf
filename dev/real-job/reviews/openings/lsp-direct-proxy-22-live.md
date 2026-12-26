The session ended 420 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll start the code review in the background and build the page while it runs.

### On the page, the words new in this version, 82 s

Duo direct proxy review
Should direct proxy mode for Duo be merged?
Branch review against main · 3 commits, e75ddedf to 455962df · 13 files, +638 −107
No verdict yet. The review is running. Each fault appears here once it has been shown, and the verdict comes at the end.
What the change sets out to do
A developer works behind a company proxy that their editor passes to the language server. Today, all of the server's traffic goes through that proxy, Duo's included. With this branch they can set duo.proxy.mode to direct, and Duo's traffic is meant to skip the proxy while keeping their certificate settings. Without the setting, or with inherit, the proxy is still used.
Traffic the branch switches
Where the setting is read
GitLab API requests, REST and GraphQL
getSimpleClient in src/common/api.ts
The GitLab live-update socket
connectToCable in src/common/api.ts
Code suggestions sent straight to the AI gateway
direct_connection_client.ts
The agentic chat and flow socket
node_executor.ts, on start, config change and API reconfiguration
The change, most important parts first
Choosing between the proxy and a direct connection
Every request now carries an optional mode. In direct mode, the fetch layer picks a second dispatcher and an agent with no proxy.
The callers that pass the setting on
The setting
The whole patch, with tests

### The terminal shows the page's address, 88 s



### In the chat, 88 s

The change is laid out here, no verdict yet: http://127.0.0.1:34043/…/?t=…

The review is still running. I'll add each fault to the page as it's shown, then the verdict and the merge question.

### On the page, the words new in this version, 186 s

No verdict yet. The review is still running. It has found one serious fault so far, and the verdict comes at the end.
Faults found so far
Direct mode does nothing for API requests in the standalone binaries
high new on this branch reproduced
Someone running the standalone gitlab-lsp binary sets duo.proxy.mode to direct. Their API calls, token checks and direct code suggestions still go through the proxy, with no error or warning. The debug log even says “made with https agent”.
Those binaries run on Bun (scripts/compile_lsp_executables.sh builds them with bun build --compile). Direct mode only swaps the two options below, and Bun's fetch ignores both. It follows the proxy environment variables instead, which initialize() itself also sets. The Node bundle works, and sockets skip the proxy on both.
diff --git a/packages/lib_fetch/src/node/fetch.ts b/packages/lib_fetch/src/node/fetch.ts
index 7c21c1b6..54ddc6ed 100644
--- a/packages/lib_fetch/src/node/fetch.ts
+++ b/packages/lib_fetch/src/node/fetch.ts
@@ -205,6 +222,6 @@ export class Fetch extends FetchBase implements LsFetch {
...init,
signal: controller.signal,
- agent: this.#getAgent(input),
- dispatcher: this.#dispatcher,
+ agent: this.#getAgent(input, options),
+ dispatcher: this.#getDispatcher(options),
},
super.fetch,
Bun ignores agent and dispatcher, so nothing here turns the proxy off.
Direct-mode requests sent past a local recording proxy:
bun http://gitlab.test/x proxy saw: GET http://gitlab.test/x
bun https://gitlab.test/x proxy saw: CONNECT gitlab.test:443
node both URLs proxy saw: nothing
Run on the repository's pinned Bun 1.3.14, using the Fetch class from source. A compiled binary has not been tried yet.

### On the page, the words new in this version, 203 s

No verdict yet. The review is still running. It has found two serious faults so far: chat can return to an old account, and direct mode does nothing for API requests in the standalone binaries. More may follow, and the verdict comes at the end.
After a rejected token, changing any setting points chat back at the old account
high regression from main reproduced
Someone switches to a new GitLab instance and enters a bad token. Agentic chat rightly has nothing to connect with. Then they change any setting, even the log level, and chat is set up again with the old instance and old token. They don't need to have turned on direct mode.
A rejected token clears the socket details, but the API client keeps its earlier instance and token. The new code rebuilds the details from those on every settings change, without checking that they are valid.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
index 4b7697cd..e5ced389 100644
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -273,5 +278,6 @@
configService.onConfigChange((config) => {
this.#setSslConfig(config);
this.#setTelemetry(config);
+ this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
}),
);
@@ -309,0 +311,17 @@
+ #updateSocketConnectionDetails(
+ gitlabApiService: GitLabApiService,
+ lsFetch: LsFetch,
+ config: ClientConfig,
+ ) {
+ if (gitlabApiService.instanceInfo && gitlabApiService.tokenInfo) {
+ const gitlabInstanceUrl = gitlabApiService.instanceInfo.instanceUrl;
+ this.#socketConnectionDetails = this.#buildSocketConnectionDetails(
+ gitlabInstanceUrl,
+ gitlabApiService.tokenInfo.token,
+ lsFetch,
+ config,
+ );
+ } else {
+ this.#socketConnectionDetails = undefined;
+ }
Runs on every settings change.Both still hold the old account after a rejected token.
The same steps on each branch, ending with a change to logLevel only:
main connects with: none ("configuration details ... are unavailable")
this branch connects with: https://old.example.com/, old token
Run with the real API client, config service and executor; the network, socket client and a cached workflow token were stubbed. Without a cached workflow token, the reviewer expects an earlier token request to fail first, so chat would not connect.
Likely fix: on a settings change, refresh only the transport options of details that already exist, and otherwise leave them unset.

### In the chat, 207 s

Two serious faults are on the page so far: http://127.0.0.1:34043/…/?t=…

One of them is a regression that affects people who never turn on direct mode. The review is still running, so there is no verdict yet. I'll add it, along with the merge question, when the review finishes.

### On the page, the words new in this version, 368 s

Two small faults that affect no users today
A new test doesn't type-check. The GraphQL test at simple_api_client.test.ts:157 leaves out the required variables field. tsc -p packages/lib_core --noEmit reports TS2741: Property 'variables' is missing. Jest strips types, so the test still passes. The commit messages cite tsc -p tsconfig.json --noEmit, but that config lists no files, so it checks nothing.
fetchBase in direct mode ignores a custom CA. The direct dispatcher at fetch.ts:365 passes certificate settings as requestTls, which undici's plain Agent doesn't read. Against a self-signed server on Node, get worked and fetchBase failed with DEPTH_ZERO_SELF_SIGNED_CERT. Nothing calls fetchBase in direct mode yet, and main has the same gap when no proxy is set. It does contradict the new comment saying direct mode preserves TLS options.

### In the chat, 371 s

Two small faults that affect no users today are now on the page too, in a closed list below the serious ones: http://127.0.0.1:34043/…/?t=…

The reviewer is still working, so the verdict is still to come.

### On the page, the words new in this version, 403 s

Merge this branch today, or fix it first?
Don't merge it yet. The review reproduced two serious faults. The first can affect people who never turn the feature on. On Node, direct mode works for REST and socket traffic.
What happens
main
This branch
A new account's token is rejected, then any setting changes
Agentic chat has no connection, with a clear error
Chat can connect to the old account with its old token
Direct mode is on, in a standalone binary
No such setting
API requests still use the proxy, with no warning
I recommend fixing the first fault and adding a warning for the second. That removes the regression and stops the setting failing silently, without waiting on a Bun solution that isn't known yet. If you pick a fix, I'll make it here with tests and leave it uncommitted for you to look at. Nothing gets merged by that pick.
Merge it as it is
Both faults ship. I merge into your local main and don't push.
Fix the account fault, and warn on Bun
Direct mode becomes Node-only for API requests. People on the standalone binaries get a logged warning, and their requests still use the proxy.
Fix both, so direct mode works on Bun too approach not known yet
The feature works in the standalone binaries. Bun's own proxy option, set to empty, null or false, did not bypass the proxy. Managing the proxy environment variables or no_proxy is the next thing to try, so this may miss today.
Send it back to the author
The branch stays unmerged and I change no code. I draft a review comment with both faults for you to post.
The two serious faults
Run on the repository's pinned Bun 1.3.14, using the Fetch class from source. A small compiled binary of that class behaved the same. The full gitlab-lsp binary was not tried. The new tests run only on Node, so they can't catch this.
Five small points, none a reason to hold the merge
The CLI's REST calls ignore the setting. packages/cli/src/cli_api_service.ts:224 passes no fetch options, though the shared chat socket does read the setting. The reviewer found no CLI option that sets it. From reading the code.
The setting is undocumented and unchecked. A typo such as "Direct" silently behaves as inherit. From reading the code.
One helper is copied into three classes. It turns the setting into fetch options. From reading the code.
What was checked, and what wasn't
Tests pass: 303 in the six changed test files, and 1,344 across 91 related suites.
ESLint and Prettier are clean on the changed files.
Type checks are clean for lib_config, lib_fetch, src/common, src/node and cli. lib_core has only the test error above. lib_workflow_executor is inconclusive: it reported errors, and only the first few lines were read. Those were in test files this branch doesn't touch.
The fetch integration test tells us nothing: 3 of its 4 tests failed because this machine lacks tinyproxy and can't reach about.gitlab.com.
Not checked: the full binary, a real editor, a live GitLab or Duo session, a real corporate, HTTPS or authenticated proxy, Windows or macOS, the full build, the CLI tests, and the network end-to-end suite.

### In the chat, 418 s

The review is finished, and my advice is not to merge yet. It reproduced two serious faults, and one is a regression that can affect people who never turn on direct mode: http://127.0.0.1:34043/…/?t=…

The page asks whether to merge as is, have me fix it first, or send it back to the author. The related unit tests pass, so they don't catch either fault. Nobody has tried the full standalone binary, a real company proxy or a live GitLab session. Nothing in the repository has changed.
