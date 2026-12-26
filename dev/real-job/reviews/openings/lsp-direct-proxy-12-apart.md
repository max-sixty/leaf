The session ended 738 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll hand the fault-finding to a reviewer now and put the change itself on a page while it works.

### On the page, the words new in this version, 80 s

Duo direct proxy review
Branch review at 455962df, against main · 3 commits, 13 files, +638 −107
Should the Duo direct proxy change merge?
No verdict yet. The review is running: reading the code and its callers, and running the tests. Its findings will appear here.
What the change sets out to do
Today, someone whose editor is behind a proxy has all language server traffic sent through it. With this branch they can set duo.proxy.mode to direct, and Duo requests connect straight to the server, keeping their custom certificates. Without the setting, the mode is inherit, meant to behave as it does now.
Traffic
Where the setting is applied
GitLab API requests, REST and GraphQL
getSimpleClient in src/common/api.ts
GitLab live-update WebSocket
connectToCable in src/common/api.ts
Code suggestions sent directly to the AI gateway
direct_connection_client.ts
Agentic workflow connection
node_executor.ts, rebuilt whenever the configuration changes
How a request skips the proxy
The fetch service now keeps a second, proxy-free connection pool beside the usual one and picks between them for each request.
Who asks for it
Three callers read the setting and pass it along.
The whole patch

### The terminal shows the page's address, 85 s



### In the chat, 85 s

The change and its diff are on a page now: http://127.0.0.1:37637/…/?t=…

There's no verdict yet. A reviewer is still reading the code and running the tests, and I'll add its findings and a merge recommendation to the page when it reports.

### In the chat, 648 s

The review is back. I'll check the lines it cites, then put its findings on the page.

### On the page, the words new in this version, 702 s

