# Leaf running the agent session

Leaf works inside the user's harness. Hooks and watchers carry page input into a
Claude Code, Codex or Pi session the user started
([session lifetime](../src/leaf/session-lifetime.md#watchers)). This note weighs
the alternative, Leaf starting and driving the session itself through the Claude
Agent SDK, Pi or a Codex App Server, mainly for responsiveness: whether control
over what is sent when, priorities and interrupts would make replies faster. It
holds the evidence from October 2026 and the options. Leaf stays a companion, with a
fork of the session on Claude Code; whether to host the whole session is open.

## Where reply time goes

Each harness journey (`leaf-dev journey run`) asks for a small page change as the
session's first comment, while the session waits or during a 25 s shell command on
the user's turn, and times the reply from the comment's admission to the reply's
(`src/leaf/records/reply_phases.py` attributes it). Three journeys per harness and
case on 2026-10-22, at `cef6a5bc2`, load 21–29 on 18 cores, mean (range) in seconds:

| Reply                            | Claude Code      | Codex            | Pi               |
| -------------------------------- | ---------------- | ---------------- | ---------------- |
| Waiting: whole reply             | 29.5 (16.3–36.2) | 19.4 (14.5–22.1) | 26.8 (24.9–28.9) |
| Working: after the tool boundary | 20.9 (17.0–25.4) | 19.5 (14.6–23.8) | 29.4 (24.6–34.2) |
| Model's share, waiting           | 82%              | 92%              | 94%              |
| Leaf's share, waiting            | 4.9              | 1.6              | 1.4              |

The model takes most of every reply, mostly generation and most of that thinking
(Claude Code: 0.5–1.3 s to first byte, then 80–170 tokens a second), and owning the
loop doesn't shorten it. Leaf's share is its hooks and commands (below) and, where
Claude Code ran `page check --render` before replying, 7.5–12.8 s more. The Codex
columns ran on the terminal App Server route Leaf has since dropped; their model time
stands. A comment arriving during a command waits for its tool boundary, the point
between a tool's result and the next model request where every harness takes new
input; Leaf has Claude Code background a command after 90 s (`STEP_LIMIT` in
`hooks/claude-code.ts`). The quickest replies, 16.3 s on Claude Code and 14.5 s on
Codex, show 15 s is reachable on today's models.

## Waits on real pages

A survey of this Mac's real pages read 209 user messages on 44 pages from 19 to
24 October 2026, after #3169 made a busy Claude Code session take a comment at its
next tool boundary. Pages counted as real when their log held user text and agent
events carrying a harness session; replay sandboxes and messages to sessions that
had ended were left out. Busy means the agent's turn was running when the message
arrived, read from the Claude Code transcripts, and for Codex only from the page
log, which misses turns that wrote nothing to it.

| On arrival | Messages | Pickup, median / p90 | First reply, median / p90 | First reply over 30 s / 5 min | Real answer, median |
| ---------- | -------: | -------------------: | ------------------------: | ----------------------------: | ------------------: |
| Busy       |       65 |           8 s / 77 s |               21 s / 80 s |                        22 / 3 |               100 s |
| Idle       |      144 |        1 s / 4.2 min |            17 s / 4.6 min |                       45 / 14 |                48 s |

- 154 of 207 first replies were progress lines, so a faster path would speed up
  the answer itself, about 50 s slower when busy than idle at the median.
- Of the 22 busy messages whose first reply took over 30 s, one reader labelled 10
  questions, 10 change requests and 2 both. Counting by the real answer, 54 busy
  messages waited over 30 s; 12 of them were labelled questions and 25 went
  unlabelled, which puts the rate between 1.7 and about 6 questions a day.
- Of the 14 idle messages that waited over 5 min, about 6 are Claude Code wake-up
  gaps, where the comment sat until the user next typed in the terminal. The rest
  were test fixtures, a slow agent, or Codex sessions whose idleness the log can't
  confirm.

## What each surface lets Leaf control

Checked on 24 October 2026 against Claude Code 2.1.310, the Codex App Server
0.163 schema (`codex app-server generate-json-schema --experimental`), Pi 1.0.4's
extension types and `claude-agent-sdk` 0.2.174, and Claude Code's side
lane, which its hooks module offers, on 31 October against 2.1.316.

| Control                                 | Claude Code hooks and hooks module                                                                            | Codex app hooks and queue | Terminal Codex on App Server          | Pi extension                              | Agent SDK or `claude -p` stream-json |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------- | ----------------------------------------- | ------------------------------------ |
| A side lane with the session's context  | `$.model.fork`, a forked subagent ([fork replies](fork-replies.md))                                           | Not checked               | `thread/fork`                         | No: `fork()` replaces the session         | `fork_session`                       |
| Model and effort per input              | No                                                                                                            | No                        | `model`, `effort` on `turn/start`     | `setModel`, `setThinkingLevel`            | `set_model`, `effort`                |
| Reply words as generated                | `turn.step` in the hooks module: a tool call's `input` JSON as written, ~22 characters every ~50 ms (2.1.318) | No                        | The final message; not tool arguments | `message_update` carries tool-call deltas | Partial messages, `input_json_delta` |
| Interrupt the turn                      | No                                                                                                            | No                        | `turn/interrupt`                      | `ctx.abort()`                             | `interrupt()`                        |
| Reorder queued input                    | No                                                                                                            | No                        | `thread/queue/reorder`                | No                                        | Leaf sends the next input itself     |
| Input at the next tool boundary         | PostToolBatch                                                                                                 | PostToolUse               | `turn/steer`                          | `turn_end`                                | Streaming input                      |
| Leaf's tools without a process per call | `$.tool.register` in the hooks module                                                                         | No                        | Dynamic tools                         | `registerTool`, in Node                   | In-process MCP server, in Python     |

The desktop Codex app runs its chats on an App Server no other process can reach.
Leaf reaches a chat a window has opened through the app's private router
(`src/leaf/agents/codex_desktop.py`), which starts a turn or steers into the running
one, and otherwise queues its input
([harnesses.md](../skills/leaf/references/harnesses.md#codex)). Claude Code's hooks
module gives a companion a side lane, the reply as it is written and tools of its own;
neither Claude Code nor the Codex app lets one set the model or effort per input,
interrupt a turn or reorder queued input, so reaching those means Leaf driving the
agent itself. With `showThinkingSummaries` on, `turn.step`'s thinking chunks also carry
first-person summaries every 2.5–4 s; without it they carry no text (2.1.318,
2026-11-05).

Leaf's process overhead doesn't need an owned loop. Each hook and command starts
`bin/leaf` afresh, 120–620 ms each under load; a hook that asked the running page
server instead might cut most of that on every harness, though nobody has measured
it.

## Subscriptions

As of 25 October 2026; Anthropic revised these terms several times in 2026.

| Route                                                 | Draws on                                              | Source                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent SDK or `claude -p` on the user's `claude login` | Plan limits                                           | [Plan article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), 7 October: "You can still use the Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits."                                                                          |
| Pi through `pi-claude-bridge`                         | Plan limits                                           | The [community extension](https://github.com/elidickinson/pi-claude-bridge) runs Claude Code through the Agent SDK                                                                                                                                                                                             |
| Pi's own Claude login                                 | Extra usage, per Pi users' reports                    | Presents Claude Code's OAuth client id (`pi-ai`'s `anthropic.js`); [pi#3808](https://github.com/earendil-works/pi/issues/3808), [pi#9838](https://github.com/earendil-works/pi/issues/9838); [login help](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) reserves that billing |
| Codex App Server, or Pi, with a ChatGPT login         | Plan limits, permitted for local and open-source apps | [OpenAI](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)                                                                                                                                                                                                                        |

Whether a tool others install may use the Agent SDK on the user's login is
ambiguous. The [legal page](https://code.claude.com/docs/en/legal-and-compliance)
allows "an end user … signing in to the unmodified Claude Code binary with their
own Claude subscription" and says plan limits "assume ordinary, individual usage";
the [SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) says third
parties may not "offer claude.ai login … including agents built on the Claude
Agent SDK". `src/leaf/agents/inference/claude_code.py` already asks the user's own Claude Code session for its
completions, through Leaf's hooks module, and never holds a token, which is the
shape the legal page allows.

## Options

- **Keep Leaf a companion and use what each harness exposes.** Effort per delivery
  and interrupt on an explicit stop on a terminal Codex and Pi; Claude Code and
  Codex app users see no change, and a question asked during a long tool still
  waits for its boundary.
- **Fork the session beside it.** On Claude Code, Leaf's hooks module forks the
  user's own session for each thread message, and the fork posts the agent's working
  line in seconds, idle or during long tools. The fork can't call tools, so it doesn't
  answer: the session gets the message as it gets any input and answers it itself or
  gives it to a subagent that answers in the thread. This is built
  (`src/leaf/agents/forks.py`; [fork replies](fork-replies.md) holds the research).
  Costs: a cached read of the whole context per message.
- **Host the whole session in Leaf.** Leaf owns every turn and every control above,
  and with them the transcript, approvals, interruption, reconnects, permission
  modes, compaction and the chat surface, as `leaf.page` already does for Codex
  (`EmbeddedHarness`). It ends wake-up gaps only for sessions Leaf hosts, and turns
  Leaf from a page beside the user's agent into the place they work.

Leaf stays a companion: the fork reaches Claude Code users without Leaf driving the
agent. The open question is hosting the session, worth its cost only once a user wants
Leaf to be where they work.
