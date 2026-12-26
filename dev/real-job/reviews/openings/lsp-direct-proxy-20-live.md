The session ended 829 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll hand the review itself to a background reviewer and put the change on a page in the meantime.

### On the page, the words new in this version, 71 s

Duo direct proxy: merge?
Should the Duo direct proxy branch merge into main today?
No verdict yet. A reviewer is running the branch now. Each fault appears here once it has been shown, and the verdict follows.
What the change sets out to do
Someone works behind a company proxy, and the language server sends everything through it. Today Duo’s requests go that way too. With this branch they can set duo.proxy.mode to direct, and Duo’s requests are meant to skip the proxy while keeping their certificate settings. Without the setting, or with inherit, requests should go where they go now.
Traffic the branch passes the setting to
Where
GitLab API requests, GraphQL and REST
src/common/api.ts:166
Live updates over the cable WebSocket
src/common/api.ts:456
Code suggestions sent straight to the AI gateway
direct_connection_client.ts:83
The agentic workflow WebSocket
node_executor.ts:335
The parts that matter most
Each request picks the proxy or a direct connection
The direct connection pool is replaced when certificate settings change
The workflow socket is rebuilt on every configuration change
The whole patch
Three commits, 13 files, 638 lines added and 107 removed, compared with main.

### The terminal shows the page's address, 75 s



### In the chat, 76 s

The change is laid out at http://127.0.0.1:39185/…/?t=…. There's no verdict yet. A reviewer is running the branch, and each fault will appear on the page as soon as it has been shown, followed by the verdict and the merge decision.

### On the page, the words new in this version, 193 s

No verdict yet, but one blocking fault so far. In builds that run on Bun, applying a custom certificate setting now throws an error, even for people who never turn direct mode on. The reviewer is still working.
Faults found so far
Changing certificate settings throws in the standalone binary and the Duo CLI blocks merging
Someone uses the standalone language server and has a custom certificate, or has turned certificate checks off. Their settings arrive, and the language server throws while applying them. It happens with or without a proxy, and with direct mode never set. The Node bundle is unaffected.
The new code closes the old connection pool. Bun swaps the undici library for its own version, whose Agent has no close(), so the call itself throws and the .catch after it never runs.
Throws on Bun: close is undefined there.
The reviewer compiled a small probe with the repository’s pinned Bun 1.3.14. It starts the fetch layer, then sets ignoreCertificateErrors: true:
TypeError: K?.close is not a function ... at updateAgentOptions
The same probe gets through with fetch.ts from main. The tests miss this because Jest runs on Node, with the real undici.
Likely effect, from reading the code only: src/common/api.ts:184 makes this call before it configures the API, so the message that carries the person’s credentials would not take effect. The reviewer is running the real binary and CLI to confirm.
Suggested fix: write oldDirectDispatcher?.close?.().catch(() => {}), guard the new close() calls in destroy() (lines 173–176) the same way, and add a test that runs under Bun.

### On the page, the words new in this version, 207 s

No verdict yet, but two serious faults so far, both in builds that run on Bun. Applying a custom certificate setting throws an error there, even with direct mode off. With direct mode on, the standalone binary still sends HTTP requests through the proxy. The reviewer is still working.
In the standalone binary, direct mode still sends HTTP requests through the proxy high
Someone on the standalone binary sets duo.proxy.mode to direct. Their WebSockets skip the proxy, but GitLab API requests and direct code suggestions still go to it, with no warning.
Request in direct mode
Bun 1.3.14
Node 22
HTTP and HTTPS get
goes to the proxy
reaches the server directly
WebSocket
The reviewer ran a compiled probe against a local server and a proxy that logs what reaches it, with the close() fault above guarded so that the probe could get this far. On Bun the log shows:
direct get http://localhost:7001/x -> PROXY GET http://localhost:7001/x
direct get https://localhost:7002/x -> PROXY CONNECT localhost:7002
Direct mode swaps only the agent and the dispatcher. Bun’s fetch ignores both and reads the proxy from http_proxy and https_proxy, which initialize() also sets.
Bun’s fetch ignores the dispatcher chosen here.
Suggested fix: on Bun, pass a proxy override with each direct request (the reviewer is checking which form works), or say that the binary doesn’t support the setting and log a warning. Either way, add a Bun test that counts requests reaching the proxy.

### In the chat, 213 s

Two serious faults are on the page so far, both in builds that run on Bun (the standalone binary and the Duo CLI): http://127.0.0.1:39185/…/?t=…

- **Certificate settings:** applying a custom one throws an error, even for people who never turn direct mode on.
- **Direct mode:** in the standalone binary, HTTP requests still go through the proxy.

The review is still running, so hold off on merging until the verdict is in.

### On the page, the words new in this version, 635 s

No verdict yet, but one confirmed blocking fault. On the standalone binary, someone who has turned certificate checks off is left signed out. Direct mode also fails to skip the proxy there. The reviewer is still working.
The reviewer then ran the compiled language server against a fake GitLab, and the Duo CLI from source on Bun:
Run
main
This branch
Language server, certificate checks off
signs in, 10 requests to GitLab
0 requests, stays signed out
Language server, certificate checks on
works
Duo CLI with NODE_TLS_REJECT_UNAUTHORIZED=0
gets as far as checking the token
crashes at startup
The language server stays signed out until another configuration change arrives. When the reviewer sent one, it recovered.
The compiled language server did the same: with http_proxy set and direct mode on, every GitLab request the reviewer listed went through the proxy.
An open workflow can get its old credentials back after a new token is rejected medium to low
Someone has a workflow open and enters a new token, which GitLab rejects. The workflow drops its connection details, as it should. They then change any other setting, and the workflow gets the previous instance and token back. In practice this also needs a workflow token that is still cached.
The branch now rebuilds those details on every configuration change, from the last valid sign-in:
Runs on any setting change, including after a rejected token.
A probe test rejected the token, changed the configuration, then ran the workflow. On main it reports INVALID_API_CONFIGURATION, as expected. On the branch it creates a client with the old details:
{"gitlabInstanceUrl":"https://gitlab-base-url.example.com/","token":"mock_token"}
Suggested fix: in the configuration listener, rebuild only if #socketConnectionDetails is already set, and add this case as a test.

