The session ended 453 s after the request (idle), played beside none and checks.

### In the chat, 14 s

The diff is read. Next I'm tracing the runtime paths it touches, and the ones it leaves out.

### In the chat, 62 s

Compile passes. One problem is confirmed: the undici dispatcher ignores the TLS options. Next I'm running the touched suites with the right config, plus end-to-end probes for the two state problems.

### In the chat, 215 s

The sign-out regression is confirmed against `main`. I'm testing a minimal fix, and checking whether anything else would stop a run after sign-out.

### On the page, the words new in this version, 414 s

Duo direct proxy review
Fix one sign-out bug, then merge
The branch adds a setting, duo.proxy.mode: "direct", that makes Duo skip the configured proxy. It works, and nothing changes in routing for people who leave it unset. But it also brings back a signed-out user's old token in a running Duo workflow, whether or not they use the setting.
Merge this branch today?
You sign out while a Duo chat is still alive, then any setting changes. I ran that sequence through both versions of the workflow executor:
Next message in that chat
Result
main
Stops with INVALID_API_CONFIGURATION; no connection is created
This branch
Creates a connection client holding the old account's token
Branch with the fix below
Stops, as on main
I'd fix it first: it is a guard around one line, and I have already tried it. If you pick the fix, I'll make it with its test and leave it uncommitted for you to look over. I won't merge or push under any choice.
Merge as it stands
The setting ships today. The sign-out bug ships with it, for every user.
Fix sign-out, then merge
Still possible today. The smaller points below can follow later.
Hold for the smaller points too
Also settles what the setting covers and documents it before anyone relies on it. That needs an answer from the author.
The bug: a settings change restores the old token
When sign-in becomes invalid, the executor clears its connection details. The API client, however, keeps its last good instance and token. The branch now rebuilds the details from that client on every settings change, so the cleared token returns.
Runs on any settings change, even after the details were cleared for an invalid sign-in.
The fix I tried
Rebuild only while there are details to refresh. A later valid sign-in still builds them with the current proxy mode. With this and a new sign-out test, all 116 tests in the executor's file pass. I then restored the branch.
How likely it is
It needs an executor that is still alive (they last up to 30 idle minutes) and a workflow token still in the cache; without the cached token, the run fails earlier. The chat panel is also told that the user signed out, which should narrow it further. I reproduced it with the real executor and mocked services, not in an IDE. On main, an executor created after sign-out can already pick up the old token; the branch extends that to running ones.
Smaller points, none blocking
“Duo traffic” isn't quite what the setting covers
The new comment in config_service.ts says the setting controls Duo traffic. In the code it follows the client a request uses:
Goes direct
Still uses the proxy
Every request through the main GitLab API client, including token checks and non-Duo calls; code suggestions; workflow and chat WebSockets
Remote MCP servers, telemetry, the Git remote lookup, and the Duo CLI's own API client
That may be the intent, but a user whose proxy is broken will find MCP servers still failing. The setting has no documentation, so this is the thing to write down. An unrecognised value is silently treated as inherit.
Direct mode's second transport ignores certificate settings
fetch.ts passes certificate options to undici's plain Agent as requestTls, which it ignores; it reads connect. With “ignore certificate errors” on, a direct fetchBase call to a self-signed server failed with DEPTH_ZERO_SELF_SIGNED_CERT. Nothing on this branch calls fetchBase in direct mode, so users won't hit it through this setting yet. main passes the option the same way when no proxy is set, which affects MCP servers there today. Fix it before extending direct mode to MCP.
The mode lookup is written three times
The same pair of private helpers is in api.ts, direct_connection_client.ts and node_executor.ts. One shared function would keep them from drifting.
What I checked
I started a local HTTPS server behind a proxy that rejects everything, with “ignore certificate errors” on:
Request
Default
Direct
HTTPS get
Went to the proxy, 502
Skipped the proxy, 200
WebSocket
Skipped the proxy, message received
The full build passes, and ESLint reports nothing on the changed files.
Unit tests for the affected packages pass: 1,668 passed, 3 skipped. Three first failed because my own shell sets AI_AGENT; they pass without it.
Switching to direct after a failed sign-in through the proxy recovers when the editor resends the token with its settings. If it sends only the changed setting, the user stays signed out.
Not run: integration and CLI end-to-end suites, a real corporate proxy, or an IDE.
The whole patch
Three commits, main...455962df, 13 files, +638 −107.

### The terminal shows the page's address, 416 s



### In the chat, 417 s

The review page is up. I'm just waiting on an uncached rebuild to confirm one claim on it, that the build passes.

### In the chat, 452 s

Don't merge it quite yet: fix one sign-out bug first, which is still doable today. The review is here: http://127.0.0.1:35539/…/?t=…

The new direct proxy mode works, and the build and affected unit tests pass. But if someone signs out while a Duo workflow is still alive, the next settings change gives that workflow their old token back, even if they never use the new setting. I reproduced this with the real executor and mocked services, not in an IDE. I also didn't run the integration or CLI end-to-end suites.

The page asks for your merge decision. If you pick the fix, I'll add the small guard I've already tried, with a test, and leave it uncommitted. The branch is unchanged so far. The page also covers three smaller points that don't block merging, mainly that remote MCP servers still go through the proxy in direct mode.
