The session ended 352 s after the request (idle), played beside plain and half and today.

### On the page, the words new in this version, 97 s

Duo direct proxy review
Duo direct proxy mode: review in progress
Branch review at 455962df, three commits on main c36254e6; 13 files, +638 −107.
No verdict yet. The six test files the branch touches pass (303 tests). The verdict waits for the type check, lint, and experiments on stale credentials, TLS options and real proxy bypass.
What the change does
Someone whose editor or system proxy is meant for other tools sets duo.proxy.mode to direct. GitLab API calls, code suggestions, the live event socket and the Duo Workflow socket should then skip the proxy and keep custom certificates. With the setting absent, everything inherits the proxy as before.
The change
Start with the Workflow executor and the Node transport, where behaviour changes most.

### The terminal shows the page's address, 99 s



### In the chat, 130 s

The first version of the page, with the diff but no verdict yet, is up: http://127.0.0.1:38025/…/?t=…. I'm now testing real proxies and stale tokens.

### In the chat, 311 s

The checks are done, and one problem should be fixed before merging. I'm writing the verdict onto the page now.

### On the page, the words new in this version, 338 s

Duo direct proxy mode: fix one thing, then merge
The new setting works: with duo.proxy.mode set to direct, real requests and sockets skipped the proxy. But the branch also lets Duo Workflow go back to a previous GitLab token after a new one is rejected, and that affects people who never use the setting.
How do you want to land this branch?
Someone switches to a new GitLab instance and the new token is rejected. They then change any other setting and continue a Duo chat. I'd fix this first: it is a three-line guard, and it passed on a trial copy. If you pick the fix, I'll make it on this branch with a regression test and leave it uncommitted for you to review. With either other choice I change nothing.
Merge as it stands regression ships
The chat can connect to the old instance with the old token, until a valid token is set or the server restarts.
Fix the token problem, then merge three-line guard
The chat stops with the “API configuration” error, as it does on main. Direct mode still takes effect as soon as the setting changes.
Hold the branch for wider changes not today
The author also settles the smaller points first, such as whether MCP servers should go direct.
Must fix: a rejected token brings the old one back
When a token is rejected, the Workflow executor clears its connection details so nothing can connect. The branch now rebuilds those details on every settings change. It rebuilds them from the API service, which still holds the last token that worked.
I ran the same steps through the real config service, API client and executor from each version, with the network and the socket client stubbed:
Step
main
Branch
Branch with the guard
Old instance, valid token
Connects with old token
New instance, token rejected
Refuses
Then the log level changes
Connects to the old instance with the old token
How likely: a workflow first needs its own short-lived workflow token, which my test supplied. A new one can't be fetched with a rejected GitLab token, so this affects chats and workflows whose workflow token is still cached. Chats share one cached token.
Runs on any settings change, even while the API is in its invalid state.
After a rejection both fields still hold the last valid values, so this check passes.
The fix I tried
Refresh the details only while there are some; a valid token still sets them again. The 115 existing executor tests pass with it.
Smaller points that can follow the merge
MCP servers still go through the proxy
The setting's comment says it covers “Duo traffic”, but remote MCP connections call fetchBase without it (transport_factory.ts lines 89 and 106). That may be intended, since those servers are often third parties. If so, the comment should say it.
One direct path ignores custom certificates
In direct mode, fetchBase rejected a server that get accepted with the same custom certificate. Nothing calls it that way today, but passing direct mode to MCP would expose it. The direct dispatcher receives the certificate as requestTls, which undici's Agent ignores; passed as connect, it worked. main builds its no-proxy dispatcher the same way, so this mistake predates the branch.
The setting isn't documented
Editor extensions have to send duo.proxy.mode, but docs/supported_messages.md, which lists the settings they send, doesn't mention it. A misspelled value silently means “inherit”.
What I checked
Requests to a local HTTPS server with a custom certificate, through a proxy that counts connections (Node 22)
Call
Inherit
Direct
get, used by the API
Worked, through the proxy
Worked, skipped the proxy
WebSocket
fetchBase, used by MCP
Certificate rejected
Type check, lint and formatting are clean, the last two on the changed files.
Unit tests for the touched packages and src/common: 2,837 passed and 3 failed. The failures were in run_command_as_process.test.ts, caused by an AI_AGENT variable in my session; without it that file passes.
Not run: the integration tests, the CLI and browser suites, a full build, and a real editor against a real GitLab instance.
The whole change

### In the chat, 351 s

Don't merge this branch yet: fix one regression first. Direct mode itself works, but the branch can also make Duo Workflow reconnect with an old GitLab token. That happens if a new token is rejected and any setting then changes, even for people who never use direct mode. It only affects chats and workflows that still have a cached workflow token.

A three-line guard fixed it on a trial copy, and your branch is unchanged. The page has the evidence, three smaller points that can wait, and one question for you: how to land the branch. If you pick the fix, I'll make it with a regression test and leave it uncommitted.

The type check and lint pass, and so do the unit tests for the touched packages, apart from three failures caused by a variable in my session. I didn't run the integration, CLI or browser tests, or try a real editor against GitLab.

http://127.0.0.1:38025/…/?t=…
