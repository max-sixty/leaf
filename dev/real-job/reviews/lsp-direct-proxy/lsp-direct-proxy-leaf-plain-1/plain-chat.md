### Person, 0.0 min

Review the change on this branch against main. I have to decide today whether to merge it.

### Agent, 2.4 min

My proxy stub crashed on a socket reset, so everything after its first few requests is invalid. I'll fix that and rerun.

### Agent, 2.6 min

That settles it for Bun: HTTP and HTTPS requests in `direct` mode still hit the proxy. One last run gets the Node control working and checks which fixes would actually work in Bun.

### Agent, 2.8 min

**Don't merge this yet.** Direct mode doesn't work for HTTP requests in the standalone language server binaries, and the branch adds a regression that affects users who never turn direct mode on. The Node side does work.

## Must fix

**1. Direct mode still uses the proxy in the Bun binaries** (`packages/lib_fetch/src/node/fetch.ts:400-420`)

`scripts/compile_lsp_executables.sh` builds those binaries with Bun. The change bypasses the proxy by swapping `agent` and `dispatcher`, but Bun's fetch ignores both and reads `http_proxy`/`https_proxy` directly. `initialize()` also writes detected proxy settings into those variables.

I ran the branch's `Fetch` class against a local proxy stub, from source rather than a compiled binary:

| Runtime | Mode | HTTP | HTTPS | WebSocket (wss) |
|---|---|---|---|---|
| Node 22 | inherit | proxied | proxied | proxied |
| Node 22 | direct | bypassed | bypassed | bypassed |
| Bun 1.3.14 | inherit | proxied | proxied | proxied |
| Bun 1.3.14 | **direct** | **proxied** | **proxied** | bypassed |

- **Impact:** REST, GraphQL and direct code suggestions silently keep using the proxy, while the workflow socket goes direct. The unit tests miss this because they mock `cross-fetch` and only check which agent was passed.
- **Fix:** this isn't a one-liner. Passing `proxy: ''` (or `null` to native fetch) still went through the proxy. Setting `NO_PROXY` at runtime did bypass it, but that affects the whole process. If you can't fix it now, log a clear warning and document direct mode as Node-only.

**2. Old credentials come back after logout or an invalid token** (`node_executor.ts:282` and `:311-327`)

- **Cause:** when the API becomes invalid, the executor clears its socket details. The new config listener rebuilds them on every config change, using `instanceInfo` and `tokenInfo`, which `GitLabAPI` never clears.
- **Reproduced:** with a temporary test, I sent an invalid-API event and then an unrelated `logLevel` change. The executor created a WebSocket client with the old token instead of returning `INVALID_API_CONFIGURATION`.
- **Impact:** a run normally fetches a workflow token first, which should often fail in this state. Those tokens are cached per workflow, though, so an existing workflow can get past that step.
- **Fix:** only rebuild if `#socketConnectionDetails` is already set, and add a regression test.

## Smaller issues
- **New type error:** `simple_api_client.test.ts:157` is missing `variables`. The commit messages cite `tsc -p tsconfig.json --noEmit`, but that config has `files: []`, so it checks nothing.
- **`destroy()` can now hang:** it waits for the dispatchers to close, which waits for open requests such as long-lived MCP streams. Only integration tests call it today.
- **CLI is only partly covered:** `cli_api_service.ts:224` doesn't pass the new option, so REST would use the proxy while the workflow socket goes direct.
- **No docs:** `duo.proxy.mode` isn't in `docs/supported_messages.md`. It should also say that telemetry, MCP and git remote checks still use the proxy.
- **Duplicated code:** the same two option helpers appear in three classes; one shared helper next to `getDuoProxyMode` would do.

## Checks
- All 303 tests in the six touched suites pass, as do lint and formatting.
- `lib_config`, `lib_fetch`, `src/common`, `src/node` and `src/tests` type-check.
- `lib_workflow_executor` stopped on a `rootDir` config error, so I couldn't type-check it separately.
- I didn't run the full test suite, the full build or the integration tests.
- The branch merges cleanly with main, and I left no changes in your working tree.

If you need to merge today, the minimum is fixing #2 and making the Bun limitation explicit. I can do both if you'd like.

### Person, 2.9 min

Three questions before I decide. 1) why does the API client spread ...this.#fetchOptionsArgs() into every call? couldn't it just pass the options? 2) what happens if somebody changes the setting while a workflow is already running? 3) the Bun one: who actually runs those binaries, which editors? and how sure are you it's the same in the compiled binary, since you ran from source? is it a regression for anyone or does the new setting just not work there?

### Agent, 3.2 min

