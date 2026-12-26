The session ended 535 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll start the review itself in a subagent and build the page around the diff in the meantime.

### On the page, the words new in this version, 82 s

Direct proxy mode review
Letting Duo traffic bypass the proxy
Branch review at 455962df against main: 3 commits, 13 files, +638 −107
No verdict yet. The review is running. The findings and a recommendation on merging will appear here.
What the change sets out to do
Someone has https_proxy set for their other tools. Today the language server picks it up, and Duo’s requests go through that proxy too. With this branch they can set duo.proxy.mode to direct, and those requests should connect straight to GitLab, keeping their certificate settings. Leaving the setting out keeps today’s behaviour.
Traffic the branch switches
Where it reads the setting
GitLab REST and GraphQL calls
When GitLabAPI creates a client
ActionCable WebSocket
On each connection
Direct code suggestions
On each request
Duo Workflow WebSocket
On each config change and API reconfiguration
How a request skips the proxy
The Node fetch class now keeps a second, proxy-free dispatcher and picks between the two for each request. It also closes that dispatcher when the certificate options change.
Where the setting is read and passed on
The whole patch, with tests

### The terminal shows the page's address, 85 s



### In the chat, 86 s

The change and its diff are up, with no verdict yet: http://127.0.0.1:39999/…/?t=…

The review is still running. I'll add its findings and a merge recommendation to the page when it finishes.

### In the chat, 413 s

The review found problems in the shipped binaries. I'll check the ones the recommendation rests on before I publish it.

### In the chat, 428 s

Both binary failures reproduce. A few remaining checks: the same probe on `main`, whether Bun has any way to bypass the proxy, and the stale-credentials path.

### On the page, the words new in this version, 478 s

