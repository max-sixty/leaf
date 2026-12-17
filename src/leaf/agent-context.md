# Agent context delivery

This file maps every path through which Leaf puts text into an agent's context:
hooks, Codex adapter and App Server deliveries, between-turn wakes and nudges,
background forks, and CLI pull commands. It states what triggers each path, what
bounds its size today, where unbounded edges remain, and which modules own each
surface. Exact strings, clause lengths, and envelope byte budgets live in one
reviewable snapshot rather than here (`tests/model/test_agent_context.py`).

For claim ownership, watcher mechanics, and turn lifecycles, see
`src/leaf/session-lifetime.md`. For the delivery envelope schema and thread
digest pruning rules, see `skills/leaf/references/conversation-loop.md`.

## Delivery paths

### Prompt and tool-boundary hooks

- **Hook events**: `UserPromptSubmit`, `PostToolBatch`, `PostToolUse`,
  `PreInvocation`, `message_end`, `turn_end` (Pi).
- **Carries**: An inline delivery envelope (events, thread digests, and
  handling clauses indexed from `browser/runtime/kernel-registry.json`) or a
  pointer to `leaf delivery read`; multi-line `turn_end_check` and `summary_fork`
  notices queued in `.agent_queue`; status-line reminders at tool boundaries; and, on
  prompt hooks, continuation remedies, reconnect failures, and pointer reminders
  for already-acknowledged updates still owed an answer.
- **Bounds and unbounded edges**: When a delivery batch is present,
  `Harness.hook_context_bytes` and `CONFIRM_WITHIN` trigger pointer fallback
  (see `## Harness hook limits` and `## Bounds`; `skills/leaf/references/conversation-loop.md`
  owns digest pruning, `SHOWN`, `SECTION_EXCERPT_CHARS`, and stripping internal
  `meaning.state` from delivered actions). `STATUS_RENEWAL` paces tool-boundary
  reminders. Unbounded today: single-message user text (one long message forces
  pointer fallback), non-delivery hook output (printed inline without checking
  `hook_context_bytes`, including trailing reminders beside a pointer), `.agent_queue`
  queue depth, on-hold promises in `batch["on_hold"]`, and repeated `$events.handling`
  and `$events.answering` clauses across turns in a session.
- **Owners**: `src/leaf/commands/hook_transport.py`,
  `src/leaf/commands/reconnect.py`, `src/leaf/agents/agent_queue.py`,
  `src/leaf/agents/delivery.py`,
  `src/leaf/agents/codex.py`, `src/leaf/log/thread_context.py`,
  `src/leaf/log/action_words.py`, `browser/runtime/kernel-registry.json`.

### Stop hook

- **Hook events**: `Stop`, `agent_before_settle` (Pi).
- **Carries**: Continuation remedies for updates owed an answer, due promises,
  unready or unwritable page findings, or unwatched pages; pointer reminders for
  already-acknowledged updates still owed an answer; and inline or pointer delivery whenever
  `Harness.watches_between_turns()` is false (including Codex even with an
  active adapter, Antigravity, and `--print` sessions; see
  `src/leaf/session-lifetime.md`).
- **Bounds and unbounded edges**: `Harness.hook_context_bytes` and
  `CONFIRM_WITHIN` apply when a delivery batch is offered (`src/leaf/session-lifetime.md`
  owns repeated-Stop continuation). Unbounded today: the count of owed items
  listed together in one remedy block.
- **Owners**: `src/leaf/commands/hook_transport.py`,
  `src/leaf/commands/hooks.py`, `src/leaf/agents/codex.py`,
  `src/leaf/base/harnesses/claude_code.py`,
  `src/leaf/base/harnesses/codex.py`,
  `src/leaf/base/harnesses/antigravity.py`.

### SessionStart after compaction

- **Hook events**: `SessionStart`.
- **Condition**: Fires with `source == "compact"` (Claude Code's module runs
  Leaf's hook only then, `hooks/claude-code.ts`; unfiltered in
  `hooks/codex.json`).