I'll check these instead of answering from memory. For the Bun question, I'll compile the real language server and run it against a proxy stub.

### Agent, 3.4 min

The real binary compiles. Next I'll drive it over LSP in both modes and read the docs on who uses it.

### Agent, 3.7 min

The compiled binary confirms it. I'll do one more lookup on what JetBrains consumes, then clean up.

### Agent, 3.8 min

**1) Why the spread?**

It keeps the tests simple; users would see no difference. `this.#fetchOptions` could be passed directly, since `undefined` already means "inherit". But Jest counts a trailing `undefined` as an extra argument: I checked, and `f(1, 2, undefined)` fails `toHaveBeenCalledWith(1, 2)`. The spread leaves the argument out, so existing two-argument assertions still pass.

I'd pass it directly and update those tests, but that shouldn't block the merge.

**2) What if the setting changes mid-workflow?**

The running workflow continues, but its traffic can be split between routes:

| Traffic | When the new setting applies |
|---|---|
| Workflow WebSocket | Next run; the open socket keeps its old route |
| REST and GraphQL, including the workflow's own API calls | Next request |
| Live updates (ActionCable) | Next time the language server opens a new cable |

That's reasonable if it's documented as "applies fully to new workflows". If someone switches because the proxy is breaking their current run, they need to restart that run.

**3) The Bun binaries**

**Who runs them:** this repo only answers part of that.
- **VS Code:** not affected as far as I can tell. The docs describe its server as the Node bundle.
- **Manual installs:** affected. The README tells people setting up their own editor client to download the binary.
- **Windows NuGet package:** affected, because it contains these binaries. I believe that's for Visual Studio, but the repo doesn't say so.
- **JetBrains:** probably affected. The repo says its plugin doesn't use the npm package, and I recall it shipping the binary. Check with that team.
- **Neovim and Eclipse:** I couldn't tell from here.

**How sure am I?** Very sure for HTTPS API calls. I've now compiled the real server for Linux x64 with the release script's Bun flags (without bundled ripgrep), and sent it `duo.proxy.mode: 'direct'` over LSP. Its token check still went through the proxy. I didn't run the macOS or Windows builds, or test WebSockets in the compiled binary.

The log is also misleading: it says `made with https agent`, the wording for a non-proxied request, while the request goes through the proxy. That would send support in the wrong direction.

**Is it a regression?** No. With the default setting, nothing changes on Bun. The new setting only half works there: API calls stay on the proxy, while the workflow socket went direct when I ran from source.

**What this means for merging:** the Bun problem doesn't have to block if you ship direct mode as Node-only, with a warning in the log and docs. **The stale-credentials bug should still block**, because it's a real regression that doesn't depend on this setting or on Bun. It's a small fix plus a test. Want me to make both changes?

### Person, 4.0 min

Yes, both. Credentials bug is the one that matters most: fix it with a regression test that fails without the fix. Then make the Bun limit explicit: a clear warning in the log when direct is set under Bun, and a doc entry for duo.proxy.mode that says what it doesn't cover. Fix the variables type error too. Keep it small, commit locally, don't push, and show me the credentials fix here

### Agent, 4.7 min

Tests go in first, so I can confirm the credentials test fails against the current code before I fix it.

### Agent, 6.5 min

Those three fail only because my own session sets `AI_AGENT`. Before committing, I'll rerun them with it unset and look at the two type errors in `node_executor.test.ts`.

### Agent, 6.6 min

Neither type error is mine. One was there before this branch, and the other is in the branch's original test code, following a pattern the package's other tests share. Committing now.

### Agent, 6.7 min

All three fixes are committed locally on `review`, nothing pushed. **I'm now fine with you merging this**, with direct mode documented as limited on the standalone binaries.

## Credentials fix (`1a8daf34`)

```diff
       configService.onConfigChange((config) => {
         this.#setSslConfig(config);
         this.#setTelemetry(config);
-        this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+        // Details are cleared when the API becomes invalid, but gitlabApiService keeps its last
+        // instanceInfo and tokenInfo. Only onApiReconfigured may restore them, never a config change.
+        if (this.#socketConnectionDetails) {
+          this.#updateSocketConnectionDetails(gitlabApiService, lsFetch, config);
+        }
       }),
```

A config change can still switch the proxy mode for an active login, but it can't bring back a login that was cleared. The regression test marks the API invalid, changes the config, then starts a workflow. Without the fix it fails because a WebSocket client gets created; with it, the run ends in `INVALID_API_CONFIGURATION`.

