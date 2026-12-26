The session ended 364 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll hand the fault-finding to a reviewer now and put the change itself on a page while it runs.

### On the page, the words new in this version, 87 s

Duo direct proxy review
Should the Duo direct-proxy branch be merged?
No verdict yet. The review is running. Its findings and a recommendation will replace this line. Until then, this page shows what the branch changes.
review against main: 3 commits, 13 files, 638 lines added and 107 removed
What the branch sets out to do
A developer sits behind a company proxy, and their editor passes that proxy to the language server. Today every request goes through it, Duo’s included. With this branch they can set duo.proxy.mode to direct, and the traffic below connects straight to the server. Their certificate settings still apply. Without the setting, or with inherit, requests are meant to go as they do now.
Traffic given the direct option
Where the setting is read
GitLab REST and GraphQL calls made through a SimpleApiClient
api.ts, when getSimpleClient creates the client
The GitLab live-update WebSocket (Action Cable)
api.ts, on each connectToCable
Code suggestions sent over a direct connection
direct_connection_client.ts, on each request
The agentic flow executor’s socket
node_executor.ts, at start-up, on API reconfiguration and on every config change
The parts that matter most
Choosing the route for a request
The fetch layer keeps a second, proxy-free connection pool and picks between the two per request. When options such as certificates change, it builds a new pool and closes the old one.
Applying the setting to GitLab API calls
The options are handed to the client when it is constructed.
Refreshing the flow executor’s connection
The executor now rebuilds its connection details whenever configuration changes, as well as when the API is reconfigured.
The whole change

### The terminal shows the page's address, 92 s



### In the chat, 94 s

The change is laid out at http://127.0.0.1:37015/…/?t=…. There's no verdict yet.

### In the chat, 98 s

The branch is laid out on the page: what it sets out to do, the parts that matter most, and the whole diff: http://127.0.0.1:37015/…/?t=…

There is no merge recommendation yet. A separate reviewer is reading the callers and running the tests. When it reports, I'll put its verdict, each fault with its evidence, and the merge decision on the same page.

### In the chat, 279 s

The review is back. I'll check its main claims against the code before putting them on the page.

### In the chat, 299 s

The main claims hold up against the source. Now I'll bring the page up to date.

### On the page, the words new in this version, 329 s

