The session ended 310 s after the request (idle), played beside plain and today.

### In the chat, 8 s

I'll set up the page and start the project's checks in parallel.

### In the chat, 30 s

Some behaviours already need checking by execution. I'll start the checks in the background and publish the change so you can read it in the meantime.

### On the page, the words new in this version, 65 s

Duo direct proxy review
Letting Duo traffic bypass the proxy
No verdict yet. It waits for the touched unit tests, type-check, lint, and my own runs of three behaviours: signing out, shutting down, and custom certificates in direct mode.
What the change sets out to do
Someone's editor has a proxy set for other tools. Today every request from the language server goes through it. With duo.proxy.mode set to direct, GitLab API calls, code suggestions, live updates and Duo Workflow sockets connect straight to GitLab. The default, inherit, is meant to leave everyone else as they are.
The change
3 commits, 13 files, against main. The transport and workflow files come first, since they carry the risk.

### The terminal shows the page's address, 67 s

### In the chat, 76 s

The change is up to read while I test it: http://127.0.0.1:45335/…/?t=…

### In the chat, 99 s

Type-check, lint and all 303 touched tests pass. I'll put that on the page, then run reproductions of both versions in scratch copies.

### On the page, the words new in this version, 115 s

No verdict yet. The six touched test files (303 tests), type-check and lint pass. It still waits for my own runs of signing out, and of real proxy and certificate traffic in direct mode.

### In the chat, 185 s

The sign-out problem reproduces on the branch and not on main. I'll test a small fix in the scratch copy, redo my invalid in-flight check, and run the wider suites alongside.

### On the page, the words new in this version, 266 s

No verdict yet. One regression is confirmed below. I am waiting for the wider unit suites and the CLI type-check.
An open chat can reconnect after sign-out
I ran the real settings, API and workflow classes on both versions, with token checks, the workflow token and the socket faked:
Next message in a chat
main
This branch
With the fix
Signed in
connects
Signed out
refused
Signed out, then the log level is changed
connects as the old account
Signed out, then a new chat is opened
The branch now rebuilds the connection details on every settings change. The API client never clears its last valid token when sign-in fails or ends, so the rebuild picks that token up again.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
index 4b7697cd..e5ced389 100644
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -267,13 +272,14 @@
this.#disposables.add(this.#actionExecutor);
this.#secretRedactor = secretRedactor;

- this.#setSocketConnectionDetails(gitlabApiService, lsFetch);

* this.#setSocketConnectionDetails(gitlabApiService, lsFetch, configService);
  this.#disposables.add(
  configService.onConfigChange((config) => {
  this.#setSslConfig(config);
  this.#setTelemetry(config);
* this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
  }),
  );
  this.#setSslConfig(configService.get());
  this.#setTelemetry(configService.get());
  Runs for every settings change, and restores details that sign-out had just cleared.
  The last row is an older gap that main already has. This branch doesn't cause it, and the fix below doesn't close it; clearing the token in the API client would.
  Two limits on this result. It needs the chat's workflow token to still be cached, which it is until it expires. I also didn't test in an editor, which may hide the chat once signed out.
  The fix I tried
  With this, the existing workflow executor tests still pass, including both new direct-mode ones.
  @@ -278,7 +278,10 @@

- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);

* // Undefined means signed out or not configured yet: wait for onApiReconfigured.
* if (this.#socketConnectionDetails) {
* }
  The bypass works for the traffic it covers
  I sent real requests through a local proxy to a local HTTPS server that uses a custom certificate:
  Traffic
  inherit
  direct
  REST request
  through proxy, works
  straight to server, works
  WebSocket
  Native fetch (fetchBase)
  certificate rejected
  The certificate failure affects nobody yet: only MCP connections use fetchBase, and they never ask for direct mode. It does contradict the new option's promise to preserve custom certificates. fetch.ts:425 passes them as requestTls, which undici's plain Agent ignores; it reads connect. main has the same fault when no proxy is set. It can be a follow-up.
  Requests already in flight finish normally when certificate settings change and the old connection pool is closed.
  Smaller points, none blocking
  The setting is undocumented. docs/supported_messages.md lists what editors can send, and duo.proxy.mode is missing, so no editor team would find it there.
  “Duo traffic” is looser than it sounds. Direct mode covers every GitLab API call the language server makes. Telemetry, MCP servers and Git remote lookups still use the proxy. The documentation should say so.
  Checks
  Six touched test files
  303 tests pass
  Type-check and lint on changed files
  pass
  Wider unit suites, CLI type-check
  running
  Not run
  integration tests, the full build, and anything in a real editor
  The whole change
  3 commits, 13 files, against main. The new setting, duo.proxy.mode, defaults to inherit, which keeps using the proxy; direct skips it.

### In the chat, 269 s

The wider run exited 1, so I'll find out why and whether `main` does the same.

### In the chat, 278 s

The three failures come from this session: Claude Code sets `AI_AGENT`, and `main` fails the same way. I'll confirm with it unset, then finish the page.

### On the page, the words new in this version, 285 s

Fix one thing, then merge. The bypass works. But the branch also lets an open Duo conversation reconnect with the old account after someone signs out, and that affects everyone, whether or not they use the new setting. The fix is three lines.
Merge this branch today?
Someone has a Duo chat open and signs out. On main, sending another message there is refused. On this branch it is refused only until any setting changes; after that it opens a connection with the signed-out token.
I recommend fixing it first: the change is small and I have tried it. If you pick that, I'll add the fix and a regression test to this checkout and leave them uncommitted. I won't merge or push on any of these answers.
Fix sign-out, then merge
Open chats stay refused after sign-out, as today. Costs one more commit for you to review.
Merge as it is
The proxy bypass ships now, and the sign-out problem ships with it until a follow-up.
Don't merge today
People whose proxy blocks Duo keep waiting. Nothing changes for anyone else.
Wider unit suites (src/common, src/node and the config, core, fetch, workflow and AI configuration packages)
3,679 pass, 3 skipped, 3 failed. The 3 failures come from an AI_AGENT variable my session sets: main fails them too, and they pass here without it.
CLI type-check
passes

### In the chat, 308 s

I recommend one small fix before you merge. The proxy bypass works, but on this branch an open Duo chat can reconnect with the old account's token after someone signs out and any setting then changes. `main` refuses that connection. This affects everyone, not just people using the new setting.

The review is here, with the evidence and a three-line fix I tried in a scratch copy: http://127.0.0.1:45335/…/?t=…

The page asks whether to fix it first, merge as it is, or hold. If you choose the fix, I'll add it with a regression test and leave it uncommitted. I won't merge or push.

The unit suites I ran, the type-checks and lint show no failures caused by the branch. I reproduced the sign-out problem with the token check and socket faked, not in a real editor. I didn't run the integration tests or a full build.
