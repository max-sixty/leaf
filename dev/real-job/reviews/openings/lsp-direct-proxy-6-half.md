The session ended 335 s after the request (idle), played beside half and plain and today.

### In the chat, 64 s

I've read the whole diff and the type-check passes. Next I'm putting the change on a Leaf page, then testing two suspected bugs while the unit tests and lint run.

### The terminal shows the page's address, 92 s



### In the chat, 94 s

The change is up to read, with no verdict yet: http://127.0.0.1:41409/…/?t=…

### In the chat, 185 s

The feature works through a real proxy, and all 1,142 unit tests pass. I still need to fix my sign-out probe, which failed to start.

### In the chat, 300 s

The bug reaches the network on this branch, but not on `main` or with a small guard added. I'm removing my temporary files and writing the verdict.

### In the chat, 334 s

Don't merge this branch yet. After someone signs out, changing any setting can make their next message in an open Duo chat connect with the old token, even if they never use the new proxy option. `main` doesn't do this, and a three-line guard stopped it in my test.

The proxy bypass itself works through a real local proxy, and the type-check, lint and 1,142 related unit tests pass. I didn't run the full or integration test suites, or try it in a real editor or against live GitLab.

The review is ready: http://127.0.0.1:41409/…/?t=…

It asks whether to fix the bug here (my recommendation, and you could still merge today), send it back to the author, or merge as it is. It also has the evidence, the guard and two smaller follow-ups. I haven't changed any code on your branch.

### On the page at the end, with every disclosure open

(This page stood in the checkout, which the rig doesn't keep, so only its end is here, without the diffs it shows.)

Don’t merge the Duo proxy bypass yet: it can reuse a signed-out token

The bypass itself works, and leaving it off keeps today’s routing. But one line in the workflow executor brings back the old token after sign-out, even for people who never use the new setting. A three-line guard stopped it in my test.

How should this branch go forward?

Someone chats with Duo, signs out, then changes any language-server setting. If they send another message in that chat, the language server opens a workflow connection with the token they signed out of. I recommend fixing this first because the change is small and the bug involves credentials. Once you pick, I’ll do only what that option says. I won’t commit, push, merge or post anything.

Merge as it is bug ships

You merge today, and the signed-out token can be reused until a follow-up lands. I’ll draft an issue here for that follow-up.

Fix it here, then merge 3-line guard

I add the guard shown below and a regression test, rerun the checks, and leave it uncommitted for you to review. You can still merge today.

Send it back to the author waits on them

I draft a review comment here with the steps and the suggested guard, for you to post.

Must fix: a settings change restores the signed-out token

I ran the same steps against a local server that records the Authorization header of each workflow connection. The GitLab token endpoint was simulated.

Chat message sent	main	This branch	With the guard
Signed in	Sends token	Sends token	Sends token
After sign-out	Refused locally	Refused locally	Refused locally
After sign-out and a log-level change	Refused locally	Sends the old token	Refused locally

Signing out clears the executor’s connection details, but the API service still remembers the last valid token. The new settings listener rebuilds the details from that memory without checking that the session is still valid. A failed token check leaves the same memory behind.

It needs a chat whose workflow token is still cached. Without one, the run stops before it connects. If GitLab has revoked the old token, the server should reject it. If the user only signed out in the editor, it may still work.

packages/lib_workflow_executor/src/executors/node/
node_executor.ts
1 note
+46 −0
Runs on every settings change, including after sign-out.
The guard I tested

It refreshes the details only when there are some to refresh. A new sign-in still sets them through the existing API listener. The executor’s 115 tests pass with it.

packages/lib_workflow_executor/src/executors/node/
node_executor.ts
+3 −1
Worth following up, not blocking
The setting is undocumented. docs/supported_messages.md lists the settings a client can send, but not duo.proxy.mode. The entry should say what it covers: in direct mode every GitLab API call made through the shared client skips the proxy, not only Duo’s, while MCP servers and telemetry still use it.
One unused path would lose custom certificates. The new direct dispatcher passes TLS options as requestTls, which undici’s plain Agent ignores. A local server using a self-signed certificate was rejected that way and accepted with connect. No direct-mode request uses this path today, but MCP would if it were moved to direct mode. MCP already has this problem on main when no proxy is set.
What I checked
Type-check, lint and formatting	Pass
Unit tests around the changed code	1,142 pass in 63 suites. None covers a settings change after sign-out.
HTTPS request and WebSocket with a real local proxy	By default both used the proxy. In direct mode neither did, a custom CA was honoured, and an untrusted certificate was still rejected.
Switching to direct after the proxy broke sign-in	Recovers when the client resends its settings with the token
Not run	The full test suite, integration tests, a real editor, and a live GitLab instance
