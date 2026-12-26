The session ended 398 s after the request (idle), played beside two others of its side.

### In the chat, 4 s

I'll hand the fault-finding to a reviewer now and put the change on a page in the meantime.

### On the page, the words new in this version, 78 s

Duo direct proxy mode
Should direct proxy mode for Duo be merged?
No verdict yet. The review is running; its verdict and findings will appear here. Until then, this is the change itself.
Branch review at 455962df against main at c36254e6. 13 files, +638 −107, for issue #2490.
What it sets out to do
Your editor has https_proxy set for other tools. Today every request the language server makes goes through that proxy, Duo’s included. With the new setting duo.proxy.mode: "direct", requests to GitLab and Duo are meant to skip the proxy and keep their custom certificates. The default, "inherit", is meant to change nothing.
Traffic the branch switches
Where it reads the setting
REST and GraphQL calls
When an API client is created, api.ts
ActionCable socket
When it connects, api.ts
Direct code suggestions
On each request, direct_connection_client.ts
Duo Workflow socket
On each config change and API reconfiguration, node_executor.ts
Choosing the route
Both the agent and the dispatcher now depend on the mode. The direct dispatcher is built at startup, replaced when certificate settings change, and closed on shutdown.
Direct mode skips the proxy agent here.
Runs on every certificate-settings update, including when no proxy is set.
Workflow socket
Connection details used to be rebuilt only when the API was reconfigured. They are now rebuilt on every config change too.
New: runs on every config change.
API calls and code suggestions
The whole patch

### The terminal shows the page's address, 82 s



### In the chat, 83 s

The change is on a page now, with no verdict yet: http://127.0.0.1:35423/…/?t=…

The review is still running. When it reports, I'll add its verdict and findings to the page, along with the merge decision for you to make.

### In the chat, 300 s

Both blockers are on the Bun build, so I'll check them and gather the source lines behind each finding.

### In the chat, 320 s

The crash and the type error both reproduce for me. Next I'll check the second blocker with the branch's real `Fetch` class and a local proxy.

### On the page, the words new in this version, 363 s

