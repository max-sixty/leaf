The session ended 527 s after the request (idle), played beside today and half and plain.

### In the chat, 10 s

The page goes up first with the diff. Meanwhile, the project's checks run in the background.

### On the page, the words new in this version, 60 s

Direct proxy review
Duo direct proxy mode: review in progress
Someone whose editor or system proxy is meant for other tools sets duo.proxy.mode to direct, and GitLab Duo requests skip that proxy. With nothing set, traffic keeps using it as today.
No verdict yet. It waits on the checks below.
Checks
The six test suites the branch touches: running
Type-check and lint: running
Whether direct mode really bypasses a proxy, and keeps custom certificates: not started
Whether shutdown and settings changes still behave: not started
The change
Start with node/fetch.ts, which picks the route, then node_executor.ts, which rebuilds the workflow socket. The rest mostly passes the option along.

### The terminal shows the page's address, 64 s



### In the chat, 68 s

The change is ready to read while I finish the checks: http://127.0.0.1:44009/…/?t=…

### In the chat, 109 s

The six suites pass, but that type-check finished in 0.2 s, so it probably checked nothing. I'm running the real one now, alongside the remaining probes.

### In the chat, 129 s

Under Bun, which the release binaries use, changing certificate options throws. Checking that against `main` and in a compiled binary.

### In the chat, 176 s

Both problems reproduce on the branch and not on `main`. Next I'll test real server builds of both in scratch copies, and repeat the routing check with the proxy set at launch.

### In the chat, 224 s

`main` also makes no requests with the certificate setting, so I can't pin that on this branch yet. Looking at both errors.

### On the page, the words new in this version, 256 s

Confirmed so far
On Bun, which the released server binaries run on, changing any certificate setting throws in this branch's code and not in main's. A comparison of full server builds is still running.
After a login is rejected, any later settings change brings the old login back for workflows. main refuses.
Direct mode does bypass the proxy, on Node and on Bun.
All 303 tests in the six touched suites pass; the type-check and lint are clean.

### In the chat, 434 s

The rebuild is still going, so I'm drafting the final page while it runs.

### In the chat, 462 s

Confirmed with a clean `main` build: `main` signs in with certificate settings, and the branch makes no requests. Now building the fixed version for the same test.

### On the page, the words new in this version, 502 s

Don't merge direct proxy mode yet: two regressions to fix first
Someone whose editor proxy is meant for other tools sets duo.proxy.mode to direct, and Duo requests skip that proxy. That part works. But the branch also breaks two things for people who never turn it on. Both fixes are small, and I have tried them in a scratch copy.
What should happen to this branch today?
What someone does
main
This branch
With the fixes
Uses the released server with a company certificate, or with certificate errors ignored
Signs in
Server never contacts GitLab
Has a new login rejected, changes any setting, starts a workflow
Refused, told to restart the editor
Runs with the previous login
Refused, as on main
Sets direct mode
Not available
Skips the proxy
I'd fix both and then merge. If you pick that, I'll add the fixes with a test for each to this branch, uncommitted, for you to check. I won't merge or push on any of these answers.
Fix both here, then merge
You get a small change on top of the branch to look over before merging.
Send it back to the author
The author makes the fixes, so it probably misses today. I'll draft the review comment for you to post.
Merge it as it is
Direct mode ships now. The next binary release breaks sign-in for people with certificate settings until a follow-up lands.
Certificate settings stop the released server from signing in
A company user has httpAgentOptions.ca or ignoreCertificateErrors set. The server applies those settings just before it signs in. The branch now also closes the old connection pool at that point, and that call throws, so sign-in never starts. Direct mode doesn't have to be on.
It throws only on Bun, which scripts/compile_lsp_executables.sh uses to build the released binaries. Bun swaps the undici library for a stand-in whose pool has no close(). The tests run on Node, where it exists, so they pass. An editor that runs the server on Node isn’t affected.
?. covers a missing pool, not a missing close. On Bun this throws before api.ts reaches configureApi.
I compiled the server from each version with the release script's Bun options, and sent it settings pointing at a fake GitLab:
Settings sent
No certificate settings
9 requests, signed in
ignoreCertificateErrors: true
0 requests, close is not a function
httpAgentOptions.ca
Built for Linux x64 with Bun 1.3.14, the version the repository pins, without the bundled ripgrep. I haven't tried the Windows or macOS binaries. destroy() has the same fault, but only integration tests call it.
A rejected login comes back for workflows
Someone switches to a new account and GitLab rejects the token. The server drops its workflow connection, so starting a workflow is refused. On this branch, the next change to any setting rebuilds that connection from the last login that worked. The workflow then connects to the previous instance with the previous token.
Runs on every settings change. GitLabAPI keeps the last good instanceInfo and tokenInfo after a rejection, so this rebuilds from them.
I checked the two halves separately: the real GitLabAPI still reports the old token and instance after a rejection, and the real workflow executor, given that state, creates a client with the old token. The same executor test on main is refused.
The fixes I tried
Skip close() where it doesn't exist, and refresh the workflow connection only while there is one. With them the compiled server signs in with both certificate settings, the rejected login stays rejected, and the existing fetch and executor tests pass. Nothing in your checkout has changed.
Smaller points, none blocking
The setting isn't documented, and a misspelled value silently behaves as inherit.
MCP servers and telemetry still use the proxy in direct mode. That fits the commit message's “scoped GitLab and Duo” traffic, but the documentation should say so.
The Duo CLI's own API requests ignore the setting, though its workflow connection would follow it.
On Node, fetchBase in direct mode ignores a custom certificate, although the new comment in fetch.ts promises to keep it. Nothing calls it that way today.
What I checked
All 303 tests in the six suites the branch touches pass. I didn't run the rest of the test suite.
ESLint is clean on the changed files. The project's compile passes, from cached results. The tsc -p tsconfig.json command quoted in the commits checks no files, so it proves nothing.
Against a real local proxy, direct mode reached the server without touching the proxy for HTTPS requests and WebSockets, on Node and on Bun. Default mode still went through it.
The whole change

### On the page, the words new in this version, 515 s



### In the chat, 525 s

I'd hold off merging today until two regressions are fixed. Direct mode itself works, but both regressions hit people who never turn it on:

- **Certificate settings:** in the released (Bun-built) server, anyone with a custom certificate or ignored certificate errors can no longer sign in.
- **Rejected login:** after GitLab rejects a new login, the next settings change makes workflows run with the previous login again.

The review is here: http://127.0.0.1:44009/…/?t=…

I confirmed the sign-in failure by running compiled servers from `main` and from this branch. The login problem I confirmed with separate tests of the two parts involved, not in a full server. All 303 tests in the six suites the branch touches pass, so they catch neither problem. I didn't run the rest of the test suite.

Small fixes for both worked in a scratch copy, and nothing in your checkout has changed. The page asks whether I should add them here, send the branch back to the author, or leave you to merge it as it is.
