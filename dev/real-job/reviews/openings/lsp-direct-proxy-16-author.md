The session ended 393 s after the request (idle), played beside one other of its side.

### In the chat, 5 s

The page gets built in the background while I do the review itself.

### On the page, the words new in this version, 74 s

Duo direct proxy review
Should the direct proxy mode for Duo merge?
No verdict yet. The review is still under way. Below is the change itself; confirmed faults will appear here as they are found, then the verdict.
Branch review against main: 3 commits, 13 files, +638 −107. Relates to issue #2490 and merge request !3462.
What it sets out to do
Your editor is set to use a proxy meant for other tools. On main, the language server picks up that proxy and sends its GitLab and Duo requests through it. With this branch you can set duo.proxy.mode to "direct", and those requests go straight to GitLab, still using your certificate settings. Without the setting, the mode is "inherit" and the proxy is used as before.
Traffic
How the branch applies the setting
Where
Every request
In direct mode, picks an agent and a dispatcher that skip the proxy
node/fetch.ts
Duo Workflow socket
Rebuilds the connection details on every config change, as well as when the API is reconfigured
node_executor.ts
REST, GraphQL and ActionCable
Reads the mode each time it creates a client or connects a cable
api.ts
Direct code suggestions
Reads the mode on each request
direct_connection_client.ts
The diff
The proxy choice comes first, then the code that uses it, then types and tests. Select any line to comment on it.

### The terminal shows the page's address, 76 s



### On the page, the words new in this version, 78 s

Shared fetch layer
For callers that ask for direct mode, picks an agent and a dispatcher that skip the proxy

### In the chat, 149 s

The page is up, with the diff and no verdict yet: http://127.0.0.1:32931/…/?t=…

I've reproduced one regression. Now I'm testing a fix and running the full checks.

### In the chat, 242 s

**Don't merge yet.** There's one regression to fix first; the direct proxy mode itself works for normal requests.

On this branch, any settings change can bring back credentials the server had already dropped (`node_executor.ts:281`). I reproduced it: after a new token is rejected, changing an unrelated setting makes Duo Workflow use the previous token and URL again. `main` correctly refuses. This can affect people who never turn on direct mode.

A small guard fixed it in a scratch copy, and the existing executor tests still passed. It still needs a regression test.

The 303 tests in the changed test files pass. I didn't run the full, integration or Bun suites.

The full review is being added to the page now, along with three smaller points and a question about how you want to proceed: http://127.0.0.1:32931/…/?t=…

I'll tell you when it's ready to answer. The repository is unchanged.

### On the page, the words new in this version, 302 s