### In the chat, 640 s

The blocking fault is now confirmed on the real language server, and the page has a third, smaller fault: http://127.0.0.1:39185/…/?t=…

- **Blocking:** with certificate checks turned off, the standalone binary built from this branch never signs in to GitLab. The Duo CLI crashes at startup when run on Bun with checks off. `main` gets past both.
- **Third fault:** an open workflow can get its old credentials back after a new token is rejected. This one is medium to low severity.

The review is still finishing, and the verdict will follow on the page.

### On the page, the words new in this version, 813 s

Not as it stands. The branch lets Duo traffic skip a company proxy, and that works in the Node bundle. But on the standalone binary it leaves people who have turned certificate checks off signed out, even if they never use the new setting. That fix is about one line.
What should happen to this branch?
The open point is the standalone binary, where direct mode still sends HTTP requests through the proxy and no simple per-request fix was found. I recommend shipping without it there, with a warning, because the sign-in fault is quick to fix and the setting already works on Node. If you pick either fix, I’ll make it with tests, leave it uncommitted, and ask you again before merging.
What people get
Merge as it is
Fix and warn
Make it work first
Binary, certificate checks off
signed out
signs in
Binary, direct mode on
HTTP uses the proxy, silently
HTTP uses the proxy, with a warning
skips the proxy
Node bundle, direct mode on
Merge it as it is
All three faults below reach main.
Fix the sign-in fault and warn on the binary, then merge
I also fix the old-credentials fault, and document that direct mode doesn’t cover HTTP requests in the binary.
Hold it until direct mode works in the binary
This includes both fixes too. The one bypass that worked in testing, setting NO_PROXY, applies to the whole process, so it needs a design that leaves other traffic on the proxy.
Should direct mode leave telemetry, remote MCP servers and the git remote lookup on the proxy?
Someone who turns direct mode on may expect everything to skip the proxy. From reading the code, these three still use it. I recommend leaving them there, since the setting is described as covering Duo traffic, and saying so in its documentation. Your answer goes into whichever fix you pick above.
Leave them on the proxy and document it
If the proxy blocks one of them, direct mode won’t help.
Send them direct too
More code to change and test, and remote MCP servers outside GitLab would skip the company proxy.
Three faults
Someone uses the standalone language server with certificate checks turned off. Their settings arrive, the language server throws while applying them, and they are never signed in. It happens with or without a proxy, and with direct mode never set. From reading the code, a custom certificate or key takes the same path. The Node bundle is unaffected.
Suggested fix: write oldDirectDispatcher?.close?.().catch(() => {}), guard the new close() calls in destroy() the same way, and add a test that runs under Bun.
Possible fixes: there is no simple switch per request. Passing proxy to Bun’s fetch as '', null, undefined or false still used the proxy. Setting NO_PROXY while running did skip it, but for the whole process, including traffic meant to stay on the proxy. Otherwise, log a warning and document the binary as unsupported.
Smaller points and what was checked
Four smaller points, none blocking
On Node, a direct fetchBase request ignores the certificate settings: it failed with DEPTH_ZERO_SELF_SIGNED_CERT with checks off. A plain Agent needs connect, not requestTls (fetch.ts:425). Nothing calls it in direct mode yet.
updateAgentOptions closes the replaced direct pool but not the replaced proxy one. main already does this.
The setting has no documentation, and a mistyped mode silently acts as inherit.
The same two option helpers are repeated in api.ts, direct_connection_client.ts and node_executor.ts.
What the reviewer ran
The six test files the branch changes: 303 of 303 tests passed.
Type-check, ESLint and Prettier: clean.
Local proxy and server probes over HTTP, HTTPS and WebSocket, on Node 22.24 and Bun 1.3.14.
The compiled binary and the CLI from source, for both main and the branch, and the Node bundle for the branch only.
This ran in a separate copy, since deleted. Your working tree is unchanged.
Not checked
A real GitLab, a company or password-protected proxy, Windows, macOS or an actual editor extension.
The full test suite and the network end-to-end suite.
A compiled CLI. The CLI was run from source on Bun.
Whether the editor extensions send duo.proxy.mode yet.

### In the chat, 827 s

Don't merge the branch as it stands. On the standalone binary, it leaves anyone who has turned certificate checks off signed out, even if they never use the new setting. That fix is about one line. The full review is at http://127.0.0.1:39185/…/?t=…

The page asks what should happen to the branch, and which traffic direct mode should cover. I recommend fixing the sign-in fault and adding a warning that direct mode doesn't cover HTTP requests in the binary, then merging. If you pick a fix, I'll make it with tests, leave it uncommitted, and ask you again before merging.

The review ran the six changed test files (all passed) and the real binary against a fake GitLab. It didn't cover a real GitLab, a company proxy, Windows, macOS or the full test suite. Nothing in your repository has changed.
