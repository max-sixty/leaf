The session ended 472 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll start the review in the background and put the change on a page in the meantime.

### On the page, the words new in this version, 84 s

Direct proxy mode review
Should direct proxy mode merge today?
No verdict yet. The review is running. Each fault appears below once it has been shown to be real. Until then, this page shows what the branch changes.
Faults
None reported so far, and the review isn't finished.
What the branch sets out to do
Your editor or system has a proxy set that is meant for other tools. On main, the language server sends its GitLab Duo traffic through that proxy too, and you can't opt out. The branch adds a setting, duo.proxy.mode. At direct, Duo traffic skips the proxy and keeps its certificate options. At inherit, the default, nothing is meant to change.
Traffic the commits say they cover
On main
Branch, direct
GitLab REST and GraphQL requests
Proxy
Direct
Live updates (ActionCable WebSocket)
Code suggestions sent straight to the AI gateway
Duo Workflow WebSocket
This is the stated intent, for a machine with a proxy set. It has not been checked here.
The parts that matter
Choosing the connection
Each request can now ask for direct. The Node client keeps a second connection pool for that, and replaces and closes it when certificate options change.
Applying the setting to GitLab requests
The API client reads the setting when it builds a client or opens the live-update socket.
Applying it to Duo Workflow
The executor now rebuilds its socket details on every configuration change, as well as when the API is reconfigured.
The setting itself
The whole patch
Three commits, 13 files, 638 lines added and 107 removed: e75ddedf adds the mode, 82dcf3b0 closes replaced connection pools and 455962df updates tests.

### The terminal shows the page's address, 89 s



### In the chat, 92 s

The change is up to read, with no verdict yet; faults will appear there as the review finds them: http://127.0.0.1:33783/…/?t=…

### In the chat, 96 s

The review is still running in the background. The page now shows what the branch sets out to do and its diff, with the parts that matter first: http://127.0.0.1:33783/…/?t=…

There is no verdict yet, so please don't decide from the page as it stands. I'll add each fault as it is confirmed, then the merge recommendation.

### On the page, the words new in this version, 199 s

No verdict yet. The review is still running. It has found one fault so far that it says should block the merge. Any others will appear below as they are shown to be real.
Under Bun, a certificate setting stops the GitLab connection from being set up blocks merge
Someone runs the language server on Bun and sets a custom certificate or ignoreCertificateErrors. On main the setting is applied. On this branch, applying it throws an error before the token is checked, so the GitLab API is not configured for that change. This happens whether or not they use the new proxy setting.
Bun supplies its own version of undici, whose Agent has no close(). The call throws before .catch can apply.
Running the branch's source on Bun 1.3.14, the version the repository pins, gives:
TypeError: oldDirectDispatcher?.close is not a function
... at updateAgentOptions (fetch.ts:296:26)
The same probe on main does not throw. Run through the API client and configuration service, the branch gives an unhandled rejection and no token check follows.
Who it reaches: the standalone binaries are built with Bun, and the Duo CLI calls the same method. The review ran the source, not a compiled binary; it is testing that next. Node is not affected, which is why the Jest tests, which run on Node, pass over it.
Suggested fix: allow for a missing close() here and in destroy(), and add a test that runs under Bun.

### On the page, the words new in this version, 216 s

No verdict yet. The review is still running. It has found two serious faults so far, both when the server runs on Bun, and says the first should block the merge. Any others will appear below as they are shown to be real.
Under Bun, direct still sends HTTP requests through the proxy the feature doesn't work there
Someone with a proxy configured sets duo.proxy.mode to direct. On Node their requests skip the proxy. On Bun, REST, GraphQL, the token check and code suggestions keep using it, with no warning. People on the default mode are unaffected.
Request in direct mode
Node 22
Bun 1.3.14
HTTP
Reached the server; proxy saw nothing
Proxy received GET
HTTPS
Proxy received CONNECT
Run with the branch's real Fetch class against a local server and a logging proxy. WebSockets under Bun were not run.
Direct mode only picks a different agent or dispatcher. Bun's fetch ignores both and reads the proxy from the environment.
Suggested fix: under Bun, pass a per-request override that turns the environment proxy off, once checked against 1.3.14. If only Node is meant to be supported, log a warning and document the limit. Either way, add a test with a real proxy on both runtimes, since the current ones only check which agent object is passed.
This is the stated intent, for a machine with a proxy set. HTTP requests do not go direct on Bun.

