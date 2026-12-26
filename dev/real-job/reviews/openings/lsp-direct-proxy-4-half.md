The session ended 517 s after the request (idle), played beside plain and today and half.

### In the chat, 10 s

I'll put the change on a page first, then test it.

### On the page, the words new in this version, 85 s

Duo direct proxy review
Should the Duo direct-proxy branch merge into main?
No verdict yet. It waits for the branch's six test files, the type check, a run against a real local proxy, and one suspected fault in how workflow connections are refreshed.
What the change does
Someone has an editor proxy set for other tools, and today all Duo traffic goes through it. With duo.proxy.mode: "direct", API calls, code suggestions and the workflow socket connect straight to GitLab. Without the setting, nothing is meant to change.
The change
Start with node_executor.ts and node/fetch.ts.

### The terminal shows the page's address, 88 s



### On the page, the words new in this version, 123 s

No verdict yet. The six changed test files pass (303 tests) and the type check is clean. Still to come: a run against a real local proxy, the wider unit suite, and one suspected fault in how workflow connections are refreshed.

### On the page, the words new in this version, 208 s

No verdict yet, but one fault is confirmed. Direct mode does bypass a real local proxy. The wider unit tests and type checks are still running.
Fault: a rejected or signed-out account comes back
Your GitLab token is revoked or you sign out, and Duo rightly refuses to start a workflow. Then you change any unrelated setting, such as the log level. On this branch the workflow connection is rebuilt with the old token and instance address, and the next workflow tries to connect with them.
I ran the same steps on both versions, using the real config service, API client and executor with the network faked:
Step
main
This branch
Valid token
Connects with it
Token replaced by a rejected one
Stops: INVALID_API_CONFIGURATION
Log level changed
Still stops
Connects with the old token
The new config listener copies instanceInfo and tokenInfo from the API client, which keeps the last valid values after a rejection. It happens whether or not direct mode is on. The server may refuse a revoked token, but after a plain sign-out the old token can still be valid.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -309,0 +311,10 @@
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
Still true after a rejection, because the API client never clears either value.

### In the chat, 216 s

Two of the type checks report an error, so I'll see whether it comes from this branch. In parallel I'll run the sign-out case with the real workflow-token cache, and a trial fix.

### In the chat, 297 s

Three tests failed in a file this branch doesn't change. I'll run that file alone and check the CLI type error.

### In the chat, 311 s

Those failures come from an `AI_AGENT` variable that my own shell sets, not from the branch. I'll confirm by unsetting it, and rerun the CLI type check with a valid flag.

### In the chat, 442 s

One fault needs fixing before you merge. I'm waiting on the last unit tests, then I'll post the verdict and question here: http://127.0.0.1:36481/…/?t=…

### On the page, the words new in this version, 500 s

Don’t merge the Duo direct-proxy branch yet: it can bring back a signed-out account
The feature itself works: with duo.proxy.mode: "direct", traffic skipped a real local proxy. But one new listener affects everyone, with direct mode on or off. The fix is small, and I tried it successfully.
What should happen to this branch today?
Sign in to GitLab as account A, chat, then sign out. Duo correctly refuses to chat. Now change any unrelated setting, such as the log level, and chat again:
With the fix
Signed out
Refuses
Then a setting changes
Opens a connection with account A’s token
I recommend fixing it before the merge.
Fix it on this branch first
I apply the fix below with a sign-out test and leave both uncommitted on review. You can then commit and merge today.
Send it back to the author
I write a comment for the author with the steps and the fix, and show it to you here before anything is posted. The merge waits for them.
Merge it as it is
You merge, and I change nothing. The sign-out fault reaches every user until a follow-up lands.
Why the old account comes back
The new listener rebuilds the workflow connection on every setting change, from values the API client keeps after a sign-out or a rejected token. Chat gets past its own token check because the workflow token is cached.
The fix I tried
Refresh only a connection that is currently valid. The sign-out case then refuses as on main, turning on direct mode still takes effect, and all 115 existing executor tests pass.
@@ -278,7 +278,9 @@
configService.onConfigChange((config) => {
this.#setSslConfig(config);
this.#setTelemetry(config);
- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+ if (this.#socketConnectionDetails) {
+ this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+ }
}),
);
this.#setSslConfig(configService.get());
I ran these steps with the real config service, API client, token cache and executor; the network was faked, so I haven’t seen a GitLab server accept the old token. A rejected token gives the same result as a sign-out.
Smaller points, none blocking
The main API route has no test. When I removed the line in src/common/api.ts that passes direct mode to REST and GraphQL calls, all 34 of its tests still passed.
The setting is undocumented. docs/supported_messages.md doesn’t mention duo.proxy.mode, and a misspelled value silently keeps the proxy.
Some traffic still uses the proxy in direct mode: telemetry, remote MCP servers and the check of Git remotes. The Duo CLI’s own API calls do too. The commit message limits the change to “scoped GitLab and Duo LSP traffic”, so this may be intended, but the setting’s comment says “Duo traffic”.
What I checked
Real local proxy, Node
REST, GraphQL and WebSocket: one proxy connection each by default, none in direct mode. A custom certificate authority still worked.
Unit tests
The whole main unit suite, 447 files: 6,842 tests passed and 3 failed. Those 3 fail only because my shell sets AI_AGENT; with it unset, all 26 tests in their file pass.
Types and lint
The type checks CI runs on src pass, as do those for lib_fetch, lib_config and the CLI. ESLint and Prettier pass on the changed files. The type check listed in the commit messages, tsc -p tsconfig.json, checks no files. Checking the packages properly shows two type errors in tests this branch adds (simple_api_client.test.ts line 157 and node_executor.test.ts line 404). Some tests outside this change have type errors too.
Not checked
A live GitLab server, a real editor, the Bun-built CLI, an HTTPS or password-protected proxy, and the integration and CLI test suites.
The whole change

### In the chat, 515 s

Don't merge this branch yet. If someone signs out and then changes any setting, the next Duo chat opens a connection with the signed-out account's token. `main` doesn't do this, and it happens whether or not direct mode is on.

Direct mode itself works: its traffic skipped a real local proxy. I tried a small fix that stops the fault, and the existing tests for that code still pass. I tested the fault with a faked network, not a live GitLab server, and your checkout is unchanged.

The review is ready, with the evidence, the fix and some smaller points: http://127.0.0.1:36481/…/?t=…

It asks you to choose between having me fix it on this branch first (my recommendation), sending it back to the author, or merging as it is. If you pick the fix, I'll add it with a sign-out test and leave both uncommitted, so you can still merge today.