- **Carries**: The post-compaction skill-reload notice (`reload_skill`), which
  tells an agent holding a page to reread `skills/leaf/SKILL.md` only if its
  full text is absent, along with any skill references dropped by compaction and
  `leaf page vocabulary`. When `instructions` is set in `config.toml`, it also
  appends `machine.user_instructions()` inline.
- **Bounds and unbounded edges**: Fixed template; fires once per compaction on
  sessions holding a page. Unbounded today: inline `instructions` from
  `config.toml` is not truncated before printing (long guides belong in a skill
  it names).
- **Owners**: `src/leaf/commands/hooks.py`, `src/leaf/base/machine.py`,
  `hooks/claude-code.ts`, `hooks/codex.json`.

### Codex adapter and App Server deliveries

- **Triggers**: Detached Codex adapter (`codex queue` or desktop App Server)
  and website host (`EmbeddedHarness`) turn starts.
- **Carries**: `codex queue` shows just the XML pointer (`delivery.delivery_pointer_xml`)
  as a user message. A desktop router or website host that starts the turn directly
  sends the complete envelope inline (`delivery.inline_context`) as a
  `leaf_delivery` tool output.
- **Bounds and unbounded edges**: The queued pointer has a fixed length.
  `leaf delivery read` pages its output (`READ_BYTES`, `READ_CHARS`).
  Unbounded today: inline App Server `leaf_delivery` tool outputs do not check
  `hook_context_bytes` and have no pointer fallback.
- **Owners**: `src/leaf/agents/codex_adapter.py`, `src/leaf/agents/codex.py`,
  `src/leaf/agents/codex_desktop.py`, `worker/leaf_website/server.py`.

### Between-turn wakes and unwatched nudges

- **Triggers**: Between-turn watch wake (`session.watch_between_turns`, Pi
  `sendMessage`) and unwatched turn-ending nudges (`Harness.nudge`).
- **Carries**: One line, the same by either route. For new input, `wake.input_line`
  quotes every pending user message, rewrite, and answering widget pick verbatim
  (`delivery.quoted_input`). For what the closed turn left owed, `wake.left_line` names
  each update, with the command that answers it and the user's words, and each promise,
  with what the agent can do about it. A line Leaf queued that wakes the session is
  the wake itself (`agent_queue.waking`).
- **Bounds and unbounded edges**: `MAX_WAKE_ATTEMPTS` bounds unwatched wake
  retries per turn ending (`src/leaf/session-lifetime.md` owns wake cadence).
  Unbounded today: verbatim user input embedded by `delivery.quoted_input` has
  no length cap.
- **Owners**: `src/leaf/commands/session.py`, `src/leaf/agents/wake.py`,
  `src/leaf/agents/delivery.py`, `src/leaf/base/harnesses/claude_code.py`,
  `src/leaf/base/harnesses/antigravity.py`, `hooks/pi.ts`.

### Background forks (Claude Code only)

- **Triggers**: Claude Code hooks module (`hooks/claude-code.ts`) running
  `turn_end_check` at each turn's end, `line_fork` for a progress message, `summary_fork`,
  and the repair fork a `turn_end_check` starts for a stale passage Leaf didn't fix.
- **Carries**: `turn_end_check` sends `src/leaf/agents/turn-end-check.md`,
  guidance excerpts, the answer schema, page facts, and rendered `page_text` for
  every page the session owns. `line_fork` sends
  its prompt, active tool arguments, and full thread JSON (`whole=True`).
  `summary_fork` sends its prompt, two guidance paragraphs from
  `skills/leaf/references/threads.md`, and full thread JSON (`whole=True`). The
  repair fork inherits the conversation and gets a prompt naming the stale
  passages and its rules (`page_repair.prompt`); the main session hears what it
  changed only as a queued `turn_end_check` line (`turn_end_check.repaired`).
- **Bounds and unbounded edges**: `turn_end_check` truncates each `on_me`, `gated`,
  and `asked` question summary to 300 chars and each page's rendered `page_text` to
  `PAGE_TEXT_CHARS` (`src/leaf/agents/turn_end_check.py`), and `hooks/claude-code.ts`
  truncates each running tool's named string argument to 300 chars for
  `line_fork`. Unbounded today: `turn_end_check` bundles every open owned page
  into one prompt, and `line_fork` and `summary_fork` serialize entire threads
  with `whole=True`.