### On the page, the words new in this version, 226 s



### In the chat, 230 s

The review has shown two serious faults so far, both when the language server runs on Bun, as the standalone binaries do. They are on the page with their evidence: http://127.0.0.1:33783/…/?t=…

- **Certificate settings:** on this branch, a custom certificate setting stops the GitLab connection from being set up, even for people who never use the new mode. The reviewer calls this a merge blocker.
- **Direct mode:** HTTP requests still go through the proxy.

The review is still going, including a check of the first fault in a compiled binary. I'd hold the merge until it finishes; the final verdict will go on the page.

### On the page, the words new in this version, 286 s

Not until the first fault below is fixed. That is the reviewer's position so far, and the review is still running. Both faults found occur in the compiled Bun binary. Any others will appear below as they are shown to be real.
A language server binary compiled from each side, run against a mock GitLab with no proxy and the default mode, shows the same:
Setting
main
This branch
ignoreCertificateErrors on
9 requests, token checked, connected
0 requests, token never checked, TypeError
No certificate settings
9 requests, connected
Who it reaches: people on the standalone binaries, which are built with Bun, who change a certificate setting. The Duo CLI calls the same method. Node is not affected, which is why the Jest tests, which run on Node, miss it.
Run with the branch's real Fetch class against a local server and a logging proxy. In the compiled binary, with https_proxy set, two connections to GitLab also went through the proxy. WebSockets under Bun were not run.

### In the chat, 290 s

Both faults are now confirmed in a language server binary compiled from this branch, and the reviewer's position is: **don't merge until the certificate-setting crash is fixed**. With `ignoreCertificateErrors` on, `main` connects, but this branch makes no requests at all.

With no certificate settings and the default proxy mode, the compiled binary connects as it does on `main`.

The review is still running, so more may turn up. The results are on the page: http://127.0.0.1:33783/…/?t=…

### On the page, the words new in this version, 420 s

Not until the first fault below is fixed. That is the reviewer's position so far, and the review is still running. Three faults are shown so far: two on Bun, and one with signed-out accounts on any runtime. Any others will appear below as they are shown to be real.
Who it reaches: people on the standalone binaries, which are built with Bun, who change a certificate setting. The Duo CLI is exposed too: NODE_TLS_REJECT_UNAUTHORIZED=0 makes it turn on ignoreCertificateErrors, and under Bun that setting change throws on this branch and not on main. The whole CLI was not run. Node is not affected, which is why the Jest tests, which run on Node, miss it.
Suggested fix: allow for a missing close() here and in destroy(), and add a test that runs under Bun. Writing the call as close?.()?.catch(…) removed the throw in a copy of the package.
After sign-out, any settings change brings the old account's token back for Duo Workflow medium
Someone signs out, or their new token is rejected, and then changes any setting, such as the log level. If they continue an agentic chat, its WebSocket can connect with the previous account's token. This doesn't depend on proxy mode or on Bun.
What the WebSocket sent
Signed out
No credentials
Signed out, then log level changed
Bearer TOKEN_A
Run with the real API client, configuration service, executor and WebSocket client against a local server. The workflow token service was a stub that returned a token. The fault needs a cached workflow token that is still valid; that the real cache reaches that state comes from reading the code, not a run.
The API client never clears these two fields when a token becomes invalid, so this check still passes after sign-out.
Suggested fix: on a settings change, refresh only the transport options, and only if socket details already exist. Add a test that invalidates the token, changes a setting and expects INVALID_API_CONFIGURATION.

### In the chat, 426 s

The review found a third fault, also introduced by this branch, and this one isn't limited to Bun. After someone signs out, changing any setting can bring the previous account's token back for Duo Workflow connections.

It's rated medium. It was reproduced with a stand-in for the workflow token cache; that the real cache gets into that state comes from reading the code.

The recommendation is unchanged: don't merge until the certificate-setting crash is fixed. The review is still running, and all three faults are on the page: http://127.0.0.1:33783/…/?t=…

