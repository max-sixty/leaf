The session ended 393 s after the request (idle), played beside one other of its side.

### In the chat, 6 s

I'll have a page of the change put up while I do the review.

### On the page, the words new in this version, 69 s

Duo direct proxy review
Letting GitLab Duo traffic skip the proxy
No verdict yet; the review is in progress. Below is the change itself. Confirmed faults will appear beside the code they concern, and the merge decision will follow.
What the change sets out to do
You work behind a proxy that your editor or system needs for other tools. Today the language server sends GitLab Duo’s requests through that proxy too. With this branch you could set duo.proxy.mode to direct, and the Duo requests below would connect straight to the server. Your certificate settings are meant to apply either way.
The default, inherit, is meant to leave everything as it is on main.
Traffic
What the branch changes for direct
GitLab API, REST and GraphQL
Each API client the language server makes carries the mode (code)
Live updates (ActionCable)
The WebSocket gets a non-proxy agent (code)
Direct code suggestions
The request carries the mode (code)
Duo Workflow socket
Connection details are rebuilt whenever settings change (code)
Branch review against main: three commits, e75ddedf (the feature), 82dcf3b0 (closes replaced connections) and 455962df (tests only). Runtime code is 7 files, +339 −104; tests are 6 files, +299 −3. The aims above come from the code and the author’s commit messages, and haven’t been verified yet.
The change, most important first
1. Choosing proxy or direct for each request
The core of the change. The Node client now keeps a second, proxy-free connection pool and picks between the two per request. It also closes the old pool when certificate settings change. In fetch.ts, every request method gains an optional argument for the mode.
2. Sending API, live-update and suggestion traffic direct
These callers read the setting and pass it along. Most changed lines in simple_api_client.ts are the same argument added to each request method.
3. The Duo Workflow socket
The workflow executor now rebuilds its stored connection details on every settings change, as well as when the API is reconfigured.
4. The setting itself
Adds duo.proxy.mode and treats a missing value as inherit.
5. Tests
Six test files, folded. The branch changes no documentation.

### The terminal shows the page's address, 84 s



### On the page, the words new in this version, 196 s

No verdict yet; the review is in progress. One fault is confirmed so far: a settings change can bring back the previous account’s connection. The merge decision will follow.
Confirmed fault: after a failed sign-in, a settings change brings back the previous account’s connection
You are signed in to a.example.com, then switch to b.example.com with a bad token. The sign-in fails and the executor drops its connection details, so a workflow should stop with INVALID_API_CONFIGURATION. Then you change any setting, such as the log level. The next workflow connects to a.example.com with the old token.
Cause. The new code rebuilds the details on every settings change, and checks only that an instance and a token are stored. A rejected token marks the API as invalid but leaves the last good instance and token stored:
this.#token = token;
this.#baseURL = new URL(baseUrl);
this.#configService.set('token', undefined);
const validationMessage = `Token is invalid. ${tokenCheckResult.message}. Reason: ${tokenCheckResult.reason}`;
this.#logger.warn(validationMessage);
this.#eventEmitter.fire({ isInValidState: false, validationMessage });
return;
}
let instanceVersion: string;
src/common/api.ts:233–243, not changed by this branch
Shown by running it in a copy of the repository:
The real GitLabAPI, signed in to A and then given a bad token for B, reported isInValidState as false but still returned A’s URL and token.
In the executor’s own test harness, a failed sign-in, then a logLevel change, then a workflow run created a WebSocket client with the old URL and token.
Whether main does the same is still being checked.
Runs on every settings change, including after a failed sign-in.True after a failed sign-in too: the previous account’s values are still stored. isInValidState isn’t checked.

### On the page, the words new in this version, 213 s

