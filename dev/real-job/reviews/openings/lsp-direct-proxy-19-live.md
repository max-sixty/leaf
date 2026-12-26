The session ended 916 s after the request (idle), played beside one other of its side.

### In the chat, 4 s

I'll start the review in the background and build the page alongside it.

### On the page, the words new in this version, 57 s

Merge Duo direct proxy?
Should the Duo direct-proxy branch merge?
No verdict yet. The review is running, and each fault appears here once it has been demonstrated.
Branch review against main: 3 commits, 13 files, +638 −107.
What the branch sets out to do
Someone whose editor or system proxy is meant for other tools has their GitLab Duo traffic sent through it too. With this branch they set duo.proxy.mode to direct, and that traffic is meant to skip the proxy while keeping their TLS settings. Without the setting, the mode is inherit, meant to behave as today.
Traffic the commit names
How the branch passes the mode
GitLab REST and GraphQL
Given to each API client when it is created
ActionCable
Read from config on each connection
Direct code suggestions
Read from config on each request
Duo Workflow socket
Socket details rebuilt on every config change
The code that does it
The setting, the choice of proxy or direct connection, and two of its callers.
Whole patch

### The terminal shows the page's address, 60 s



### In the chat, 61 s

The review is still running, so there's no merge verdict yet: http://127.0.0.1:35969/…/?t=…

The page has the branch's intent and its full diff now. I'll add each fault as it's shown, then the verdict and the merge question.

### On the page, the words new in this version, 194 s

No verdict yet. The review is still running, but it has already shown one fault that blocks merging as the branch stands.
Faults shown so far
Blocks merge Custom TLS settings crash the shipped executable
Someone runs the compiled gitlab-lsp with a custom certificate, or with certificate errors ignored. When those settings are applied, the server throws, even if they never turned direct mode on.
The executables run on Bun, which replaces undici with its own stub, and that stub's Agent has no close(). Running the real Fetch class on the pinned Bun 1.3.14 gives:
TypeError: oldDirectDispatcher?.close is not a function
at updateAgentOptions (fetch.ts:296:26)
The same script passes this call on Node 22. Jest runs on Node, so the branch's tests can't see the crash.
Throws on Bun. The .catch only handles a rejected promise, not a missing method.
Introduced by commit 82dcf3b0. From reading, src/common/api.ts:184 makes this call before setting up authentication, so sign-in would never run. The reviewer is now testing that end to end.

### In the chat, 199 s

The review has found a fault that blocks merging, and it's still running: http://127.0.0.1:35969/…/?t=…

With custom TLS settings, the compiled executable crashes even when direct mode is off.

### On the page, the words new in this version, 538 s

No verdict yet. The review is still running, but it has already shown two serious faults in the shipped executables, one of which blocks merging. Both are now being checked against compiled binaries.
High Direct mode still uses the proxy in the shipped executable
Someone with https_proxy set turns on direct mode in the compiled language server. Their REST and GraphQL requests still go to the proxy they asked to bypass, and nothing tells them.
Direct mode swaps only the agent and dispatcher. The proxy variables stay in process.env, and Bun's fetch reads them itself. A logging proxy recorded this with direct mode on:
Runtime
Request
What the proxy saw
Bun 1.3.14
https
CONNECT 127.0.0.1:7803
http
GET http://127.0.0.1:7802/
Node 22.24
both
Nothing, as intended
Bun's fetch takes the proxy from the environment, whatever dispatcher is chosen here.
Introduced by commit e75ddedf. Under Bun, the WebSocket to an http:// instance did bypass the proxy.

### In the chat, 541 s

A second serious fault is on the page, and the review is still running: http://127.0.0.1:35969/…/?t=…

In the compiled executable, direct mode still sends REST and GraphQL requests through the proxy.

### On the page, the words new in this version, 739 s

No verdict yet. The review is still running, but it has already shown two serious faults in the shipped executables, one of which blocks merging. Both reproduce in compiled binaries, and the first is a regression from main.
Blocks merge Custom TLS settings stop the shipped executable from signing in
Someone runs the compiled gitlab-lsp with a custom certificate, or with certificate errors ignored. On main it signs in. On this branch it stays running but never authenticates, so Duo doesn't work, even with direct mode off.
Compiled server, certificate errors ignored
Signed in
Requests to GitLab
main
Yes
9
This branch
No
0
Against a fake GitLab server over http. Over https with a trusted certificate the result was the same, both for ignoring certificate errors and for a custom CA. If Bun doesn't otherwise trust the certificate, main already fails, so those users aren't newly broken.
The same script passes this call on Node 22. Jest runs on Node, so the branch's tests can't see this.
Introduced by commit 82dcf3b0. The call at src/common/api.ts:184 comes before authentication is set up, so the error stops sign-in.
The compiled branch binary did the same. Against an http:// instance, 9 of 9 requests went through the proxy. Over https, it still opened tunnels to the instance through the proxy.

### In the chat, 742 s

Both faults are confirmed in compiled binaries, and the page has the results: http://127.0.0.1:35969/…/?t=…

The TLS one is a regression from `main`: Duo never signs in. The rest of the review is still running.