### On the page, the words new in this version, 456 s

Not as it stands; merge once two faults are fixed. The branch lets GitLab Duo skip a proxy meant for other tools, and on Node that works. But on the Bun-built standalone binaries it breaks the GitLab connection for anyone with a certificate setting, and on any runtime it can bring back a signed-out account's token. Both fixes are small.
What should happen to direct mode on Bun before this merges?
Someone on a standalone binary sets direct, and their API requests still go through the proxy, with no warning. If the setting has to work in those binaries in this release, that blocks the merge too. I recommend the warning if you want to merge today, because the way to bypass the proxy on Bun still has to be tried.
If you pick either of the first two, I'll make the changes on this branch with tests, leave them uncommitted, and ask you here before anything is merged.
Fix the two faults and warn on Bun
Direct mode ships for Node only. On Bun the setting still has no effect, but the log says so and the limit is documented.
Fix all three, so direct works on Bun
API requests from the standalone binaries skip the proxy too. This takes longer and could miss today, since the Bun override is untested.
Leave the branch for its author
I change nothing. The branch stays unmerged with these findings.
Three faults
Under Bun, a certificate setting stops the GitLab connection from being set up fix before merge
After sign-out, any settings change brings the old account's token back for Duo Workflow fix before merge
Someone signs out, or their new token is rejected, and then changes any setting, such as the log level. If they continue an agentic chat, its WebSocket can connect with the previous account's token. This doesn't depend on proxy mode or on Bun. The review rates it medium.
Under Bun, direct still sends HTTP requests through the proxy your decision
Run with the branch's real Fetch class against a local server and a logging proxy. In the compiled binary, with https_proxy set, two connections to GitLab also went through the proxy. WebSockets on Bun did not contact the proxy in direct mode, but the test connection timed out in both modes, so a working one is unproven.
Smaller points and what was checked
Six smaller points, none blocking
Certificate options are dropped in one unused path. On Node, fetchBase in direct mode ignores a custom certificate authority and ignoreCertificateErrors, and failed with DEPTH_ZERO_SELF_SIGNED_CERT when run. Nothing calls it in direct mode yet, and main has the same flaw when no proxy is set. The new comment promising preserved TLS options is wrong for this path.
The CLI is half covered. Its workflow socket follows direct mode, but cli_api_service.ts never passes it for REST requests. The review found no CLI option that sets it. From reading.
Other traffic still uses the proxy. This covers Snowplow telemetry, MCP servers and the git remote lookup. It is reasonable but undocumented. From reading.
The setting has no documentation or validation. A mistyped mode silently means inherit. From reading.
Two helpers are repeated. The same option helpers appear in three classes. From reading.
The tests miss both Bun faults. They run on Node and check which agent object is passed, not where traffic goes.
What passed
The six test suites named in the commits: 303 tests.
Type-checks of the root project and the CLI, and ESLint and Prettier on the changed files.
On Node, direct HTTP, HTTPS and WebSocket traffic all skipped the proxy.
On Node, switching to direct after a broken proxy had failed the first sign-in worked without a restart.
Not checked
The full unit suite, the integration tests, and the CLI and network end-to-end suites.
A real corporate proxy, a real GitLab server, Windows and macOS.
The exact release build. The test binaries used the build script's main flags plus --conditions=_ts-source, and skipped its ripgrep step.
For a machine with a proxy set. On Node, the review saw HTTP, HTTPS and WebSocket traffic go direct. HTTP requests do not go direct on Bun.
The parts that matter, by area

### In the chat, 470 s

The review is finished: **don't merge this branch as it stands.** It's fine to merge once two small faults are fixed: the crash with certificate settings on Bun, and the signed-out account's token coming back.

The page asks you one thing: whether direct mode must also work in the Bun-built standalone binaries before this merges. If a warning and a documented Node-only limit are enough for now, I recommend that, since it's the quicker route to merging today. If you pick one of the fix options, I'll make the changes with tests, leave them uncommitted, and ask you before anything is merged.

The six test suites named in the commits pass, but they run on Node and miss both Bun faults. The full unit suite, the integration and end-to-end tests, a real corporate proxy, and Windows and macOS were not checked.

http://127.0.0.1:33783/…/?t=…
