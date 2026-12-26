The session ended 412 s after the request (idle), played beside half and today and plain.

### On the page, the words new in this version, 41 s

Duo direct proxy review
No verdict yet: letting Duo bypass the proxy
Someone behind a corporate proxy that breaks Duo can set duo.proxy.mode to direct. The language server then sends requests straight to GitLab instead of through the proxy, keeping custom certificates. Without the setting, nothing should change.
What the verdict waits for
Type-check and the tests of the touched packages
Whether a real request in direct mode skips a real proxy, including the agentic chat WebSocket
Whether changing certificates or shutting down still works with the new connection pools
Which Duo traffic the setting does not reach
The change
Start with the fetch layer, which picks the route, then the workflow executor and the API client, which pass the setting on.

### The terminal shows the page's address, 43 s



### In the chat, 58 s

I've put the diff on a review page, with no verdict yet: http://127.0.0.1:40451/…/?t=…

I'm now testing whether direct mode really skips a proxy.

### In the chat, 293 s

Direct mode skips the proxy on Node but not on Bun. I'm confirming that with a compiled binary, and checking what happens after a token is rejected.

### On the page, the words new in this version, 368 s

Don’t merge yet: signing out no longer sticks, and direct mode fails in the compiled server
The branch adds duo.proxy.mode: "direct", so Duo can skip a corporate proxy. That works when the server runs on Node. The sign-out problem affects everyone, including people who never use the setting. The compiled-server problem affects only people who turn it on.
What should happen to this branch today?
I’d fix sign-out, then merge for Node only. The sign-out fix is one condition and I have tried it. I have no tested fix for the compiled server, so waiting for one could cost you today’s merge. Once you pick a fix, I’ll make it here with tests and leave it uncommitted. I won’t merge anything myself.
Merge it as it is
After sign-out, an open chat can reconnect with the old token. Direct mode does nothing for most traffic in the compiled server.
Fix sign-out, then merge for Node only
I also make the compiled server log a warning that direct mode covers only its WebSockets, and say so in the setting’s description. People on that build still can’t bypass the proxy.
Hold the merge until both are fixed
Direct mode would work on every build. I would first have to find a way to make Bun skip the proxy, so this may miss today.
After sign-out, the old login comes back
You sign out, or switch to another GitLab instance with a token it rejects. Chat should refuse to connect until you sign in again. On this branch, the next change to any setting restores the previous instance and token, and the agentic chat socket will use them.
Step
main
This branch
Signed in to a.example
Connects to A
Switch to b.example, token rejected
Refused
Any other setting changes
Connects to A with the old token
Sign in to A again, then sign out
I ran the real API client and executor from both versions through these steps, with a fake GitLab, a stubbed workflow token and the socket itself mocked. In real use, a workflow start first needs a workflow token. The server caches those, so an already open chat is the likely way to reach this; a new one should fail earlier.
The cause is that the API client keeps its last good instance and token after a rejection. The new listener rebuilds the connection from them on every settings change, without asking whether the login is still valid.
Rebuilding only when connection details already exist fixes both failing rows above. The executor’s 115 tests still pass with that condition added in a scratch copy.
In the compiled server, “direct” still uses the proxy
Someone whose proxy blocks GitLab turns direct mode on. If their editor runs the standalone gitlab-lsp binary, sign-in, code suggestions and API calls still go to the proxy. Only the WebSockets skip it.
In direct mode
Node
Compiled with Bun
fetch: API, suggestions
Skips the proxy
Goes through the proxy
fetchBase
WebSocket: agentic chat
I sent plain HTTP requests through a local logging proxy, from a small program that uses the branch’s fetch code. It was compiled with Bun, as compile_lsp_executables.sh does for the release. I did not build the full server.
Bun’s own fetch reads http_proxy from the environment, which this code sets at startup, and it ignores the agent and dispatcher that the change swaps.
Correct on Node, no effect on Bun. The new tests run only on Node with fetch mocked, so they can’t show this.
Worth knowing, not blocking
Direct mode doesn’t reach telemetry, remote MCP servers or the Git remote lookup, which keep using the proxy. The setting’s description says “Duo traffic”, so it should say what is left out.
A mistyped mode such as "Direct" is silently treated as inherit. There is no validation or log line.
Nothing under docs/ or in the README mentions the setting.
What I checked
1,174 unit tests in and around the touched code pass. So do the type-check and lint on the changed files. I did not run the whole test suite or the end-to-end network tests.
On Node, the default mode still uses the proxy.
Changing certificate settings during a direct request lets that request finish, and the next one works.
The whole change

### In the chat, 410 s

Don't merge this yet. I found two problems, and the review page has the evidence for both: http://127.0.0.1:40451/…/?t=…

- **Sign-out doesn't stick:** after you sign out or a token is rejected, the next settings change brings back the old login for agentic chat. This affects everyone, not just people using direct mode. A one-condition fix worked in a scratch copy.
- **Direct mode fails in the compiled server:** when built with Bun, API calls and code suggestions still go through the proxy. It works on Node. I don't have a tested fix for this one.

The page asks what to do with the branch today. I recommend fixing sign-out, then merging with direct mode documented as Node only. If you pick a fix, I'll make it with tests and leave it uncommitted.

The 1,174 unit tests in and around the touched code pass, as do the type-check and lint. I didn't run the whole test suite or the end-to-end network tests. I reproduced the sign-out problem with a mocked socket, and the Bun one with a small compiled program rather than the full server. Your branch is unchanged.