if (!tokenCheckResult.valid) {
this.#isInValidState = false;
src/common/api.ts:231–240, not changed by this branch

### In the chat, 214 s

I've finished the review, and the full write-up is going onto the page now. **Don't merge yet: there's one small regression to fix first.** The proxy bypass itself works.

After a failed sign-in, any later settings change reconnects an already open workflow using the previous account's address and token. On main, the same test stops with an error instead. A one-line guard fixes it in my scratch copy; your branch is unchanged.

I'll tell you when the page has the full findings and the merge question.

### On the page, the words new in this version, 290 s

Don’t merge the Duo proxy bypass yet: it needs one small fix
The bypass itself works, and Duo traffic still uses the proxy by default. But the branch breaks something for everyone, whether or not they turn the bypass on: after a failed sign-in, a chat that is already open can reconnect with the previous account. I haven’t tried it against a live GitLab or in an editor (what I checked).
What should happen with this branch?
Take someone signed in to a.example.com with a chat open. They switch to b.example.com, the token is rejected, and then they change any setting, such as the log level. When they continue the chat:
main
It stops with INVALID_API_CONFIGURATION
This branch
It connects to a.example.com with the old token
With the fix
It stops, as on main
I recommend fixing it here, because the fix is one condition and already passes in a scratch copy. Only that choice starts work: I’ll make the change on this branch and leave it uncommitted for you to look at. I won’t merge or push.
I fix it on this branch, then it’s ready to merge
You get the fix and its regression test to look at before you commit them.
Send it back to the author with finding 1
The author makes the fix, so the merge waits for them.
Merge as is and fix finding 1 afterwards
The bypass lands today. Until the fix follows, open chats can reconnect with the previous account as shown above.
Findings
1. After a failed sign-in, a settings change restores the old account fix before merging
When a token is rejected, the workflow executor drops its connection details. The branch now rebuilds them on every settings change, even when the bypass is off. It checks only that an instance and a token are stored, not that the sign-in is valid:
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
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
New: runs on every settings change, including after a failed sign-in.Still true after a failed sign-in, because the previous account’s values are kept.
Those values are kept because a rejected token marks the API as invalid without clearing instanceInfo or tokenInfo. This code is the same on main:
src/common/api.ts
Evidence. I ran one test against both versions of node_executor.ts: an invalid sign-in, a logLevel change, then a workflow. main stopped with INVALID_API_CONFIGURATION; the branch created a WebSocket client with the old URL and token. Separately, the real GitLabAPI still returned the old account’s details after a bad token. The sockets were mocked.
Who it reaches. A workflow or chat that is already open, with its workflow token still cached. Starting a new workflow first needs an API call, which fails without a token. From reading the code, an executor created after the failed sign-in picks up the old details on main too; that part predates this branch.
The fix, not applied
Rebuild the details only when there are some. A successful sign-in still sets them.
@@ -278,6 +278,8 @@
- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+ if (this.#socketConnectionDetails) {
In a scratch copy with this fix, all 116 tests in node_executor.test.ts pass, including a new regression test for this case. That test should go in with the fix.
2. The new setting is undocumented can follow
Editor extension authors look in docs/supported_messages.md for the settings they can send, and duo.proxy.mode isn’t there. A misspelt value gives no warning either: anything other than direct behaves as inherit.
3. One request method ignores certificate settings when direct no effect today
packages/lib_fetch/src/fetch.ts promises that direct keeps custom certificates and the ignore-certificate-errors setting. fetchBase breaks that promise, because the direct pool is given them under a name it doesn’t read:
#createDirectDispatcher(): Dispatcher {
return new Agent(this.#getDispatcherOptions());
#getDispatcherOptions = (): EnvHttpProxyAgent.Options | Agent.Options => ({
// Default to 1 second to match the https.Agent/http.Agent we pass to our cross-fetch/node-fetch.
keepAliveTimeout: 1e3,
requestTls: this.#agentOptions,
});
undici’s ProxyAgent reads requestTls. A plain Agent takes connect instead.
packages/lib_fetch/src/node/fetch.ts
Evidence. Against a local server with a self-signed certificate, direct get succeeded with the custom certificate or with errors ignored. Direct fetchBase failed with “self-signed certificate”.
Why it can wait. Only the MCP connections call fetchBase (transport_factory.ts:89 and :106), and they don’t ask for direct. main has the same flaw for MCP when no proxy is set.
What the bypass covers
Setting duo.proxy.mode to direct is for people whose editor or system proxy is meant for other tools. It covers part of the language server’s traffic. The rest is worth knowing about but isn’t a fault:
In direct mode
Skips the proxy (code)
Set to skip the proxy; not tried on a real WebSocket (code)
Telemetry
Still uses the proxy (snowplow_service.ts:281)
MCP servers
Still use the proxy (transport_factory.ts:89, :106)
Looking up a remote’s default branch
Still uses the proxy (git_remote_repository_info.ts:23)
Duo CLI
Has no way to set the option today
If the CLI gains the option, cli_api_service.ts:224 and configuration_controller.ts:95 must pass it on too, and how Bun treats proxy environment variables needs a test.
What I checked
The type-check passes, and so do the 303 tests in the six test files the branch touches.
With a real local proxy, HTTP and HTTPS get requests made no proxy connection in direct mode and did in inherit mode.
A custom certificate authority and the ignore-certificate-errors setting both work with direct get.
After a proxy blocks sign-in, switching to direct and sending the token again signs in without a restart. Sending the mode alone doesn’t, but the docs tell clients to send their settings on every update.
Not checked: a live GitLab, a real WebSocket through or around a proxy, an actual editor, the full test suite, or lint.
The whole diff
Branch review against main, most important first, with files folded. Three commits: e75ddedf (the feature), 82dcf3b0 (closes replaced connections) and 455962df (tests only). Runtime code is 7 files, +339 −104; tests are 6 files, +299 −3.
The core of the change. The Node client now keeps a second, proxy-free connection pool and picks between the two per request. It also closes the old pool when certificate settings change. The new pool doesn’t receive those settings (finding 3). In fetch.ts, every request method gains an optional argument for the mode.
Adds duo.proxy.mode, which is undocumented (finding 2), and treats a missing value as inherit.
Six test files. None covers a failed sign-in followed by a settings change (finding 1).

### On the page, the words new in this version, 318 s

Don’t merge yet: the proxy bypass needs one fix
GitLab Duo’s new proxy bypass works, and is off by default. But even with it off, a chat left open after a failed sign-in can reconnect with the previous account. I haven’t tried a live GitLab or an editor (what I checked).
You have a chat open on a.example.com. You switch to b.example.com, the token is rejected, and you change any setting. When you continue the chat:
I recommend fixing it here: the fix is one condition, tested in a scratch copy. Only that choice starts work, and I’ll leave the changes uncommitted for you to look at.

### On the page, the words new in this version, 356 s

GitLab Duo’s new proxy bypass works, and is off by default. But even with it off, changing any setting after a failed sign-in can reconnect an open chat to the previous account. I haven’t tried a live GitLab or an editor (what I checked).

### In the chat, 392 s

The review is ready: http://127.0.0.1:39955/…/?t=…

**Don't merge yet.** The regression after a failed sign-in needs its one-line fix first; the other two findings are minor and can wait. The type-check and the 303 tests in the files this branch touches pass. I didn't test against a live GitLab, in a real editor or with a real WebSocket through a proxy, and I didn't run the full test suite or lint.

The page asks how you want to handle the merge. I recommend having me add the fix and a regression test to this branch, uncommitted, for you to look over. You can also send it back to the author, or merge now and fix it afterwards.
