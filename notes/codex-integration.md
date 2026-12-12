# MCP and further Codex integration work

Open design work on how Leaf reaches a Codex task.
[Session lifetime, “Watchers”](../src/leaf/session-lifetime.md#watchers) owns today's
delivery, and [harnesses.md](../skills/leaf/references/harnesses.md#codex) the agent's
side of it.

## MCP and the CLI

Leaf can expose essentially all its agent-facing operations through MCP. The
useful architectural boundary is shared Python domain functions, with MCP and
the CLI as transport adapters. State computation, event admission and reply
settlement keep their existing owners.

There are four separate choices:

| Change                                                                         | Benefit                                                                         | Cost                                                                             |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Run CLI commands through MCP, as the Codex plugin already does (`mcp_tool.py`) | Access outside the shell sandbox                                                | Still requires command syntax; subprocess and timeout handling                   |
| Expose typed operations                                                        | Discoverable argument and result schemas; operation-specific permission choices | Schemas and adapters to maintain; host-dependent discovery and approval behavior |
| Serve the page through MCP Apps                                                | Integrated rendering and a standard UI-to-conversation message route            | Iframe restrictions, asset delivery, navigation and host compatibility           |
| Run a remote MCP service                                                       | No local Leaf installation or shared filesystem required                        | Authentication, storage, uploads, isolation and service operations               |

For coding agents already editing local files, typed tools alone offer a modest,
unmeasured improvement. The CLI already returns structured results and works
with their file tools. MCP does not inherently improve state guarantees,
rendering or response speed. Keep the CLI thin for local authoring, debugging
and automation; avoid maintaining a second implementation of the operations.

Agents without shell access are a larger opportunity, but exposing the current
commands is insufficient for them. Full authoring also needs source revision,
asset submission and package creation, preserving Leaf's open package model.
Local MCP and remote hosting are independent choices.

Hosting the page as an MCP App is postponed.
[#4086](https://github.com/max-sixty/leaf/issues/4086) holds its acceptance test,
which waits on its probe saving a choice in a host that renders plugin views.
[comparisons.md, "MCP Apps"](comparisons.md#mcp-apps) lists which hosts do.

## MCP Apps in Codex

Read from source and OpenAI's docs, 22–26 October 2026. #4086 holds the acceptance
test; comparisons.md, "MCP Apps", the hosts' current limits.

A `thread` entrypoint would add Leaf to the conversation's panel picker, so the user
could find, reopen and switch this chat's pages without an agent turn. That is a
discovery gain only: the tab `open_in_codex` opens already carries live revisions and
comments. Keep the view tool app-only, as Inbox 0.2.10 does, since a model-called UI
tool shows inline in the transcript
([panel registration](https://developers.openai.com/plugins/build/extensions),
[tool visibility](https://developers.openai.com/plugins/reference)).

[`ui/message`](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx#requests-app--host)
adds a message and asks for a follow-up; `ui/update-model-context` only supplies
context for later turns. A view could admit a comment and then send `ui/message`, but
only while the view is open and with a message in the transcript, so delivery after it
closes still takes the adapter.

## Delivery without user messages

The desktop adapter needs either access to the chat's App Server or a queue that
takes non-user input ([#4051](https://github.com/max-sixty/leaf/issues/4051)).
Desktop 26.1209.22210 refused the connection to `$CODEX_HOME/ipc/ipc.sock`.
Neither app bundle (`app.asar` or `webview.asar`) contained the router methods
`thread-owner-discovery` and `thread-follower-start-turn`. The desktop App Server
held the open chat's writer lock. The local daemon returned an empty
`thread/loaded/list` and read the same chat as `notLoaded`.

In the bundled Codex 0.177.1 schema (`codex app-server generate-json-schema
--experimental`), `turn/start` takes `toolOutput`, but `thread/queue/add` takes
only `UserInput`. A queued message reaches an idle chat as the user's own.
The desktop renderer recognizes `<external_event>` only for a subscription from
the `codex_apps` MCP server. Leaf has no such subscription.

What running each route on 4 November 2026 showed, with the desktop app at
26.1029.61003, its bundled Codex at 0.166.0-alpha.6 and the daemon at 0.166.0:

- **The local daemon and its proxy reach no desktop chat.** The app's chats run on an
  App Server child it speaks to over stdio, whose standard streams are socket pairs to
  the app's main process. `codex app-server daemon` is a separate process. Through it
  `thread/list` lists every chat, because it reads the shared `CODEX_HOME`, but each
  reads `notLoaded`, the chat in use included, and `thread/loaded/list` is empty.
  It can't take a chat over either. On a scratch chat the app held, `thread/resume`
  through the daemon was refused with `already has an active writer`, the lock at
  `$CODEX_HOME/thread-writer-locks/<id>.lock`, and `turn/start` with `thread not found`.
  `codex app-server proxy` relays bytes to a socket that speaks WebSocket, which is
  why JSON written to it gets no reply. Connect as `app_server_connect` does. On this
  Mac the daemon's cached login had also gone stale, so its turns failed `unauthorized`.
- **`CODEX_APP_SERVER_USE_LOCAL_DAEMON=1` doesn't move the app onto the daemon.** Its
  gate refuses any config override, and the app always passes one
  (`plugins.codex-app-tools@openai-bundled.mcp_servers.codex_app.enabled`). With the
  variable set and a daemon answering `daemon version`, the app still started its stdio
  child and the daemon loaded nothing.
- **`CODEX_APP_SERVER_WS_URL` does move it, for an app launched with it.** With
  `codex app-server --listen ws://127.0.0.1:<port>` and the variable set, a second
  client saw the app's open chat in `thread/loaded/list`, `turn/start` with a tool
  output ran in it, and the window drew the answer with no user message. That reaches
  every chat without the router. It wasn't built because it asks the user to launch the
  app that way, which a Dock launch doesn't, and to keep a server running, and because
  the router is off in that mode, along with what the app coordinates through it. The
  server also takes none of the app's own config overrides.

To repeat this without touching a running app or its chats, start a second instance on
its own home, in the background, and read its window over DevTools. It has its own
router at `$CODEX_HOME/ipc/ipc.sock`:

```bash
open -n -g -j --env CODEX_HOME="$home" --env CODEX_ELECTRON_USER_DATA_PATH="$data" \
  --env CODEX_ELECTRON_START_IN_BACKGROUND=1 /Applications/ChatGPT.app \
  --args --user-data-dir="$data" --remote-debugging-port=9347 \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  "codex://threads/$id"
```

Symlink the login into `$home` (`leaf_dev.sandbox.codex_home` says why). The window stays
on its first-run screen for a new home. It got past that screen with an old
`desktop-first-seen-at-ms` and a saved workspace root in
`$home/.codex-global-state.json`, and `electron:onboarding-projectless-completed` and
`last_completed_onboarding` among its `electron-persisted-atom-state`; which of them
it needs wasn't isolated. `open` sends a `codex://` link to the default handler, the
user's own app, so give a running instance its links as arguments to its binary with
the same `--user-data-dir`. `open -j` doesn't keep a window from showing once the app
starts, so hide it with `NSRunningApplication`'s `hide`, under which it keeps working.
An instance also rewrites every browser's `com.openai.codexextension.json` native host
manifest to point into its own home. Afterwards, put each `path` back to the
`extensionHostPath` in `~/.codex/chrome-native-hosts-v2.json`, or ChatGPT for Chrome
stops reaching the user's app.

When Leaf can't read the app's answer to a start, it settles the start from the
chat's transcript, the rollout file under `$CODEX_HOME/sessions/`, by finding the
record of the turn's `leaf_delivery` tool output (`codex.transcript_delivery_turn`).
The app's bundled Codex 0.166.0-alpha.6, from app 26.1029.61003, wrote this record at
06:37 UTC on 5 November 2026. It was in a scratch chat that a probe client drove
through that binary's App Server, so the rollout's `session_meta` names the originator
`leaf-probe`, and the output is the probe's own text rather than a Leaf envelope:

```text
{"timestamp":"2026-11-05T06:37:47.820Z","ordinal":24,"type":"event_msg","payload":{"type":"item_completed","thread_id":"01a1aa6d-7a33-7b10-bfa5-4abf3d94c58c","turn_id":"01a1aa6d-8980-78a3-a770-578d863dcacd","item":{"type":"FunctionCallOutput","id":"fco_01a1aa6d-8980-78a3-a770-579bc2e71e00","name":"leaf_delivery","output":"{\"id\": \"probe0001\", \"note\": \"Leaf probe baseline. Reply with exactly the word: baseline\"}"},"started_at_ms":1793860667820,"completed_at_ms":1793860667820}}
```

The app runs the same binary as its chats' App Server
(`Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex app-server`), and
the rollouts of its own chats record every completed item in the same `item_completed`
envelope. No record was captured from a turn a window of the app started. Through
the same binary, Leaf envelopes of 55 bytes, 60 KB and 400 KB were each stored
verbatim, and `transcript_delivery_turn` returned the turn `turn/start` had answered.
In 711 transcripts from late October and early November, Codex wrote every record in
timestamp order, which lets the reader stop at the first record older than the
delivery.

To capture the record again, run the app's binary as `app-server` on stdio with
`CODEX_HOME` set to an empty directory. Send `initialize`, `initialized`,
`thread/start` and a `turn/start` built by `codex.app_server_turn_start_params`, then
read the record back:

```bash
jq -c 'select(.type == "event_msg" and .payload.type == "item_completed"
  and .payload.item.type == "FunctionCallOutput")' \
  "$CODEX_HOME"/sessions/*/*/*/rollout-*.jsonl
```

The home needs no login. Codex writes the tool output's record before it calls the
model, and the turn then retries the model's `401`; `turn/interrupt` ends it.

## Typed operations

Candidate model tools would read page state, reply, declare work and validate
authored changes. MCP tools or App Server dynamic tools could call the same
Python functions as the CLI, instead of constructing arguments for the existing
generic `run` tool (`mcp_tool.py`).

First test a complete feedback turn with the smallest useful tool set. Compare
it with the CLI path for target-selection errors and unnecessary model work.
The model still decides whether feedback calls for a reply, a revision, or both.