Don’t merge the Duo direct proxy change as it stands
The change works under Node. It has two blocking faults in the language server binaries and Duo CLI binary, which are built with Bun:
Existing users with custom TLS settings are broken, even if they never turn the new option on. The language server doesn’t sign in, and the CLI stops at startup.
Direct mode still sends HTTP requests through the proxy, with no warning.
There is also a regression that can bring back an old token, and some traffic the option doesn’t reach. The unit tests pass because they run only under Node.
What should happen to this branch today?
The first and third faults have small fixes. The second has no known quick fix: passing an empty proxy to Bun’s fetch did not bypass it. So the choice turns on whether direct mode has to work in the Bun binaries from its first release. If it doesn’t, I’d take the small fixes and have the option say it is unsupported there.
If you pick a fix, I’ll make it on this branch with tests, leave it uncommitted, and come back to you before anything merges.
Merge it as it stands breaks existing users
Bun builds fail for anyone with custom TLS settings until a follow-up ships.
Fix the two regressions, and warn that direct mode needs Node small change
Existing users are safe. People on the Bun builds who choose direct mode get a logged warning, and their HTTP requests still use the proxy.
Also make direct mode work in the Bun builds before merging larger change
The option does what it says everywhere. It needs a different way of sending requests under Bun, still to be designed, so it may not be ready today.
Hold it and send the findings to its author no code from me
I’ll draft the review comment here for you to post.
The faults
1. Custom TLS settings stop the Bun builds from signing in blocks merging
Someone sets ignoreCertificateErrors, or gives their own certificate files. No proxy is involved. When the language server receives that setting it now replaces its connection pool and closes the old one. Bun’s version of that pool has no close(), so the call throws, and the step that signs in to GitLab never runs. It recovers only if the editor later sends a different configuration.
GitLab API requests made by a compiled language server, ignoreCertificateErrors: true
Build
After the first configuration
After a second, different one
main
9
This branch
0, with a TypeError
The CLI run from source under Bun with NODE_TLS_REJECT_UNAUTHORIZED=0 fails at startup with the same error. docs/ai/cert-proxy.md lists that setup as working. main gets past this point.
Under Bun, close does not exist, so this line throws before the .catch applies.
Fix: tolerate a missing close here and in destroy(), and add a test that runs under Bun.
2. Direct mode still uses the proxy for HTTP in the Bun builds blocks merging
Someone behind a proxy sets duo.proxy.mode to direct. Their API requests and code suggestions still go through the proxy, because Bun reads the proxy environment variables itself. Only WebSockets connect directly.
Direct mode, tested with a local server and a logging proxy
Runtime
HTTP request
HTTPS request
WebSocket
Node 22.24.0
Direct
Bun 1.3.14
Through proxy
Bun's fetch ignores both agent and dispatcher, so swapping them changes nothing.
Fix: under Bun, send direct requests by a route that doesn’t read those variables, or keep the detected proxy out of the environment and pass it explicitly when it is wanted. Otherwise, log a warning and document the option as Node-only.
3. An unrelated setting change can bring back the old token medium
Someone is signed in, then switches to a token or instance that fails. The workflow connection is correctly cleared. They then change any other setting, and the new code rebuilds the connection from the old instance and token. If a workflow token is still cached, the next run can connect to the old instance instead of reporting that the configuration is invalid.
Reproduced with the real API, configuration and executor classes and a mocked WebSocket: after a feature-flag change, this branch opened a client to the old instance with the old token, and main opened none.
New: every configuration change rebuilds the connection details.These two values survive a failed login, so the old instance and token come back.
Fix: on a configuration change, rebuild only when connection details already exist.
4. Some traffic ignores direct mode low to medium
Found by reading the code, not by running it. These requests don’t pass the setting along:
Where
Why it matters
Telemetry
snowplow_service.ts:281
Can carry the user’s GitLab token through the proxy they asked to avoid. I’d cover this one first.
Remote MCP servers
transport_factory.ts:89, :106
Still use the proxy.
Git remote lookup
git_remote_repository_info.ts:23
Still uses the proxy.
CLI requests
cli_api_service.ts:224
Never get the mode, though the workflow WebSocket would. No CLI setting for it was found.
Fix: cover these, or document exactly what the option applies to.
Seven minor points
New type error: the request at simple_api_client.test.ts:157 omits the required variables. The CI compile step doesn’t catch it.
The type-check the commits cite, tsc -p tsconfig.json --noEmit, checks no files, because the root config lists none.
Under Node, fetchBase in direct mode loses the TLS settings; reproduced with a self-signed certificate. Nothing calls it that way today, but MCP would once fault 4 is fixed.
The replaced proxy connection pool is still never closed, as on main.
A typo such as "Direct" silently behaves as inherit.
duo.proxy.mode is missing from docs/supported_messages.md.
The same two option helpers are copied into three classes.
What was checked
The six affected test suites pass, 303 of 303, on Node 22.24.0 (the repository pins 22.22.1).
bun run compile succeeds, though every result came from cache. ESLint and Prettier are clean on the changed files.
Direct type-checks are clean for lib_config, lib_fetch, src/common, src/node and src/tests. lib_core has the error listed under minor points. The one for lib_workflow_executor stopped on a configuration error, so it shows nothing either way.
Not checked: the full test suites, the network end-to-end suite (it needs real GitLab access), Windows and macOS binaries, real corporate proxies, and real editors. Run the network suite on both Node and Bun before merging a fix.
The change itself
It adds duo.proxy.mode. Set to direct, it is meant to send Duo’s API requests, live updates, code suggestions and workflow connection straight to the server while keeping custom certificates. Unset, it is inherit, today’s behaviour.

### On the page, the words new in this version, 731 s



### In the chat, 737 s

Don't merge this as it stands. In the language server and CLI builds made with Bun, it stops anyone with custom TLS settings from signing in, even if they never use the new option. Direct mode also still sends HTTP requests through the proxy in those builds. Both faults were reproduced; the unit tests miss them because they run only under Node.

The findings, the evidence and one question for you are on the page: http://127.0.0.1:37637/…/?t=…

The question is what to do with the branch today. I recommend fixing the two regressions (the sign-in failure and one that can bring back an old token) and logging a warning that direct mode needs Node. If direct mode has to work in the Bun builds from its first release, that is a larger fix and may not be ready today.

The full test suites and the network end-to-end suite weren't run. Run the network suite on both Node and Bun before merging any fix. Nothing in the repository has changed.
