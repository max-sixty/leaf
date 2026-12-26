The session ended 474 s after the request (idle), played beside half and today and plain.

### In the chat, 86 s

The branch's own six test files pass (303 tests). I'll put the change on the page now, then test my suspicions.

### The terminal shows the page's address, 109 s



### In the chat, 132 s

Early version, no verdict yet: http://127.0.0.1:35109/…/?t=…

### In the chat, 180 s

The "type check" finished in 0.24 s, too fast to have checked anything. I'll look into that and fix the probe copies.

### In the chat, 186 s

The root `tsc` command the commits cite covers zero files, so types haven't been checked at all. I'll run it for each project.

### In the chat, 241 s

Two real leads. The branch throws under Bun, which the Duo CLI runs on, and it adds a type error. I'll confirm both against `main`.

### In the chat, 325 s

Both are confirmed against `main`. Next question: does the Bun error reach a real CLI user? I'll run the actual CLI from both trees, and put the findings on the page in the same step.

### In the chat, 344 s

The compiled binary has the same gap. The CLI needs its build-time constants defined, so I'm rerunning with those.

### In the chat, 383 s

The branch stops the real CLI from starting when certificate checks are off; `main` starts fine. Before giving a verdict, I'll try small fixes in the throwaway copy.

### In the chat, 451 s

The branch adds a second type error, also in a test file. I'll correct the page and fix the patch header.

### In the chat, 472 s

Don't merge this version. It breaks two things that work on `main`, even for people who never turn on direct mode:

- **CLI startup:** the Duo CLI no longer starts on Bun when certificate checks are off.
- **Old token after sign-out:** if a user signs out and then changes any setting, Duo Workflow can connect with the token they signed out of.

The review is here: http://127.0.0.1:35109/…/?t=…

Both fixes are small and worked in a throwaway copy, so merging today is still possible. The page asks whether to fix the bugs here first (my recommendation), send the branch back to the author, or merge it as it is. If you choose the fix, I'll make it with tests and leave it uncommitted. Your branch is unchanged so far.

Direct mode itself did skip a real local proxy on Node. I didn't run the full test suite, the end-to-end network tests that need real GitLab, or a real editor.

### On the page at the end, with every disclosure open

(This page stood in the checkout, which the rig doesn't keep, so only its end is here, without the diffs it shows.)

Don’t merge today’s version of direct proxy mode

The feature works in the Node language server, but the branch breaks two things that work on main, for people who never turn it on. The Duo CLI can no longer start with certificate checks off, and Duo Workflow can connect with a token the user has signed out of. Both fixes are small. I tried them in a throwaway copy and both failures went away.

What should happen to this branch?

I recommend fixing it first. If you pick that, I’ll make the edits here with a test for each bug and leave them uncommitted for you to read. If you pick sending it back, I’ll write the review comments here for you to post. I won’t merge, push or post anything.

Merge it as it is

Direct mode ships today. CLI users with NODE_TLS_REJECT_UNAUTHORIZED=0 can’t start the Bun build until a follow-up lands.

Fix the two bugs here first

The code change is a few lines in two files, plus tests. You could still merge today, once your CI passes.

Send it back to the author

The author makes the fixes, so the timing is theirs. Nothing changes on this branch.

1. The Duo CLI doesn’t start with certificate checks off

Someone behind a company proxy runs duo with NODE_TLS_REJECT_UNAUTHORIZED=0, which the repo’s own network tests cover as a supported setup. On this branch it exits during startup:

GitLab Duo CLI initialization failed
TypeError: oldDirectDispatcher?.close is not a function

The CLI binary runs on Bun, whose built-in undici has no close() on its Agent. The new line calls it whenever certificate settings change. The proxy setting doesn’t matter.

packages/lib_fetch/src/node/
fetch.ts
1 note
+4 −1
Throws under Bun. The .catch can’t help, because the call itself fails. destroy() has the same problem, but only integration tests call it.
Certificate checks off	API starts	Exits with the error	API starts
Certificate checks on (default)	API starts	API starts	Not rerun

I ran the CLI from source. A small compiled Bun binary also lacks close(), so the shipped one should fail the same way. The unit tests miss this because they run fetch.ts on Node.

2. A settings change after sign-out brings the old token back

Someone signs out, then changes any setting, such as open-tabs context. Before, Duo Workflow refused to connect until they signed in again. Now it can open a socket with the token they signed out of.

Sign-out clears the executor’s connection details, but the API service keeps its last valid token. The new line rebuilds the details from that service on every settings change.

packages/lib_workflow_executor/src/executors/node/
node_executor.ts
1 note
+14 −18
Runs on every settings change, including after sign-out.
Step	main	This branch	With the fix
Signed out, start a workflow	Refused	Refused	Refused
Then change a setting, start a workflow	Refused	Opens a socket with the old token	Refused

This used the real config, API and executor classes, with the network and the workflow token faked. In practice it needs a workflow token still in the cache, which chats share until it expires. Without one, the start fails earlier. If the server has revoked the old token, it should reject the connection.

Smaller points, none of which block the merge
The branch adds two type errors, both in tests: simple_api_client.test.ts line 157 leaves out variables, and the API reconfiguration test in node_executor.test.ts passes a config that its mock doesn’t accept. The commits say tsc -p tsconfig.json --noEmit passed, but that config lists no files, so it checks nothing. The fix below covers the first; if you pick the fix, I’ll do both.
In direct mode, telemetry, MCP servers and the lookup of a public Git remote still use the proxy. That fits the commit’s “scoped” wording, but a user who sets “direct” may not expect it.
Nothing in docs/ mentions duo.proxy.mode, and a misspelt value silently means “inherit”.
What I checked
Direct mode against a real local proxy, on Node	API requests and WebSockets skipped the proxy and still trusted a custom certificate authority. By default both used the proxy.
Tests	The six test files the branch changes pass (303 tests), as do the suites around them (1,042, with some overlap) and the CLI’s API and startup tests (57).
Lint, format, types	Lint and format pass. Types pass in five of the seven projects checked. lib_core has one new error. The workflow executor has 17, of which 16 are also on main.
Not run	The full test suite, the network end-to-end tests (they need real GitLab) and a real editor.
The fix I tried

With this applied to a throwaway copy, both failures are gone, 349 nearby tests pass, and lib_core and lib_fetch type-check. Your branch is unchanged.

3 files
packages/lib_fetch/src/node/
fetch.ts
+4 −3
packages/lib_workflow_executor/src/executors/node/
node_executor.ts
+4 −1
packages/lib_core/src/gitlab_api/
simple_api_client.test.ts
+1 −0
