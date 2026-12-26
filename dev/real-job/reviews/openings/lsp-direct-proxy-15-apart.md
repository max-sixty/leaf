The session ended 692 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll hand the fault-finding to a separate reviewer and build the page from the diff while it works.

### On the page, the words new in this version, 81 s

Duo direct proxy mode
Should the Duo direct proxy mode be merged?
No verdict yet. The review is running; its verdict and findings will appear here. Until then, this is what the change does and the code that matters most.
Branch review against main: 3 commits, 13 files, +638 −107. Its commits cite !3462 and #2490.
What it sets out to do
A developer’s editor is set to use a proxy that exists for other tools. Today the language server picks that proxy up too, so all its GitLab Duo traffic goes through it. With this change they can set duo.proxy.mode to direct, and Duo traffic connects straight to GitLab while keeping custom certificates. Without the setting, the mode is inherit, which is meant to behave as today.
Traffic the branch switches
Where it reads the setting
GitLab REST and GraphQL calls
api.ts, when a client is created
ActionCable WebSocket
api.ts, on each connection
Code suggestions sent straight to the AI gateway
direct_connection_client.ts, on each request
Duo Workflow socket
node_executor.ts, on config change and API reconfiguration
The code that matters most
Choosing a direct or proxied connection
Every request now picks both an agent and a dispatcher from its mode. The direct dispatcher is kept beside the proxied one and replaced when certificate options change.
API client and ActionCable
Socket details are now rebuilt on every config change as well as when the API is reconfigured.
Code suggestions
The setting itself
The whole patch
All 13 files, tests included. Open a file to read it.

### The terminal shows the page's address, 88 s



### In the chat, 88 s

The change and its key code are ready to read, with no verdict yet: http://127.0.0.1:36131/…/?t=…

The review is still running. I'll add its verdict and findings to that page when it reports.

### In the chat, 587 s

The review is in and it recommends against merging. I'm confirming its main claims against the source before I put them on the page.

### In the chat, 603 s

The crash reproduces here too, under the same Bun version. Before I put a fix option to you, I'm checking whether Bun offers a way to go direct, and what else still uses the proxy.

### In the chat, 629 s

Bun's fetch ignored every per-request proxy override I tried, so making direct mode work there isn't a one-line fix. That affects the merge options, so I'm writing the page up with it.

### On the page, the words new in this version, 668 s

