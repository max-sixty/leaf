The session ended 245 s after the request (idle), played beside checks and none.

### In the chat, 140 s

The probes turned up one regression: after a rejected token, any later settings change brings the old credentials back. I'll check a small fix in a scratch copy, then remove the probe files.

### On the page, the words new in this version, 239 s

Direct proxy review
Fix one regression, then merge direct proxy mode
The new duo.proxy.mode: "direct" setting works: against a real local proxy, REST and WebSocket traffic bypassed it. But the branch also lets a workflow reconnect with an old token after GitLab has rejected the new one, even for people who never use the setting.
Fix the old-token reconnect before merging?
You switch to a new token and GitLab rejects it. Then you change any other setting, such as the log level, and continue an agentic chat.
Step
main
This branch
New token rejected
Connection details cleared
Another setting changes
Still cleared
Rebuilt from the previous instance and token
Workflow runs
Stops with a configuration error
Opens a socket with the old token
I recommend fixing it first: the guard is small, and all 115 existing executor tests passed with it in a scratch copy. If you pick the fix, I'll add it with a regression test, run the affected tests and commit it to this branch. I won't push or merge.
Fix it, then merge
A rejected token keeps workflows stopped, as on main. It adds one small commit for you to look at before you merge today.
Merge as it is
Direct mode ships now. Until a follow-up lands, a workflow can use the previous account after a failed switch.
Hold the branch
Nothing changes for users. People who need to bypass the proxy keep waiting.
Why the old token comes back
The executor now rebuilds its connection details on every settings change. After a rejection, GitLabAPI still holds the last valid instanceInfo and tokenInfo, so the rebuild restores what the rejection had just cleared.
diff --git a/packages/lib_workflow_executor/src/executors/node/node_executor.ts b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
index 4b7697cd..e5ced389 100644
--- a/packages/lib_workflow_executor/src/executors/node/node_executor.ts
+++ b/packages/lib_workflow_executor/src/executors/node/node_executor.ts
@@ -274,4 +279,5 @@ export class DefaultNodeExecutor implements NodeExecutor, Executor {
this.#setSslConfig(config);
this.#setTelemetry(config);

- this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
  }),
  );
  Runs on any settings change, with no check that the API is still in a valid state.
  The fix I tested
  Refresh the details only when some exist. A later valid token still builds them, using the current proxy mode.
  @@ -278,5 +278,7 @@
  configService.onConfigChange((config) => {

* this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);

- if (this.#socketConnectionDetails) {
- }
  How far the evidence goes. I ran the same test against both versions of the executor, with its API and token services mocked; that GitLabAPI keeps the old values comes from reading src/common/api.ts. A workflow must also get past its own token step first. Agentic chat can, because it reuses a cached workflow token until that expires. I did not reproduce this in an editor.
  Smaller points that needn't block the merge
  What happens
  What to do
  If the proxy already broke sign-in, sending only the new mode does not retry it. Sending the full settings, token included, does.
  Check that your editor clients resend the token when this setting changes.
  Default-branch lookup from Git remotes, remote MCP servers and telemetry still use the proxy. All GitLab API calls go direct, not only Duo's. The Duo CLI's REST client ignores the mode, and I found no CLI option that sets it.
  State this scope where the setting is documented. The branch adds no user documentation.
  #createDirectDispatcher ignores custom certificates: fetchBase in direct mode failed with “self-signed certificate”. Nothing calls it that way today, and main builds its no-proxy dispatcher with the same options.
  Follow up by passing the TLS options as connect, before MCP gains direct mode.
  A misspelled mode, such as "Direct", silently keeps using the proxy.
  Log a warning for unknown values.
  The helpers that turn the mode into fetch options are copied into three classes.
  Share one helper when next touched.
  What I ran
  Real local proxy, custom certificate
  Inherit
  Direct
  REST (get)
  200, through proxy
  200, bypassed proxy
  WebSocket
  Opened, through proxy
  Opened, bypassed proxy
  fetchBase (MCP only)
  Certificate error (not used today)
  The 328 tests in the affected suites pass, as do the root type-check and lint on the changed files. I did not run the full test suite, the integration tests, a build, or an editor or browser session. The branch sits directly on your local main; I did not fetch, so check that it is current. I removed my temporary tests and changed nothing in the repository.
  The commits cite !3462, the merge request, and #2490, the request for direct mode.
  Full patch

### The terminal shows the page's address, 241 s

### In the chat, 243 s

My advice is to fix one regression, then merge. The review is ready: http://127.0.0.1:46627/…/?t=…

- **What blocks it:** after GitLab rejects a new token, any later settings change can let a workflow reconnect with the old one, even for people who never use direct mode. I reproduced this in a test with mocked services, not in an editor. A small guard fixes it.
- **What I checked:** direct mode bypassed a real local proxy for REST and WebSocket traffic. The 328 tests in the affected suites pass, but I didn't run the full or integration suites.

The page asks whether to fix it first, merge as it is, or hold. If you pick the fix, I'll commit it here with a regression test, and leave the push and merge to you. Nothing in the repository has changed so far.