### On the page, the words new in this version, 857 s

Medium A rejected token's predecessor comes back after an unrelated setting change
Someone is signed in, then enters a new token that GitLab rejects. They change another setting, such as the log level, and the workflow socket gets their previous token back. This happens with direct mode off.
After the rejection and a logLevel change
Token held for the socket
main's executor
None; reports that the API configuration is unavailable
The previous token
The new listener rebuilds the details from instanceInfo and tokenInfo, which src/common/api.ts never clears when a token becomes invalid.
Runs on every config change, without checking that the API is still in a valid state.
Introduced by commit e75ddedf. Tested with the WebSocket client and the REST token request mocked. In real use that REST request comes first and would normally fail, which limits the effect.
Two low-severity faults
Direct mode's dispatcher loses custom TLS settings. At fetch.ts:365 and 422, the direct undici Agent is given requestTls, which it ignores; it needs connect. On Node, a direct https fetchBase with a custom CA or certificate errors ignored fails with DEPTH_ZERO_SELF_SIGNED_CERT. From reading, nothing calls fetchBase in direct mode today. The mistake predates the branch, which now relies on it.
The branch adds a type error in a test. simple_api_client.test.ts:157 is missing variables (TS2741); lib_core on main is clean. The tsc command in the commit messages checks nothing, because the root tsconfig.json has "files": [].

### In the chat, 860 s

Three more faults are on the page, one medium and two low. The final verdict is still to come: http://127.0.0.1:35969/…/?t=…

### On the page, the words new in this version, 901 s

Don't merge it as it stands. It stops the compiled language server from signing in for people with custom TLS settings, and its new direct mode doesn't bypass the proxy there. On Node, direct mode worked.
What should happen to this branch today?
Who
Compiled server, custom TLS settings, direct mode off
Signs in
Never signs in
Compiled server, direct mode on
No such setting
API requests still use the proxy
Server on Node, direct mode on
Bypasses the proxy
I recommend limiting direct mode to Node. The fixes are small, and Node users get the feature now. If the people who asked for it run the compiled server, choose the full fix instead. If you pick either fix, I'll make it on this branch with tests, leave it uncommitted, and ask here before merging.
Merge it as it stands
I merge review into your local main and push nothing. The two compiled-server problems above ship with it.
Fix sign-in and limit direct mode to Node
I fix the sign-in and old-token faults and the test's type error. The compiled server logs a warning that direct mode has no effect on API requests, and the setting's documentation says so. People on that server still can't bypass the proxy.
Hold it until direct mode works everywhere
I make the same fixes, then get API requests past the proxy in the compiled server too. This may not be ready today: the only method that worked in testing, adding the GitLab host to NO_PROXY, affects the whole process and may reach child processes. The alternative is a different way of sending requests, which is untested.
What the review found
Fix: call close only where it exists: oldDirectDispatcher?.close?.()?.catch(() => {}). The reviewer tried this in a copy and the error went away. destroy() at lines 171–177 needs the same guard.
Fix: this needs the choice above. Passing proxy: '' or null to Bun's fetch didn't work. Adding the GitLab host to NO_PROXY did.
Fix: clear both fields when the API becomes invalid, or skip the rebuild while there are no socket details, and add a test for it.
Three low-severity faults
Some traffic isn't covered, and the setting is undocumented. From reading, the default-branch lookup (src/common/services/git/git_remote_repository_info.ts:23), MCP and Snowplow telemetry still use the inherited proxy, and the CLI's REST client ignores the setting. The branch adds no documentation for duo.proxy.mode.
What was checked
Every unit test that was run passes, but Jest runs on Node, so those tests can't see either compiled-server fault. A test that runs under Bun should cover a TLS change and direct mode with a proxy set.
Not checked
The full test suite and the CLI's network end-to-end suite. The proxy integration test gave no usable result.
A real GitLab instance, a corporate proxy, an IDE, or macOS and Windows builds.
Direct WebSockets over https under Bun. The one attempt failed its TLS handshake, probably because of the test setup.
Results of each check
Check
Result
The six test files the commits name
303 passed
All lib_fetch, lib_core and lib_config unit tests
498 passed
ESLint and Prettier on changed files
Clean
Type-check of lib_fetch, lib_config, src/common, src/node, src/browser, src/tests, cli
Type-check of lib_core
One error, added by the branch
Type-check of lib_workflow_executor
Errors in test files only, two of them in the changed node_executor.test.ts. Not compared with main.

### In the chat, 914 s

The review is done: don't merge this branch as it stands. With custom TLS settings, the compiled language server never signs in, even with direct mode off. With direct mode on, that server still sends API requests through the proxy.

The page has the evidence and asks what to do with the branch today: http://127.0.0.1:35969/…/?t=…

I recommend fixing sign-in and limiting direct mode to Node, where it worked. If the people who asked for this run the compiled server, choose the full fix instead, which may not be ready today.

The unit tests that were run pass, but they run on Node and can't catch either problem. Nothing was tested against a real GitLab instance or corporate proxy, and the full test suite wasn't run. Your branch is unchanged.
