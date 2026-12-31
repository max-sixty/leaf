# Codex integration

What running each route into the Codex desktop app showed, how to try them again, and
the MCP designs that nobody is building. The adapter's own header
(`server/agents/codex-adapter.ts`) holds how the route Leaf uses, `codex queue`, works,
[Session lifetime, “Watchers”](../server/agents/session-lifetime.md#watchers) today's
delivery, and [#4051](https://github.com/max-sixty/leaf/issues/4051) what the app would
have to change.

## Delivery without user messages

The adapter needs either access to the chat's App Server or a queue that takes non-user
input. In the Codex 0.177.1 schema (`codex app-server generate-json-schema
--experimental`), `turn/start` takes `toolOutput`, but `thread/queue/add` takes only
`UserInput`, so a queued message reaches an idle chat as the user's own.

- **The app's private router** (`$CODEX_HOME/ipc/ipc.sock`) is gone. Desktop
  26.1029.61003 started a turn on a tool output through it, in a chat a window had open.
  Desktop 26.1209.22210 and 26.1215.61830 refuse the connection, and neither of their
  bundles (`app.asar`, `webview.asar`) contains its methods `thread-owner-discovery` and
  `thread-follower-start-turn`. The socket file stays behind, so its presence says
  nothing.
- **The local daemon and its proxy** reach no desktop chat. The app's chats run on an
  App Server child it speaks to over stdio, and `codex app-server daemon` is a separate
  process: `thread/list` shows every chat, since it reads the shared `CODEX_HOME`, but
  each reads `notLoaded`. `thread/resume` on a chat the app holds is refused with
  `already has an active writer` (`$CODEX_HOME/thread-writer-locks/<id>.lock`), and
  `turn/start` with `thread not found`. `codex app-server proxy` relays bytes to a
  socket that speaks WebSocket, so JSON written to it gets no reply; connect as
  `connectAppServer` (`server/agents/app-server.ts`) does.
- **`CODEX_APP_SERVER_USE_LOCAL_DAEMON=1`** doesn't move the app onto the daemon. Its
  gate refuses any config override, and the app always passes one.
- **`CODEX_APP_SERVER_WS_URL`** does move it, for an app launched with the variable set
  and `codex app-server --listen ws://127.0.0.1:<port>` running. A second client then
  saw the open chat, started a turn in it with a tool output, and the window drew the
  answer with no user message. It wasn't built because a Dock launch doesn't set the
  variable, a server has to keep running, and in that mode the app turns off its own
  config overrides.
- **An `<external_event>`** is drawn only for a subscription from the `codex_apps` MCP
  server, which Leaf has none of.

The `<external_event>` reading is from desktop 26.1209.22210. The daemon and variable
readings are from desktop 26.1029.61003 and a Codex 0.166.0 daemon, on 4 November 2026.

### Try a route without touching the user's app

Start a second instance on its own home, in the background, and read its window over
DevTools:

```bash
open -n -g -j --env CODEX_HOME="$home" --env CODEX_ELECTRON_USER_DATA_PATH="$data" \
  --env CODEX_ELECTRON_START_IN_BACKGROUND=1 /Applications/ChatGPT.app \
  --args --user-data-dir="$data" --remote-debugging-port=9347 \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  "codex://threads/$id"
```

- Symlink the login into `$home` (`codexHome` in `dev/ts/lib/harnesses/sandbox.ts` says why).
- A new home stays on the first-run screen. It got past it with an old
  `desktop-first-seen-at-ms` and a saved workspace root in
  `$home/.codex-global-state.json`, and `electron:onboarding-projectless-completed` and
  `last_completed_onboarding` among its `electron-persisted-atom-state`.
- `open` sends a `codex://` link to the user's own app, so give a running instance its
  links as arguments to its binary with the same `--user-data-dir`.
- `open -j` doesn't keep a window from showing once the app starts. Hide it with
  `NSRunningApplication`'s `hide`, under which it keeps working.
- An instance rewrites every browser's `com.openai.codexextension.json` native host
  manifest to point into its own home. Afterwards, put each `path` back to the
  `extensionHostPath` in `~/.codex/chrome-native-hosts-v2.json`, or ChatGPT for Chrome
  stops reaching the user's app.

### The transcript record of a tool output

A turn the website's host starts opens on a tool output, and Leaf reads in the task's
transcript that it entered the model's context (`enteredContext` in
`server/agents/harnesses/codex.ts`). Codex 0.166.0-alpha.6, the app's bundled binary
then, wrote this for a tool output a probe sent, so its text is the probe's own:

```text
{"timestamp":"2026-11-05T06:37:47.820Z","ordinal":24,"type":"event_msg","payload":{"type":"item_completed","thread_id":"01a1aa6d-7a33-7b10-bfa5-4abf3d94c58c","turn_id":"01a1aa6d-8980-78a3-a770-578d863dcacd","item":{"type":"FunctionCallOutput","id":"fco_01a1aa6d-8980-78a3-a770-579bc2e71e00","name":"leaf_delivery","output":"{\"id\": \"probe0001\", \"note\": \"Leaf probe baseline. Reply with exactly the word: baseline\"}"},"started_at_ms":1793860667820,"completed_at_ms":1793860667820}}
```

Leaf envelopes of 55 bytes, 60 KB and 400 KB were each stored verbatim.

Codex 0.177.4 runs no `UserPromptSubmit` hook for a turn that starts on a tool output,
and its transcript already holds the output when that turn's other hooks run. So no hook
hands the turn the input it started with.

To capture the record again, run the app's binary
(`Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex app-server`) on stdio
with `CODEX_HOME` set to an empty directory. Send `initialize`, `initialized`,
`thread/start` and a `turn/start` built by `appServerTurnStartParams`
(`worker/server/agent.ts`), then read the record back:

```bash
jq -c 'select(.type == "event_msg" and .payload.type == "item_completed"
  and .payload.item.type == "FunctionCallOutput")' \
  "$CODEX_HOME"/sessions/*/*/*/rollout-*.jsonl
```

The home needs no login. Codex writes the record before it calls the model, and the turn
then retries the model's `401`; `turn/interrupt` ends it.

## Parked: MCP and the CLI

Leaf can expose essentially all its agent-facing operations through MCP. The
useful architectural boundary is shared TypeScript domain functions, with MCP and
the CLI as transport adapters. State computation, event admission and reply
settlement keep their existing owners.

There are four separate choices:

| Change                                                                                  | Benefit                                                                         | Cost                                                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Run CLI commands through MCP, as the Codex plugin already does (`server/agents/mcp.ts`) | Access outside the shell sandbox                                                | Still requires command syntax; subprocess and timeout handling                   |
| Expose typed operations                                                                 | Discoverable argument and result schemas; operation-specific permission choices | Schemas and adapters to maintain; host-dependent discovery and approval behavior |
| Serve the page through MCP Apps                                                         | Integrated rendering and a standard UI-to-conversation message route            | Iframe restrictions, asset delivery, navigation and host compatibility           |
| Run a remote MCP service                                                                | No local Leaf installation or shared filesystem required                        | Authentication, storage, uploads, isolation and service operations               |

For coding agents already editing local files, typed tools alone offer a modest,
unmeasured improvement. The CLI already returns structured results and works
with their file tools. MCP does not inherently improve state guarantees,
rendering or response speed. Keep the CLI thin for local authoring, debugging
and automation; avoid maintaining a second implementation of the operations.

Agents without shell access are a larger opportunity, but exposing the current
commands is insufficient for them. Full authoring also needs source revision,
asset submission and package creation, preserving Leaf's open package model.
Local MCP and remote hosting are independent choices.

### Typed operations

Candidate model tools would read page state, reply, declare work and validate
authored changes. MCP tools or App Server dynamic tools could call the same
TypeScript functions as the CLI, instead of constructing arguments for the existing
generic `run` tool (`server/agents/mcp.ts`).

First test a complete feedback turn with the smallest useful tool set. Compare
it with the CLI path for target-selection errors and unnecessary model work.
The model still decides whether feedback calls for a reply, a revision, or both.

### MCP Apps

Hosting the page as an MCP App is postponed in
[#4086](https://github.com/max-sixty/leaf/issues/4086), and [comparisons.md, "MCP
Apps"](comparisons.md#mcp-apps) lists the hosts' limits. The issue doesn't hold this
reading of Codex's source and OpenAI's docs from October 2026.

A `thread` entrypoint would add Leaf to the conversation's panel picker, so the user
could find, reopen and switch this chat's pages without an agent turn. That is a
discovery gain only: the tab `open_in_codex` opens already carries live revisions and
comments. Keep the view tool app-only, as Inbox 0.2.10 does, since a model-called UI
tool shows inline in the transcript
([panel registration](https://developers.openai.com/plugins/build/extensions),
[tool visibility](https://developers.openai.com/plugins/reference)).