Direct proxy mode for Duo isn’t ready to merge
The language server you ship as a standalone binary is built with Bun, and there the branch stops people with custom certificate settings from signing in, even if they never use the new mode. The new mode also doesn’t bypass the proxy there. On Node, both work.
What should happen to this branch today?
On the Bun binary
main
This branch
Someone turns on “ignore certificate errors”
API set up, 3 requests sent
Setup fails, 0 requests sent
Someone sets duo.proxy.mode to direct
No such setting
HTTP requests still use the proxy, with no warning
I’d fix the crash and limit the mode to Node: the crash fix is small, and a warning is honest until someone works out a bypass for Bun. If you pick a fix, I’ll make it on this branch with tests and leave it uncommitted for you to read. If you pick merging, I’ll merge into your local main and push nothing.
Merge it as it stands
The next Bun binary breaks sign-in for people with custom certificate settings.
Fix the crash and limit direct mode to Node
Sign-in works again. On Bun, direct logs a warning that it has no effect.
Fix the crash and make direct mode work on Bun
The feature works in both builds. I haven’t found out yet how to bypass the proxy on Bun, so this may not land today.
Leave it unmerged for the author
I change no code, and draft a note here with the findings for you to send.
Fix before merging
1. Changing certificate settings stops API setup on Bun
You turn on “ignore certificate errors”, or set your own CA or client certificate. The language server replaces its direct dispatcher and calls close() on the old one. Bun’s built-in undici has no such method, so the call throws, whether or not the new mode is in use.
Throws on Bun 1.3.14: oldDirectDispatcher?.close is not a function. The ?. guards a missing dispatcher, not a missing method.
The throw comes before the token is checked, in src/common/api.ts:182:
this.#configService.onConfigChange(async (config, signal) => {
this.#clientInfo = configService.get('clientInfo');
this.#lsFetch.updateAgentOptions({
ignoreCertificateErrors: this.#configService.get('ignoreCertificateErrors') ?? false,
...(this.#configService.get('httpAgentOptions') ?? {}),
});
await this.configureApi(
{
baseUrl: config.baseUrl ? new URL(config.baseUrl) : config.baseUrl,
token: config.token || undefined, // treat falsy '' as undefined
},
signal,
);
The table above comes from compiling the real GitLabAPI and Fetch classes with the pinned Bun, once with each version of the fetch code. I then reproduced the throw separately with the branch’s Fetch class. From reading the code only, the Bun-built CLI probably fails at startup too when NODE_TLS_REJECT_UNAUTHORIZED=0.
Fix: allow for a missing close here and in destroy() (fetch.ts:176), and add a test that runs on Bun. The branch’s tests run only on Node, so they can’t catch this.
2. Direct mode still uses the proxy on Bun
You set direct with http_proxy pointing at a proxy. Bun ignores the agent and dispatcher this branch passes and reads the proxy variables itself, so REST, GraphQL and code suggestions still go through the proxy.
Bun 1.3.14, the branch’s Fetch class, a local proxy
inherit answered by proxy proxy hits 1
direct answered by proxy proxy hits 1
The same comparison on Node reached the server directly.
Bun ignores this option and the agent above it.
Fix: find a bypass that works on Bun, or detect Bun and warn that the mode has no effect.
Smaller faults
None of these needs to hold the merge. If you pick a fix, I’ll include all three.
3. A config change can bring back rejected credentials
Your new token is rejected, so a running workflow executor clears its connection details. You then change any other setting, and this code restores the old address and token, because GitLabAPI still holds them. A temporary test confirmed it: the workflow no longer reports INVALID_API_CONFIGURATION. The effect is limited, since newly created executors on main already read the same old values.
Runs on every config change, related or not.
4. Direct mode loses custom certificates on one path, even on Node
undici’s plain Agent expects certificate options under connect, but gets requestTls and ignores it. With a custom CA, a direct get worked and a direct fetchBase failed with self-signed certificate. Nothing uses fetchBase with direct mode today. main makes the same mistake when no proxy is set.
Passes the options below, which name requestTls.
#getDispatcherOptions = (): EnvHttpProxyAgent.Options | Agent.Options => ({
// Default to 1 second to match the https.Agent/http.Agent we pass to our cross-fetch/node-fetch.
keepAliveTimeout: 1e3,
requestTls: this.#agentOptions,
5. A new test doesn’t type-check
The request leaves out the required variables field. The commits say tsc -p tsconfig.json --noEmit passed, but that config lists no files, so it checks nothing. tsc -p packages/lib_core --noEmit reports it:
simple_api_client.test.ts(157,17): error TS2741: Property 'variables' is missing
No variables here.
Worth asking the author
In the CLI, only the workflow socket follows the setting. The API clients in cli_api_service.ts:224 and configuration_controller.ts:95 never receive it.
MCP servers and Snowplow telemetry still use the proxy. That may be intended, but it isn’t documented.
duo.proxy.mode has no documentation or validation, so a mistyped value quietly means inherit.
What was checked
All 303 tests in the six test files the branch touches pass, on Node.
Types check for lib_fetch, lib_config, src/common, src/node and packages/cli. lib_workflow_executor stopped on a config error, so its types are unchecked.
Direct WebSockets bypass the proxy on Node. On Bun the socket test timed out in both modes, so that is unknown.
Not run: the full test suite, the integration tests and the complete language server binary.
What the branch changes
With duo.proxy.mode: "direct", GitLab and Duo requests are meant to skip the editor’s proxy and keep custom certificates. The default, inherit, is meant to change nothing.
When it reads the setting
When an API client is created, api.ts:173
When it connects, api.ts:458
On each request, direct_connection_client.ts:97
On config changes and API reconfiguration, node_executor.ts:281

### On the page, the words new in this version, 390 s



### In the chat, 396 s

Don't merge this yet. On the standalone Bun binary, the branch stops people with custom certificate settings from signing in, even if they never use the new mode. The new `direct` mode also still goes through the proxy there, though both work on Node. I reproduced both faults on Bun 1.3.14.

The review is on the page: http://127.0.0.1:35423/…/?t=…

The page asks what to do with the branch today. I recommend fixing the crash and limiting `direct` mode to Node; if you pick that, I'll make the changes and leave them uncommitted. The page also covers three smaller faults and some questions for the author.

The 303 tests in the files this branch touches pass, but only on Node. The full test suite, the integration tests and the complete binary weren't run. Nothing in the repository has changed.