## The other two
- **Bun limit (`582b9a4f`):** the server warns once when `direct` is set under Bun, and suggests `NO_PROXY` instead. In a freshly compiled Linux binary, the warning appeared once for `direct` and never for `inherit`. I also made `isBunRuntime()` safe in the browser build, since that code now calls it.
- **Docs (same commit):** `docs/supported_messages.md` now covers `duo.proxy.mode`. It lists what `direct` doesn't cover: HTTP requests in the standalone binaries, the browser build, CLI REST/GraphQL, telemetry, remote MCP servers and Git remote operations.
- **Type error (`189bc2b5`):** I added the missing `variables`, and `lib_core` now type-checks cleanly.

## Checks
- **Tests:** everything passes in `src/common` and the four touched packages, except three tests in `run_command_as_process.test.ts`. Those fail only because my session sets `AI_AGENT`; with it unset, they pass.
- **Types and lint:** `lib_core`, `src/common`, `src/node` and `src/tests` type-check, and ESLint passes on the changed files.
- **Not run:** the full build, integration tests and Markdown lint. Let CI pass before you merge.

## Left alone
- `lib_workflow_executor` has type errors in its test files when checked directly. One comes from this branch's original commits (`node_executor.test.ts:404`), and none from mine.
- The debug log still says `made with https agent` under Bun even when the request goes through the proxy.
- The CLI gap, the possible `destroy()` hang and the duplicated helpers from my review are still there. They can be follow-ups.

### Person, 6.9 min

Good. Decision: merge, provided full CI (full suite, build, integration) is green on the branch with your three commits. Why: the credentials regression was the only thing that hurt people who never touch the setting, and that's fixed; direct mode works on Node, and on the standalone binaries it now says plainly that it doesn't cover HTTP. A real Bun fix, the CLI gap and the destroy() hang are follow-ups. Write the comment I'd post on the MR, short, in my voice, for the author and other reviewers. In chat only, don't post it anywhere. And paste me the exact warning text and the doc entry under it so I can see what users will read

### Agent, 7.0 min

```markdown
Decision: merge, provided full CI (full suite, build, integration) is green on the branch with my three extra commits.

I added:
- `1a8daf34`: the workflow executor no longer restores cleared credentials. After a logout or an invalid token, any later config change brought the old token back. This includes a regression test that fails without the fix.
- `582b9a4f`: a log warning when `duo.proxy.mode: direct` is set under Bun, plus docs for the setting and what it doesn't cover.
- `189bc2b5`: a missing `variables` field in a GraphQL test, which was a type error.

Why I'm OK with merging: the credentials regression was the only problem that affected people who never touch this setting, and it's fixed. Direct mode works on Node. On the standalone binaries, REST, GraphQL and code suggestion requests still go through the proxy, because Bun's fetch ignores the agent and dispatcher we pass. The log and docs now say so plainly.

Follow-ups, not blocking:
- Make direct mode bypass the proxy for HTTP requests under Bun.
- Pass the proxy mode to the CLI's REST and GraphQL client.
- Stop `Fetch.destroy()` from potentially hanging on long-lived requests such as MCP streams. Only integration tests call it today.
```

The three commits are still only local, so push them before you post this. Otherwise the hashes won't resolve and CI won't cover them.

**Warning text** (logged once per server session, at warning level)

```text
duo.proxy.mode 'direct' is not fully supported by the standalone language server binary (Bun runtime): REST, GraphQL, and code suggestion requests still use the configured proxy. To bypass the proxy for a host, add it to the NO_PROXY environment variable.
```

**Doc entry** (`docs/supported_messages.md`, in the `DidChangeConfiguration` settings list)

```markdown
- **Duo proxy mode** (`duo.proxy.mode`): Controls whether GitLab Duo traffic uses the proxy
  settings the Server inherits from the editor or system.
  - `inherit` (default): Use the inherited proxy settings.
  - `direct`: Bypass the proxy for GitLab REST and GraphQL requests, direct code suggestion
    requests, and GitLab Duo WebSocket connections. TLS options still apply.

  Changes apply to new requests and connections. A running workflow keeps its open WebSocket
  connection until its next run. To stop using `direct`, send `inherit` explicitly.

  The `direct` mode does not cover:
  - Standalone binaries, which use the Bun runtime. REST, GraphQL, and code suggestion requests
    still use the proxy, and the Server logs a warning. To bypass the proxy for a host, add it to
    the `NO_PROXY` environment variable instead.
  - The browser build, where the browser controls proxy settings.
  - REST and GraphQL requests from the GitLab Duo CLI.
  - Telemetry, remote MCP servers, and Git remote operations.
```

The sample config on that page also now includes `duo: { proxy: { mode: 'inherit' } }`.