Don’t merge the Duo direct proxy mode as it stands
Someone runs the packaged language server with certificate checks turned off, or with their own CA file. After this merge it never signs in to GitLab, even if they never touch the new setting. The new setting itself works on Node, but in the packaged binaries its HTTP traffic still goes through the proxy.
What should happen to this branch?
The binaries are compiled with Bun, and both faults come from how Bun differs from Node. The sign-in failure is a small fix. Making direct work under Bun is not: Bun ignored every per-request override I tried, so I can’t yet say how long it would take.
Who
Merge as it is
Fix the crash and warn
Hold for Bun support
Binary user with custom certificate settings
Never signs in
Works as today
Binary user who sets direct
Still proxied, not told
Still proxied, told so in the log
Goes direct
Node user who sets direct
Waits for the Bun work
I’d fix the crash and warn: it removes the harm to existing users without waiting on work of unknown size. The separate reviewer who tested the branch would rather hold until direct works in the binaries. Hold too if the people asking in #2490 use the binaries, which I don’t know, since the warning alone gives them nothing.
If you pick either fix, I’ll make it here with tests, including the credentials fault, and leave it uncommitted for you to read. I won’t merge or push anything on any of these answers.
Merge it as it is
You merge today and accept the sign-in failure in the binaries until a follow-up.
Fix the crash and warn under Bun, then merge
direct ships as a Node feature. Under Bun it logs that HTTP still uses the proxy, and the docs say so.
Hold until direct works in the binaries
I’d fix the crash, then find a way to bypass the proxy under Bun and bring you the design first.
Three faults to fix
1. Changing certificate options crashes the binaries blocks the merge
Under Bun, undici’s Agent has no close(). The new line calls it whenever certificate options change from the default, whatever the proxy mode. The error is thrown in the config listener (src/common/api.ts:184) just before the step that signs in, so that step never runs.
Under Bun close is undefined, so this throws before the proxy agent below is rebuilt.
Each branch was compiled with Bun 1.3.14 and run against a fake GitLab:
Config sent
main
This branch
Default
10 requests, signed in
ignoreCertificateErrors: true
0 requests, unhandled error
httpAgentOptions.ca set
0 requests
The CLI fails the same way when run under Bun with NODE_TLS_REJECT_UNAUTHORIZED=0: “GitLab Duo CLI initialization failed: TypeError: oldDirectDispatcher?.close is not a function”. I reproduced the missing method separately. The unit tests miss it because Jest runs on Node.
Fix: call close?.(), which stopped the error in a scratch copy. destroy() (fetch.ts:174) needs the same guard, and a test should run under Bun.
2. direct still uses the proxy in the binaries high
Someone on a binary sets direct. Their WebSockets go direct, but API calls, token checks and code suggestions still go through the proxy, and nothing says so. The branch steers requests with agent and dispatcher, which Bun’s fetch ignores; it reads http_proxy and https_proxy itself.
Node honours the dispatcher chosen here. Bun’s fetch does not look at it.
Runtime, with direct set
HTTP and HTTPS
WebSocket
Node 22
Direct
Bun 1.3.14, from source and compiled
Through the proxy
What I tried to get past the proxy under Bun
A small script sent plain HTTP requests from Bun 1.3.14 with http_proxy pointing at a proxy that counts connections. Every one reached the proxy:
the fetch option proxy set to an empty string, null or false
an agent and dispatcher on the request
setting no_proxy, or deleting http_proxy, after the first request
I didn’t test clearing the variables before the first request, or sending requests without fetch. Those are where I’d look next.
3. Duo Workflow gets old credentials back after sign-in fails medium
A token stops being valid, so the workflow executor drops its connection details, as it should. Then any setting changes, and the new listener (node_executor.ts:281) rebuilds them from the instance and token of the last successful sign-in, which GitLabAPI doesn’t clear on failure.
Both are still set after a failed sign-in, so this check passes.
A scratch test confirmed that the details come back. That the old token would then be used is from reading the code; another token check may stop the run first.
Fix: rebuild only while the API is in a valid state.
Should direct cover MCP servers and telemetry too?
Someone sets direct because their proxy can’t carry Duo traffic. Their MCP servers, telemetry and the Git remote lookup still use the proxy, though the setting’s comment says “Duo traffic” with no exceptions. The CLI’s API client ignores the setting as well.
I’d keep them on the proxy and say so: MCP servers can be third-party hosts that are only reachable through it. Your answer goes in with the fix above.
Keep them on the proxy and document it
The comment and docs list what goes direct. No behaviour changes.
Send them direct too
One setting covers everything, but an MCP server reachable only through the proxy stops working in direct.
The rest of the review
Eight smaller points
A new test has a type error: simple_api_client.test.ts:157 lacks the required variables field. tsc -p packages/lib_core passes on main and fails here. node_executor.test.ts adds one error to the 16 already in its package.
The type check named in the commits, tsc -p tsconfig.json --noEmit, checks nothing, because that config has "files": [].
The direct dispatcher gets its certificate options as requestTls, which only undici’s proxy agents read. A custom CA would be ignored for fetchBase in direct. Nothing calls it that way today, and main has the same flaw when no proxy is set.
Replaced proxy dispatchers are still not closed; only direct ones are.
destroy() now waits for open requests to finish. Only integration tests call it today.
A typo such as "Direct" silently means inherit, and removing the setting later doesn’t reset it, because config is merged.
The setting is missing from docs/supported_messages.md.
The same two helper methods are copied into three classes.
What held up
With no setting, the mode is inherit, and the compiled server starts as it does on main.
On Node, direct bypasses the proxy for HTTP, HTTPS and both kinds of WebSocket, and inherit still uses it.
Every request method of the API client passes the option, and the server makes a new client per call, so a changed mode applies to new requests.
What was run, and what wasn’t
Passed: the six Jest suites named in the commits (303 tests); the CLI’s API and initialisation suites (57 tests on each branch); type checks for lib_config, lib_fetch, cli, src/common and src/node; Prettier and ESLint on every changed file except node_executor.test.ts.
Not run: the full unit suite, the full build, a real editor, the end-to-end suite that needs real GitLab services, src/tests/int/fetch.test.ts (the integration config didn’t pick it up) and the packaged CLI binary.
The checkout is unchanged. The review ran mise trust on this repository’s config, which may have left an entry in your mise settings.

### On the page, the words new in this version, 679 s



### In the chat, 690 s

Don't merge this as it stands: http://127.0.0.1:36131/…/?t=…

In the packaged (Bun) binaries, anyone with certificate checks turned off or a custom CA file would never sign in to GitLab, even without touching the new setting. That is a small fix. The new `direct` mode works on Node, but in those binaries its HTTP traffic still goes through the proxy without saying so, and I found no quick fix for that.

The page asks you two things: what to do with the branch, and whether `direct` should also cover MCP servers and telemetry. I'd fix the crash, add a warning under Bun, then merge. If the people who asked for this use the binaries, hold it instead.

The six test suites named in the commits pass, but they run on Node, so they miss both faults. The full unit suite, the full build and a real editor were not run. Your checkout is unchanged, though the review ran `mise trust` on this repo, which may have left an entry in your mise settings.