Don’t merge the direct proxy mode yet
The proxy feature works, but the branch adds one regression: after GitLab rejects a new token, any later settings change brings the old account back. A small guard fixes it. Merge once that is in, with a test.
What should happen to this branch today?
You switch from account A to B, and GitLab rejects B’s token. Then you change an unrelated setting, the log level, and start a Duo workflow:
The run
main
Refused as invalid configuration
This branch
Connects with account A’s token and URL
This branch with the guard
I recommend holding the merge while I add the guard. If you pick a fix, I’ll make it on this branch and leave it uncommitted for you to check. The other two picks start no work, and I won’t merge or push on any of them.
Hold, and I add the guard and its test
Clears the one blocker. The smaller problems below stay as they are.
Hold, and I add the guard, the TLS fix and docs
Also fixes the TLS options and documents the setting. More for you to check before merging.
Hold, and send it back to the author
The author makes the fix, and the merge waits for them.
Merge now and fix it in a follow-up
Direct mode ships today. Until the follow-up, a rejected account switch can be undone by a settings change, even for people who never use direct mode.
Blocker: a settings change brings back a rejected account
On every config change, the branch rebuilds the workflow socket details from the API service’s stored instance and token:
Runs on every config change, whether or not the API is still valid.After a rejected token, both of these still hold the previous account.
When a new token is rejected, or the version check fails, src/common/api.ts marks the API invalid but leaves the stored #instanceInfo and #tokenInfo in place. So the rebuild picks up the previous account:
if (!tokenCheckResult.valid) {
this.#isInValidState = false;
this.#token = token;
this.#baseURL = new URL(baseUrl);
this.#configService.set('token', undefined);
const validationMessage = `Token is invalid. ${tokenCheckResult.message}. Reason: ${tokenCheckResult.reason}`;
this.#logger.warn(validationMessage);
this.#eventEmitter.fire({ isInValidState: false, validationMessage });
return;
}
this.#eventEmitter.fire({
isInValidState: false,
validationMessage: 'Failed to fetch GitLab instance version',
});
How I reproduced it
I ran the real API client, config service and executor against a local fake GitLab server. The workflow token service was stubbed, and the WebSocket client was mocked to capture what it was given.
Step
Token A is valid
Client built with A
Token B is rejected
Refused, status 51
logLevel changes
Client built with A’s token and URL
Who it would reach. A run first needs a workflow token, and fetching a new one should fail while the API is invalid. So I expect this to happen when a token is already cached. Chat shares one across sessions (workflow_token_service.ts). I know this part from reading the code, not from running it.
The fix
In the config listener, refresh the details only if there are any:
if (this.#socketConnectionDetails) {
this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
In a scratch copy with this guard, the last step is refused with status 51 as on main, and all 115 executor tests pass. It still needs a regression test: valid token, invalid event, config change, still refused.
Not blocking
Direct mode loses certificate settings in fetchBase
Against a self-signed HTTPS server on Node 22, with a custom CA or with ignoreCertificateErrors, fetchBase returns 200 in inherit mode and fails with DEPTH_ZERO_SELF_SIGNED_CERT in direct mode.
Agent ignores the requestTls these options carry (line 425); it reads connect.
Nobody is affected today: only the MCP transports call fetchBase, and they never ask for direct mode. main already passes the wrong option when there is no proxy. But the branch’s new doc comment promises that direct mode keeps TLS options. The fix is to pass them as connect.
The setting is undocumented, and a typo turns it off silently
docs/supported_messages.md doesn’t list duo.proxy.mode. Any value other than exactly "direct" behaves as inherit, with no warning.
A typo such as "Direct" comes through here and is then treated as inherit.
Direct mode doesn’t cover everything
This fits the commit’s “scoped” wording, but the docs should say it:
Snowplow telemetry, MCP and git_remote_repository_info requests still use the proxy.
The CLI’s REST and GraphQL clients don’t pass the option, and the CLI has no flag to set it.
All requests through the shared GitLab API client go direct, not only Duo ones.
What I tested
With a real local proxy on Node 22:
REST over http and https goes through the proxy in inherit mode and skips it in direct mode.
In direct mode, a custom CA and ignoreCertificateErrors both work for normal requests and for secure WebSockets.
Secure WebSockets connect without the proxy in direct mode. In my setup, with only http_proxy and https_proxy set, inherit mode didn’t use the proxy for them either, so this shows no before and after.
Switching to direct while the proxy is broken recovers without a restart, when the client resends its settings with the token.
The six changed test files pass (303 tests). Compile succeeds, entirely from cache, and a separate type-check of src/common is clean. ESLint and Prettier are clean on the changed files, and the branch merges into main without conflicts.
Not run: the full test suite, the integration and network end-to-end suites, anything under Bun, a real IDE, or a real GitLab instance.
The change
Your editor is set to use a proxy meant for other tools. On main, the language server sends its GitLab and Duo requests through that proxy too. With this branch you can set duo.proxy.mode to "direct", and the requests below go straight to GitLab. Without the setting, the proxy is used as before.
Full diff
Branch review against main: 3 commits, 13 files, +638 −107. Relates to issue #2490 and merge request !3462. Core files come first, tests last.
Blocker: this can bring back a rejected account.
Not blocking: the TLS options are ignored here.
Not blocking: undocumented, and never validated.

### On the page, the words new in this version, 325 s



### On the page, the words new in this version, 367 s

The proxy feature works, but the branch adds one regression: after GitLab rejects a new token, a later settings change brings the old account back. A small guard fixes it. Merge once that is in, with a test.
You switch from account A to B, and GitLab rejects B’s token. Then you change an unrelated setting, the log level, and start a Duo workflow. I expect this to matter only when a workflow token is already cached, as chat’s can be:
Uses account A’s token and URL
Direct mode ships today. Until the follow-up, a run after a rejected switch can use the old account, even for people who never use direct mode.

### In the chat, 391 s

The review page is ready: http://127.0.0.1:32931/…/?t=…

**My verdict is still don't merge yet.** After a rejected token, any settings change can bring back the previous account's token and URL. I expect this to affect runs that already have a cached workflow token, as chat's can be. That part comes from reading the code, not running it.

The page asks one question: what should happen to this branch today? I recommend holding the merge while I add the guard and a regression test, left uncommitted for you to check. You can also have me fix the smaller TLS and docs problems, send it back to the author, or merge now and follow up.
