The session ended 578 s after the request (idle), played beside today and plain and half.

### In the chat, 18 s

The change has three commits, adding an opt-in `duo.proxy.mode: direct`. I'll start the project checks now, trace the callers the diff doesn't touch, and get the page set up.

### In the chat, 36 s

Type-check is clean. I'll put the change up now, with no verdict yet, then dig in.

### On the page, the words new in this version, 63 s

Duo direct proxy review
Should the Duo direct-proxy branch merge?
No verdict yet. Someone behind a corporate proxy that breaks Duo can set duo.proxy.mode to direct, and Duo's requests are meant to skip the proxy while keeping custom certificates. Unset, everything should behave as it does today.
What the verdict waits for
Type-check and build of all packages
Passed
Unit tests of the changed files
Running
Whether every Duo request follows the setting
Reading
Whether anything changes with the setting unset
The whole patch
Three commits, 13 files. Start with packages/lib_fetch/src/node/fetch.ts, which chooses the route, then node_executor.ts, which carries it to workflows.

### The terminal shows the page's address, 66 s



### In the chat, 84 s

The review is open, no verdict yet: http://127.0.0.1:39461/…/?t=…

### In the chat, 170 s

The network behaviour holds up. The sign-out probe points to a regression, so I'll confirm it against main's executor and check that it's reachable.

### In the chat, 212 s

The executor regression is confirmed. One gate is left between it and a user: whether the model lookup fails first when signed out. Clean up the probes and check.

### In the chat, 247 s

Executors live per conversation (30 minutes idle), so the regression is real but narrow. I'll run the full unit suite in shards while I write up the verdict.

### On the page, the words new in this version, 272 s

Fix one line, then merge the Duo direct-proxy branch
Someone behind a corporate proxy that breaks Duo sets duo.proxy.mode to direct, and Duo's requests skip the proxy. That works. But the branch also lets an open Duo chat reconnect with the old token after the user signs out, even for people who never touch the new setting.
How should this branch go in?
I recommend the fix first: it is one condition, and the executor's 115 existing tests pass with it. If you choose it, I'll make the change with a regression test on review and leave it uncommitted for you to look at. The other two choices start no work on the code.
Merge as it is
Direct mode ships today. The sign-out problem ships with it and needs a follow-up.
Fix the sign-out problem, then merge
Direct mode can still ship today, and signed-out chats stay disconnected as they do on main. You have one more small diff to read.
Hold the branch
Nothing changes for users. People with a broken proxy keep waiting for direct mode.
An open chat can reconnect with the old token after sign-out
A user signs out, then changes any setting in the editor. If a message is sent in a chat used within the last 30 minutes, the language server opens a workflow connection with the token they signed out of. On main it refuses with an “invalid API configuration” error.
Sign out, change a setting, run the workflow
main
This branch
With the fix
Connections opened
0
1, with the old token
Sign-out clears the executor's connection details, but the API service keeps the last valid token. The branch's new settings listener rebuilds the details from that kept token.
Runs on every settings change, in either proxy mode. The fix is to call it only when this.#socketConnectionDetails is still set.Both values survive sign-out, so this check passes when it shouldn't.
How likely it is. Narrow. The chat must already be open, its cached workflow token must not have expired, and the chat window is told the user is signed out, which may stop them sending. I ran the executor and the API service separately in tests; I did not reproduce it in an editor.
Direct mode skips the proxy and keeps custom certificates
I ran the real fetch code against a local HTTPS server with its own certificate authority, with a proxy that counted connections.
Request
Setting unset
direct
GitLab API and code suggestions (fetch)
200, through the proxy
200, not through the proxy
Live updates and workflows (WebSocket)
Opens, through the proxy
Opens, not through the proxy
fetchBase, used only for MCP servers
Certificate rejected; nothing uses this today
Smaller points that needn't block the merge
fetchBase loses the custom certificate in direct mode. The comment on LsFetchOptions promises otherwise. No caller passes direct to it yet. The cause predates the branch: undici's plain Agent ignores requestTls, so MCP servers behind a private authority already fail when no proxy is set.
Some traffic still uses the proxy in direct mode: telemetry, MCP servers and the lookup of a git remote's default branch. The Duo CLI's API requests don't read the setting either, and the CLI has no way to set it. This fits the commit message, which limits the change to GitLab and Duo traffic from the language server.
The setting is undocumented and unchecked. docs/supported_messages.md doesn't list it, and a misspelt value such as Direct silently keeps the proxy.
What I checked
Build and type-check, all packages
Passed (from the build cache)
ESLint and Prettier on the 13 changed files
Unit tests around the change
1,142 passed
Full unit suite (excludes the CLI and webviews)
Merge into main
No conflicts
Integration and CLI tests, a real GitLab server, a real editor
Not run

### In the chat, 338 s

The findings and my recommendation are on the page: http://127.0.0.1:39461/…/?t=…

The full unit suite is still running. I'll add its result and confirm the recommendation when it finishes, so hold the merge decision until then.

### On the page, the words new in this version, 352 s

The full unit suite is still running, so hold this decision until its result is in. So far I recommend the fix first: it is one condition, and the executor's 115 existing tests pass with it. If you choose it, I'll make the change with a regression test on review and leave it uncommitted for you to look at. The other two choices start no work on the code.

### In the chat, 554 s

Three failures are in a file this branch doesn't touch. I'll check the cause before writing them off.

### In the chat, 562 s

The cause is my shell: Claude Code sets `AI_AGENT`, and the file passes without it. I'll finalize the page.

### On the page, the words new in this version, 565 s

6,842 passed. 3 others failed only because my shell sets AI_AGENT; that file passes without it

### In the chat, 577 s

The review is finished, and I recommend fixing one line and then merging: http://127.0.0.1:39461/…/?t=…

- **What works:** in a test with a real local proxy, direct mode skipped the proxy and kept custom certificates. With the setting unset, requests still went through the proxy.
- **What to fix:** an open Duo chat can reconnect with the old token after the user signs out and then changes any setting. This can happen even if they never use direct mode. It's a narrow case that I reproduced in component tests, not in an editor.
- **Tests:** the unit tests pass, apart from three failures caused by my shell's environment; that file passes without the variable. I didn't run the integration or CLI tests, or try it against a real GitLab server.

**Your decision:** the page asks whether to fix then merge, merge as it is, or hold. If you pick the fix, I'll make it with a regression test and leave it uncommitted for you to check. Nothing in the repository has changed so far.
