The session ended 563 s after the request (idle), played beside today and half and plain.

### In the chat, 8 s

I'll start the project's checks in the background while I read the code and set up the page.

### In the chat, 56 s

Putting the change itself on a page first, without a verdict yet.

### On the page, the words new in this version, 83 s

Duo direct proxy review
Direct proxy mode for Duo traffic: review in progress
Today, a user whose editor sits behind a proxy sends all Duo traffic through it. With this branch, setting duo.proxy.mode to direct makes the language server connect to GitLab without that proxy. The default, inherit, is meant to change nothing. I have no verdict yet.
What the verdict waits for
Unit tests for the changed packages
Type check and lint
Real requests through a local proxy, in both modes
Whether the agent’s socket settings stay correct after a rejected token
The whole change
Start with node/fetch.ts, which picks the route, then node_executor.ts, which rebuilds the agent’s socket settings.

### The terminal shows the page's address, 87 s



### In the chat, 89 s

The change is on the page, no verdict yet: http://127.0.0.1:40037/…/?t=…

### In the chat, 105 s

The page renders cleanly. Next I'll run the type check and lint alongside the unit tests, plus read what happens before the agent opens its socket.

### In the chat, 149 s

The root type check took half a second because `tsconfig.json` lists no files, so it proves nothing. I'll check each project instead, alongside the probes.

### In the chat, 435 s

That last run never started because I passed a wrong flag. Rerunning the remaining `src` tests as two parallel shards, and checking what CI type-checks.

### In the chat, 517 s

All tests pass. Now I'll put the verdict, evidence and decision on the page.

### On the page, the words new in this version, 542 s

Don’t merge yet: chat can reuse a signed-out token
The new proxy setting works: in direct mode, requests and sockets skipped a real local proxy. But the branch also adds a bug that affects everyone, whether or not they use the setting. The fix is small, and I have tested it on a copy.
Fix the token bug before merging?
You sign out of GitLab with a Duo chat open, then open another folder. On main, your next chat message is refused because you are signed out. On this branch, the chat gets your old token and old GitLab address back and tries to connect with them.
Next message in an open chat, after…
main
This branch
With the fix
Signing out, then any settings change
Refused
Uses the old token
A new token is rejected, then any settings change
Switching to an unreachable GitLab address, then any settings change
Uses the old token and address
I recommend fixing it first. If you pick the fix, I’ll make it on this branch with a regression test and leave it uncommitted. If you pick merging as is, I’ll draft the follow-up issue. The merge itself stays with you.
Fix the token bug, then merge
A signed-out chat stays signed out. It costs a small edit and another CI run.
Merge as is and fix it afterwards
The proxy setting lands now. Until the follow-up, open chats can send a token the user has dropped.
Why the old token comes back
When a token is rejected, the executor clears its socket details. The branch now rebuilds them on every settings change, from the API service. That service still holds the last working token and address after a failure, so the rebuild restores them.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -278,5 +278,6 @@
configService.onConfigChange((config) => {
this.#setSslConfig(config);
this.#setTelemetry(config);
+ this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
}),
);
Runs on every settings change, including an opened folder, with no check that the API is still signed in.
It needs a chat whose workflow token is still cached. Otherwise fetching that token should fail first, before any socket is opened. In my test the socket client was a stand-in: I saw the old token and address handed to it, and the real client sends that token in its authorization header.
The fix I tested
Refresh the details only while there are some to refresh. A successful sign-in still rebuilds them. All 115 existing executor tests pass with it, plus the three cases above.
@@ -278,7 +278,9 @@ export class DefaultNodeExecutor implements NodeExecutor, Executor {
- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+ if (this.#socketConnectionDetails) {
+ }
this.#setSslConfig(configService.get());
Smaller points, none blocking
The setting is undocumented, and narrower than it sounds. docs/supported_messages.md doesn’t mention duo.proxy.mode. MCP servers, telemetry, the Git remote lookup and the Duo CLI’s API calls all still use the proxy in direct mode. The docs should say so.
Turning it on after a failed sign-in needs the token again. With a dead proxy, sending only the new mode left the server signed out. Sending the mode with the token recovered it. Editor extensions should send both.
A new test has a type error. The GraphQL test at simple_api_client.test.ts:157 omits the required variables. The type check listed in the commit messages, tsc -p tsconfig.json, checks no files, so it could not catch this. I found no CI job that would either.
Direct mode would ignore a custom certificate in fetchBase. That call failed with a certificate error where the proxied one worked. Nothing calls it in direct mode today, so no user is affected yet. The other request types honoured the certificate.
What I checked
Check
Result
Unit tests: changed packages and all of src
Pass
Formatting and lint on changed files
Types, project by project
One new error, above. lib_workflow_executor can’t be checked alone; it stops on a config error that main has too
HTTPS, HTTP and WebSocket through a local proxy
inherit used the proxy every time; direct never did. Both accepted a custom certificate
Not run
The full build, the integration tests, the CLI’s own tests, and a real GitLab server

### On the page, the words new in this version, 553 s

@@ -273,5 +278,6 @@

### In the chat, 562 s

Don't merge this yet. The new proxy setting works, but the branch also adds a bug that affects everyone, even with the setting off. After signing out, an open Duo chat can get the old GitLab token back at the next settings change and try to connect with it.

The review is ready: http://127.0.0.1:40037/…/?t=…

The page asks whether to fix this before merging, which I recommend. The fix is one added condition, and it held up when I tested it on a copy. If you pick it, I'll make the change here with a regression test and leave it uncommitted.

The unit tests I ran (the changed packages and all of `src`) and lint pass. I didn't run the full build, the integration tests or the CLI's own tests, and I didn't test against a real GitLab server. The page also lists four smaller points that don't block the merge.
