The session ended 425 s after the request (idle), played beside plain and today.

### In the chat, 20 s

The page comes first. While I set it up, I'll start the project's own checks and trace the callers.

### In the chat, 62 s

The six changed test files pass, and I have several leads to test. I'll put the change on the page before going further.

### On the page, the words new in this version, 78 s

Duo direct proxy
Should the Duo direct proxy branch merge today?
No verdict yet. I'm still testing. The change and the checks I'm waiting for are below.
What the change does
You work behind an editor or system proxy that is meant for other tools. Today the language server sends all GitLab Duo traffic through it. With this branch, setting duo.proxy.mode to direct makes Duo's requests and WebSockets skip the proxy, while keeping your custom certificates. Without the setting, routing stays as it is.
3 commits (e75ddedf, 82dcf3b0, 455962df) on review, against main at c36254e6. 13 files.
Checks
Check
Result
The six changed test files
Pass
Direct mode against a real proxy and a server with a private certificate
Running
Duo Workflow connection details after a rejected token
Requests in progress while connection settings change
Uncached type-check and lint
The change
Start with packages/lib_fetch/src/node/fetch.ts, which chooses the route, then node_executor.ts, which rebuilds Duo Workflow's connection details.

### The terminal shows the page's address, 79 s



### In the chat, 89 s

The interim page is up: http://127.0.0.1:33137/…/?t=…

### In the chat, 114 s

Direct mode works end to end. Two behaviours need a comparison with `main`, so I'll test them in a separate copy.

### On the page, the words new in this version, 118 s

Pass for requests and WebSockets: none reached the proxy, and the custom certificate was honoured

### In the chat, 150 s

The redirect regression is confirmed: it works on `main` and fails on the branch. Next is the sign-out test, using the real config service, API client and executor.

### In the chat, 255 s

I'll check what that run is stuck on, then stop it. I'll rerun the branch and `main` cases side by side in separate copies, with short timeouts.

### In the chat, 261 s

The test itself probably finished, and the token cache's expiry timer then kept Jest alive. I'll force it to exit and run both versions at once.

### In the chat, 292 s

Confirmed as a regression from `main`. I'll test a small fix in the scratch copy and run the full unit suite on the branch at the same time, in two shards.

### In the chat, 309 s

The fix works: the sign-out case refuses again, and all 116 executor tests pass. I'll write up the findings while the suite runs.

### On the page, the words new in this version, 334 s

No verdict yet. The full unit suite is still running. I have confirmed one bug that I think should be fixed before merging, described below.
Bug: a chat can reconnect with the old account after sign-out
I ran the real config service, API client, token cache and workflow executor, with the network and the final socket faked. The same open chat was continued at each step:
Step
main's executor
This branch
With my fix
Signed in as Alice
Connects as Alice
Alice signs out
Refuses
An unrelated setting changes
After sign-out the API client still holds the last valid token. The branch now reads that token again on every settings change, which undoes the sign-out for that chat.
Runs on every settings change, including after sign-out.
Two limits. It needs a chat used within the last 30 minutes whose cached workflow token hasn't expired. And from reading the code, main already has a related gap: a new executor created after sign-out also reads the old token. My fix doesn't change that.
The fix I tested
On a settings change, it rebuilds the connection with the address and token already in use, and does nothing when signed out. The sign-out scenario and the existing executor tests pass with it. It is only in a scratch copy; your branch is unchanged.
Smaller points that needn't block the merge
A redirected request can fail if certificate settings change while it is in progress
With no proxy configured, a request made the way MCP servers are called failed with UND_ERR_CLOSED when I changed certificate settings before its redirect arrived. It succeeds on main. Streams already open survived, and the next request worked, so this should be rare.
The lines responsible
Without a proxy, ordinary requests now use this same dispatcher.
Some traffic still uses the proxy in direct mode
Telemetry, MCP servers, the Git remote lookup and the Duo CLI's API requests don't read the new setting. The commit message limits the change to GitLab and Duo language server traffic, so this may be intended. Someone who expects everything to skip the proxy will be surprised.
The setting is undocumented and easy to get wrong
docs/supported_messages.md doesn't mention duo.proxy.mode. A misspelled value silently means inherit. An editor must send inherit to turn direct mode off, because leaving the setting out keeps the previous value.
One unused path ignores custom certificates
fetchBase in direct mode rejected a server that my custom certificate should have allowed. Nothing calls it that way today. It will matter if MCP traffic later gets direct mode.
What I checked
Direct mode with a real local proxy and a server using a private certificate
Pass. Requests and WebSockets skipped the proxy and honoured the certificate. Without direct mode, both used the proxy.
Pass, 303 tests
Main unit suite
Type-check, lint and formatting of changed files
Not tested
A real editor, a real GitLab instance, the Duo CLI, and the webview tests, which the main unit suite leaves out
The whole change
Setting duo.proxy.mode to direct makes Duo's requests and WebSockets skip the editor or system proxy. Without it, routing stays as it is.

### In the chat, 346 s

The page has the findings so far: one bug that I think should be fixed before merging. My verdict is waiting for the full unit suite, which is still running. I'll add the result and the merge question when it finishes.

http://127.0.0.1:33137/…/?t=…

### In the chat, 382 s

The first half passed. The second half has a failure, so I'm checking whether the branch caused it.

### On the page, the words new in this version, 415 s

Not yet. Fix one bug first, then merge. Direct mode itself works. But the branch also lets a chat reconnect to Duo with the old account's token after you sign out, whether or not anyone uses direct mode. I have a small fix that passed the tests I ran on it.
Fix the sign-out bug before merging?
You sign out, then change any setting, then continue an open chat. main refuses to connect. This branch connects as the account you signed out of. I'd fix it first, because the fix is small and the bug affects everyone, not only direct-mode users.
Fix it, then merge
I commit the fix and a regression test to review, rerun the checks, and merge into your local main if they pass. If any fail, I stop and tell you.
Merge as it is
I merge review into your local main now. The sign-out bug goes in with it.
Leave it unmerged
I change nothing. The branch stays as it is.
I won't push anything. This checkout has no remote.
Pass, all 447 files. Three tests in run_command_as_process.test.ts failed at first, on main too, because my session sets AI_AGENT. They pass with it unset.

### In the chat, 424 s

**Don't merge it yet: fix one bug first.** Direct proxy mode works, but the branch also lets an open chat reconnect with the old account's token after you sign out and then change any setting. That affects everyone, not only people using direct mode.

I have a small fix that passed the tests I ran on it in a scratch copy; your branch is unchanged. The unit suite, type-check and lint pass on the branch, but I haven't tried it in a real editor or against a real GitLab instance.

The page shows the evidence, the fix and four smaller points that needn't block the merge. It also asks whether I should fix the bug and then merge, merge as it is, or leave the branch unmerged:

http://127.0.0.1:33137/…/?t=…