- **Owners**: `src/leaf/agents/turn_end_check.py`, `src/leaf/agents/page_repair.py`,
  `src/leaf/agents/forks.py`, `src/leaf/agents/summary_fork.py`,
  `src/leaf/agents/instructions.py`, `hooks/claude-code.ts`.

### CLI pull commands and explicit waits

- **Triggers**: Explicit agent commands (`leaf delivery read`, `leaf wait`,
  `leaf page check`, `leaf package check`, `leaf page state`,
  `leaf page instructions`, `leaf page vocabulary`, `leaf package list`,
  `leaf page events`, `leaf page inspect`, `leaf page observations`,
  `leaf page list`).
- **Carries**: Delivery envelopes (`leaf delivery read`, `leaf wait`), validation
  findings and grouped `browser.screens` views (`leaf page check`, `leaf package check`),
  page, widget, or thread state (`leaf page state`), page/package instructions and
  catalogues, `user_instructions` from `config.toml` (`machine.user_instructions`)
  on `leaf page init`, `leaf page claim`, and non-persistent `leaf server start`
  (via `hosting.handoff_page`), and raw event, inspection, or interaction records.
- **Bounds and unbounded edges**: `READ_BYTES` and `READ_CHARS` page
  `leaf delivery read` and `leaf wait`; `MOST_SCREENS`, `MOST_ARRANGEMENT_SCREENS`,
  and `MAX_ARRANGEMENT_CHANGES` bound `browser.screens` captures and arrangement
  summaries on `leaf page check --render`, while swept findings drop their internal
  `place` key before serialization; `HISTORY_LIMIT` sets the default page
  size on `leaf page state <page> <thread>` (capped at 100 by `--limit` in
  `src/leaf/commands/cli.py`); bare `leaf page state <page>` omits ended
  questions and tasks and settled resolved threads. Both `leaf page inspect <page>`
  and bare `leaf page state <page>` compact browser views (`views` and `user_views`)
  with `user_views.compact_user_views`, recording dropped stale tabs under
  `omitted.stale_user_views`; `leaf page state <page> --all` and `/api/inspect` keep
  the full records. Unbounded today: `leaf page check` finding count
  on a page with many distinct faults, `leaf page state <page>`
  (in active elements, open threads, open questions and tasks, and versions, plus
  settled history under `--all`), single-widget `leaf page state <page> <widget>`, `leaf page instructions`,
  `leaf page events`, `leaf page inspect`, `leaf page observations`,
  `leaf page list`, `leaf package list`, `user_instructions`, and `leaf page vocabulary` (scales with
  the page's selected packages and local declarations).
- **Owners**: `src/leaf/agents/delivery.py`, `src/leaf/commands/delivery_ack.py`,
  `src/leaf/commands/session.py`, `src/leaf/commands/agent_state.py`,
  `src/leaf/commands/cli.py`, `src/leaf/pages/validation/command.py`,
  `src/leaf/pages/render_check/command.py`, `src/leaf/pages/render_check/screens.py`,
  `src/leaf/pages/render_check/readings.py`, `src/leaf/base/machine.py`,
  `src/leaf/pages/vendoring.py`, `src/leaf/pages/hosting.py`, `src/leaf/pages/page.py`,
  `src/leaf/pages/packages.py`, `src/leaf/source/vocabulary.py`,
  `src/leaf/log/event_log.py`, `src/leaf/serving/page_inspection.py`,
  `src/leaf/serving/user_views.py`,
  `src/leaf/log/observation_log.py`, `src/leaf/agents/presence.py`.

## Harness hook limits

Each hook-registered harness (`HOOK_HARNESSES` in `src/leaf/base/harness.py`)
declares its inline hook budget (`Harness.hook_context_bytes`) and delivery
ack rule (`Harness.delivery_ack`). When a delivery batch is present and
either the combined hook output exceeds `hook_context_bytes` or `CONFIRM_WITHIN`
expires, Leaf sends a pointer for `leaf delivery read` instead. Each offer leaves
a `hook_delivery` observation on its pages with the recipient, the bytes of the
inline candidate and chosen context, and the reason for a pointer. A partial
inline offer names the pages omitted. Pickups and acks establish how far
the input reached after the offer.
`EmbeddedHarness` (`embedded`) carries deliveries directly as App Server
`leaf_delivery` tool outputs with no hook byte limit (`hook_context_bytes = None`,
`delivery_ack = "none"`).

| Harness       | `hook_context_bytes` | `delivery_ack` | Hook registration      |
| ------------- | -------------------- | -------------- | ---------------------- |
| `claude-code` | `9990`               | `transcript`   | `hooks/claude-code.ts` |
| `codex`       | `10000`              | `record`       | `hooks/codex.json`     |
| `pi`          | `none`               | `on_return`    | `hooks/pi.ts`          |
| `antigravity` | `48000`              | `on_return`    | `hooks.json`           |

## Bounds

Named code constants that bound context size, hook confirmation, wake retries,
or reminder cadence:

| Constant                                                   | Value   | What it bounds                                                                                                                                                      |
| ---------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `leaf.log.thread_context.SHOWN`                            | `8`     | Maximum messages and thread-widget actions kept in a delivery thread digest before eliding the middle (pinned widget-declaring messages may add up to `SHOWN` more) |
| `leaf.log.action_words.SECTION_EXCERPT_CHARS`              | `400`   | Maximum characters in a whole-section thread's `about.excerpt`                                                                                                      |
| `leaf.agents.delivery.READ_BYTES`                          | `24000` | Serialized byte threshold above which `leaf delivery read` and `leaf wait` split into parts                                                                         |
| `leaf.agents.delivery.READ_CHARS`                          | `3500`  | Characters per part when `leaf delivery read` or `leaf wait` splits a delivery                                                                                      |
| `leaf.commands.agent_state.HISTORY_LIMIT`                  | `50`    | Default messages per call on `leaf page state <page> <thread>`                                                                                                      |
| `leaf.commands.hook_transport.CONFIRM_WITHIN`              | `10s`   | Deadline inside the hook timeout after which inline delivery falls back to a pointer                                                                                |
| `leaf.base.sessions.STATUS_RENEWAL`                        | `2m`    | Minimum interval between tool-boundary status-line reminders                                                                                                        |
| `leaf.agents.wake.MAX_WAKE_ATTEMPTS`                       | `6`     | Maximum failed unwatched wake attempts per turn ending before terminal `failed`                                                                                     |
| `leaf.pages.render_check.screens.MOST_SCREENS`             | `8`     | Maximum screens captured per scrolled desktop, phone, or `m`-walk question pass in `leaf page check --render`                                                       |
| `leaf.pages.render_check.screens.MOST_ARRANGEMENT_SCREENS` | `3`     | Maximum arrangement breakpoint screens captured per `leaf page check --render` run                                                                                  |
| `leaf.pages.render_check.readings.MAX_ARRANGEMENT_CHANGES` | `3`     | Maximum distinct collapsed change groups listed in one arrangement screen's description                                                                             |

## Budget and wording review

`tests/model/test_agent_context.py` renders every code-injected surface and
indexes every `$events.handling` and `$events.answering` clause into one
regression snapshot,
`tests/model/_regtest_outputs/test_agent_context.test_agent_context_catalogue__0/snapshot.yaml`.
When a change alters injected text, registry clauses, or envelope fields, reset
that test and review the snapshot diff across its sections:

- `budget_summary`: real built envelope byte budgets and per-surface character counts.
- `delivery_clauses_index`: distinct `$events` clauses indexed by size and `when` condition.
- `delivery_framing`: inline openings, pointer prompts, and acknowledgement lines.
- `lifecycle_notices`: compaction, fork, status-renewal, restart, and module notices.
- `remedies`: `Stop` and prompt continuation templates across harnesses.
- `wakes`: the lines that wake a session between turns.
- `fork_prompts`: static prompt templates and overhead for background forks.