Hold the Duo direct-proxy merge for one fix
The new setting works: with it on, traffic skipped a real test proxy. But the branch also lets an agentic flow connect with the old GitLab token after sign-out, even for people who never turn the setting on.
What should happen to this branch today?
Someone uses agentic chat, signs out, then changes any setting. If a flow then starts:
Code
What the flow does
Token the test server received
main
Stops: “API configuration details unavailable”
none
This branch
Opens a socket to GitLab
the signed-out one, Bearer good
I recommend fixing it first, because the repair is a few lines in one method. A second, narrower fault is worth fixing at the same time. Nothing has been changed yet.
Fix both faults, then decide on the merge
I make both fixes with tests on this branch and leave them uncommitted. Then I ask you here about merging.
Send it back to the author
I draft the review comment here for you to post. The merge waits for the author.
Merge it as it is
I merge it into your local main without pushing. Both faults go in with it.
After sign-out, a settings change brings the old token back
Fix before merging
At sign-out, the flow executor correctly drops its connection details. The branch adds a listener that rebuilds them on every settings change, using the instance and token held by the API service. That service never clears those two at sign-out. It only marks itself invalid, which the new code doesn’t check.
Runs on every settings change, whichever setting it was.Still true after sign-out, so the old details return.
What sign-out does in src/common/api.ts, lines 231–241
The branch doesn’t change this code. instanceInfo and tokenInfo are left as they were.
if (!tokenCheckResult.valid) {
this.#isInValidState = false;
this.#token = token;
this.#baseURL = new URL(baseUrl);
this.#configService.set('token', undefined);
…
this.#eventEmitter.fire({ isInValidState: false, validationMessage });
return;
}
Who can hit it. A flow also needs a workflow token, and fetching a new one fails after sign-out. So the likely case is someone who used agentic chat shortly before, while that token is still cached. The test ran the real API, config, fetch and executor code but supplied the workflow token itself, so this last step comes from reading the code.
Fix. On a settings change, refresh the connection only if there is one, and keep its address and token. This is a sketch and hasn’t been run:
if (this.#socketConnectionDetails) {
const { gitlabInstanceUrl, token } = this.#socketConnectionDetails;
this.#socketConnectionDetails = this.#buildSocketConnectionDetails(
gitlabInstanceUrl, token, lsFetch, config,
);
It needs a test that signs out and then changes a setting.
Changing certificate settings can break an MCP request in progress
Smaller; worth fixing at the same time
Someone with no proxy uses a remote MCP server that redirects. They change a certificate setting while a request is waiting on that redirect, and the request fails. This also happens with the new setting off, because without a proxy the default connection pool is now the same pool the branch closes.
Redirect delayed 400 ms, certificate setting changed midway
200
fetch failed / UND_ERR_CLOSED
Closed at once. A request that still has to follow a redirect then finds its pool closed.
A response that was already streaming finished normally, so the window is narrow. Fix: close the old pool only after requests in progress have had time to finish.
Smaller points
None of these needs to hold the merge.
Seven smaller points
One direct route ignores certificate settings. With certificate errors ignored and a self-signed server, fetchBase returned 200 through the proxy and DEPTH_ZERO_SELF_SIGNED_CERT in direct mode. The options are passed as requestTls, but this kind of pool reads connect (fetch.ts:365). Nothing in production calls fetchBase in direct mode today, and main already has the same mistake for MCP without a proxy.
Some traffic still uses the proxy in direct mode. MCP requests, Snowplow telemetry and Git subprocesses do. That may be intended, but nothing says so.
The CLI would be split. Its API client (packages/cli/src/cli_api_service.ts:224) never passes the option, while the executor it shares does. No CLI code was found that sets the mode.
The setting is undocumented and unchecked. A typo such as "Direct" silently means inherit.
A new test has a type error. simple_api_client.test.ts:157 leaves out the required variables. Jest doesn’t notice, and the tsc -p tsconfig.json check cited in the commits covers no files ("files": []).
The old proxy pool is still never closed when options change (fetch.ts:299). main does this too.
Calling destroy() twice now fails with UND_ERR_DESTROYED. No production code was found that does so.
What was checked
Skipping the proxy
Through a real local proxy, HTTP, HTTPS and secure WebSocket each used it once by default and not at all in direct mode. All succeeded.
Tests
The six test files the branch touches pass (303 tests). A wider, partly overlapping run passes too (98 suites, 1,404 tests), as do the 14 CLI API service tests.
Lint and types
ESLint and Prettier are clean on the changed files. Types are clean in lib_fetch, lib_config, src/common, src/node and the CLI. lib_core has the test error above. lib_workflow_executor has errors; the ones seen, in the first 10 lines of output, are in test files the branch doesn’t touch.
Not checked
The full bun run compile, the integration tests, and the CLI network tests, which need real GitLab access. Direct mode in the Bun-compiled binary: the network tests ran on Node 22.24.0, and the repository pins 22.22.1. Whether the editor extensions send the setting, since they live in other repositories.
What the branch does
A developer sits behind a company proxy that their editor passes to the language server. Today Duo’s requests go through it like all others. With duo.proxy.mode set to direct, these connect straight to the server:
GitLab REST and GraphQL calls
the GitLab live-update WebSocket (Action Cable)
code suggestions sent over a direct connection
the agentic flow executor’s socket
From the code, a change of mode affects new connections only. Sockets already open stay on their old route.

### In the chat, 363 s

I recommend holding the merge for one fix. The new direct-proxy setting works, but after sign-out, changing any setting brings the old GitLab token back. An agentic flow can then connect with it, even for people who never turn the setting on.

The page has the evidence, a second, narrower fault and the smaller points: http://127.0.0.1:37015/…/?t=…

**Your decision:** the page asks whether I should fix both faults first (my recommendation), send the branch back to the author, or merge it as it is. If you choose the fix, I'll make it with tests, leave it uncommitted, and ask you again about merging.

**Before you rely on this:**
- **Sign-out fault:** it was reproduced against a local server with a stand-in for the short-lived workflow token. From reading the code, it's most likely to affect someone who used agentic chat shortly before signing out.
- **Tests:** the tests for the changed files pass. The full compile, the integration tests and the CLI network tests were not run.

Nothing in the repository has changed.