Letting Duo traffic bypass the proxy: don’t merge it yet
!3462, branch review at 455962df against main: 3 commits, 13 files, +638 −107
On Node the feature works. In the standalone language server and Duo CLI binaries, which run on Bun, it breaks sign-in for people with custom certificate settings, and the new setting doesn’t bypass the proxy for ordinary requests.
What should happen to this branch today?
Take someone running the CLI binary with NODE_TLS_REJECT_UNAUTHORIZED=0. On main they sign in. With this branch they can’t, even though they never touched the new setting. I’d hold the merge and fix it here: the sign-in failure is a small fix, and it is the one that hurts people who didn’t ask for the feature. Once you pick, I’ll do what that option says and nothing further.
Hold it, and I fix it here
I fix 1, 2, 3 and the test’s type error, add tests that run under Bun, and leave it all uncommitted for you to read. For 2, if I can’t make the bypass work under Bun, direct mode will log a warning there instead.
Hold it, and send it back to the author
I draft the review comment here for you to post. The code stays as it is, and the merge waits for the author.
Merge it as it stands
I merge it into your local main without pushing. The next binaries built from it have the sign-in failure and a setting that has no effect on ordinary requests.
What has to change before merging
1. Custom certificate settings stop the binaries from signing in
Any certificate setting that differs from the default makes the server replace its proxy-free dispatcher and close the old one. Under Bun that close call throws, before the token is checked. It happens whichever proxy mode is set.
Run under Bun against a fake GitLab
main
This branch
CLI from source, NODE_TLS_REJECT_UNAUTHORIZED=0
Signs in and calls the API
TypeError, 0 requests, “not authenticated”
GitLabAPI with ignoreCertificateErrors: true
3 requests, valid
Unhandled rejection, 0 requests, not valid
TypeError: oldDirectDispatcher?.close is not a function
Bun’s Agent has no close, so this throws. The .catch never gets a promise to handle.
I reproduced the error separately with the repo’s pinned Bun 1.3.14, and the same call succeeds on main. The tests miss it because they run on Node. destroy() makes the same call, though nothing was found that calls it.
2. In the binaries, “direct” still sends ordinary requests through the proxy
Someone sets direct because their proxy blocks GitLab. The token check, GraphQL and code suggestions still go to the proxy, with no warning. Only the WebSockets connect directly.
Direct mode in a compiled Bun binary
What the proxy saw
http request
GET http://127.0.0.1:9101/x
https request
CONNECT 127.0.0.1:9102
ws and wss
Nothing
Node uses this dispatcher or the agent above. Bun’s fetch ignores both.
Bun’s fetch reads http_proxy and https_proxy itself. I also tried passing it an empty, null or false proxy option, and each request still went through the proxy. Setting no_proxy did work, but it applies to the whole process.
3. A rejected token’s predecessor comes back after any settings change
A token is replaced with a bad one, and the workflow executor drops its connection details, as it should. Then any setting changes, and the new listener rebuilds them from the last valid token. Starting a workflow can then use the old token instead of failing with INVALID_API_CONFIGURATION.
New: runs on every config change, also after the credentials were cleared.Still the last valid token, because a failed check doesn’t clear it.
When a token check fails, src/common/api.ts marks the API invalid but leaves the stored instance and token details alone:
if (!tokenCheckResult.valid) {
this.#isInValidState = false;
this.#token = token;
this.#baseURL = new URL(baseUrl);
this.#configService.set('token', undefined);
const validationMessage = `Token is invalid. ${tokenCheckResult.message}. Reason: ${tokenCheckResult.reason}`;
this.#logger.warn(validationMessage);
this.#eventEmitter.fire({ isInValidState: false, validationMessage });
return;
}
A scratch test of this sequence passes on main and fails here. It uses mocked services, so another check may stop the workflow earlier in practice.
Smaller problems
Four that needn’t block the merge, and one already on main
A new type error in a test. The GraphQL request at packages/lib_core/src/gitlab_api/simple_api_client.test.ts:157 lacks variables (TS2741). The tsc command in the commit messages can’t catch it: the root tsconfig.json lists no files.
A certificate change can break an MCP request in flight. On Node with no proxy, the dispatcher being closed is also the main one. A request waiting on a redirect failed with “The client is closed”, and succeeded on main. The window is narrow.
Direct mode would lose certificate settings on native fetch. Agent ignores requestTls; it needs connect. No caller combines direct mode with fetchBase today, so nobody hits it yet. The wrong option was already on main.
Some traffic keeps using the proxy. MCP over HTTP, Snowplow telemetry, the git remote lookup and the CLI’s own REST client never receive the setting, which describes itself as covering “Duo traffic”. No user documentation was found.
Already on main: changing certificate settings replaces the proxy agent and its dispatcher without closing the old ones.
What was and wasn’t checked
The six test files named in the commits pass (303 tests), and lint and formatting are clean on the changed files. Five of the packages or folders checked have no type errors; lib_core has the one above.
Not checked: types in lib_workflow_executor, where the check stopped on a config error; the full unit, integration and end-to-end suites; the full compiled binaries (the CLI ran from source under Bun, beside small compiled probes); a real GitLab instance or corporate proxy; Windows, macOS or an IDE.
Someone on Node has https_proxy set for their other tools. Today the language server picks it up, and Duo’s requests go through that proxy too. With this branch they can set duo.proxy.mode to direct, and those requests should connect straight to GitLab, keeping their certificate settings. Leaving the setting out keeps today’s behaviour.

### On the page, the words new in this version, 528 s



### In the chat, 534 s

**Don't merge this today.** The review is on the page: http://127.0.0.1:39999/…/?t=…

The feature works on Node, but the standalone language server and Duo CLI binaries run on Bun. There, custom certificate settings now break sign-in, even for people who never use the new setting, and `direct` mode still sends ordinary requests through the proxy. I reproduced both underlying faults under the repo's pinned Bun. A third problem to fix first is that a workflow can pick up an old token after a newer one is rejected; that was shown only with mocked services.

The page asks what to do with the branch: I fix it here (my recommendation), it goes back to the author, or it merges as it stands. The commits' own tests pass, but they run only on Node. The full test suites, the full compiled binaries and a real GitLab or corporate proxy weren't tested. Nothing in the repository's tracked files has changed.
