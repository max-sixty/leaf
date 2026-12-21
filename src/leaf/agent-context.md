# Agent context delivery

This is the map of every path by which Leaf puts text into an agent's context: what sets
each off, what it carries, what bounds its size, and what doesn't yet. A bound is named
here by its constant, whose value and reason are beside the code.
`tests/model/test_agent_context.py` records the exact strings and sizes ("Budget and
wording review").

`session-lifetime.md` says when each harness wakes and holds a turn.
`../../skills/leaf/references/conversation-loop.md` says what a delivery holds and how
its thread digests are cut down.

## Delivery paths

### Prompt and tool-boundary hooks

- **Hook events**: `UserPromptSubmit`, `PostToolBatch`, `PostToolUse`, `PreInvocation`,
  `message_end`, `turn_end`.
- **Carries**: new input, whole or as a pointer that the agent reads with
  `leaf delivery read`. Each event in it brings the instructions that match its case,
  which are clauses of `$events.handling` and `$events.answering` in the kernel
  registry. With it come the lines queued for the agent (`agent_queue.py`), the agent's
  own tasks on hold and, at a tool boundary, a reminder to renew the line the page shows
  of what the agent is doing. A prompt also says what the agent still owes and which
  pages could not be served.
- **Bounded by** `Harness.hook_context_bytes`, past which a harness wouldn't show the
  model all of it, and by `hook_transport.CONFIRM_WITHIN`, past which the hook might be
  stopped before it recorded the delivery. Either turns the delivery into a pointer. A
  thread's digest is cut to `thread_context.SHOWN` messages. `sessions.STATUS_RENEWAL`
  spaces the reminders.
- **Not bounded**: one long message of the user's, which makes the whole delivery a
  pointer. What a hook says beside a delivery or without one, which is never measured.
  The queue's length, how many tasks on hold are listed, and instructions that repeat
  from one turn to the next.
- **Owners**: `src/leaf/commands/hook_transport.py`, `src/leaf/agents/delivery.py`,
  `src/leaf/log/thread_context.py`, and `src/leaf/agents/codex.py` for Codex.

### Stop hook

- **Hook events**: `Stop`, `agent_before_settle`.
- **Carries**: why the turn goes on, which is an answer or a task still owed, a page
  that nothing watches for input, or a page that couldn't be renewed to this Leaf's
  protocol. Where no watch follows the turn (`Harness.watches_between_turns`), it
  carries new input too.
- **Bounded by** the same limits as the prompt hook. **Not bounded**: how many owed
  items one reason lists.
- **Owners**: `src/leaf/commands/hook_transport.py`.

### SessionStart after compaction

- **Hook events**: `SessionStart`.
- **Carries**: to an agent holding a page, a note naming what compaction removed (the
  skill, its references and `leaf page reference`), and the user's `instructions` from
  `config.toml`.
- **Bounded by** a fixed text, once a compaction. **Not bounded**: `instructions`. A
  user with a long guide should put it in a skill and name the skill there.
- **Owners**: `src/leaf/commands/hooks.py` (`reload_skill`), `src/leaf/base/machine.py`.

### Codex adapter and App Server deliveries

- **Set off by** the Codex adapter and by the website's host, as they start a turn.
- **Carries**: a pointer as the session's next message where `codex queue` takes it, and
  otherwise the whole delivery as the output of a `leaf_delivery` tool call.
- **Bounded by** the pointer's fixed length. **Not bounded**: the whole delivery, which
  is neither measured nor turned into a pointer.
- **Owners**: `src/leaf/agents/codex_adapter.py`, `src/leaf/agents/codex_desktop.py`,
  `worker/leaf_website/server.py`.

### Between-turn wakes and unwatched nudges

- **Set off by** a watch that finds input or something the closed turn left owed, and by
  a nudge where there is no watch.
- **Carries**: one line, the same by either route. It quotes what the user said or
  chose, because Claude Code's auto mode judges the agent's next actions by its user
  turns and would find no request behind them otherwise (`delivery.quoted_input`). For
  owed work it names each item and what the agent can do about it. Where a line queued
  for the agent is what wakes the session, that line is sent as it stands.
- **Bounded by** `wake.MAX_WAKE_ATTEMPTS` in number. **Not bounded**: the quote, which
  is whole on purpose, since a cut one could hide a condition the user made.
- **Owners**: `src/leaf/agents/wake.py`, `src/leaf/commands/session.py`,
  `src/leaf/agents/delivery.py`.

### Background forks

A fork is a second request on the session's own conversation, apart from its main
thread. Only Claude Code has them. Leaf's Python decides each one, and
`hooks/claude-code.ts` runs it (`src/leaf/agents/instructions.py`).

- **The turn-end check** gets its own prompt, excerpts of the Leaf skill, and for each
  page the session holds, what the page asks the user, what the agent has started, and
  the page's words. **Bounded by** `turn_end_check.PAGE_TEXT_CHARS` for each page's
  words. **Not bounded**: the number of pages in one prompt.
- **The line fork**, which writes a progress message in a thread, and **the summary
  fork**, which folds a thread's older messages, get a prompt and the whole of that
  thread. **Not bounded**: the thread.
- **The repair fork** has the conversation already, and gets the stale passages and its
  rules. The main session hears what a fork changed only as a queued line.
- **Owners**: `src/leaf/agents/turn_end_check.py`, `src/leaf/agents/forks.py`,
  `src/leaf/agents/summary_fork.py`, `src/leaf/agents/page_repair.py`.

### Commands the agent runs

- **Carries**: whatever the command prints. The large ones are `leaf wait` and
  `leaf delivery read` (deliveries), `leaf page state`, `leaf page check` with its
  screens, and `leaf page reference` (the vocabulary and instructions of the page's
  packages). `leaf page init`, `leaf page claim` and `leaf server start` add the user's
  `instructions`.
- **Bounded by** `delivery.READ_BYTES`, past which a delivery is read in parts of
  `delivery.READ_CHARS`. `agent_state.HISTORY_LIMIT` caps how many of a thread's
  messages are printed at a time. `leaf page state` leaves out what has ended unless it
  is given `--all`. `screens.MOST_SCREENS` caps the screenshots of each window that
  `leaf page check --render` scrolls.
- **Not bounded**: a page's findings, its open threads and tasks, its events and
  observations, and what `leaf page reference` prints, which grows with the packages
  selected.
- **Owners**: `src/leaf/agents/delivery.py`, `src/leaf/commands/agent_state.py`,
  `src/leaf/pages/render_check/screens.py`, `src/leaf/source/vocabulary.py`.

## Harness limits

Each harness's class in `src/leaf/base/harnesses` states how much hook output it shows
the model (`Harness.hook_context_bytes`) and how Leaf learns that the model has it
(`Harness.delivery_ack`). Each time a hook offers a delivery, it records a
`hook_delivery` observation in the trace of each page concerned (`page-storage.md`,
"Recording outcomes"), with the size of what it offered and, for a pointer, why the
delivery wasn't sent whole.

## Budget and wording review

`tests/model/test_agent_context.py` renders every text that code puts into context, and
indexes the clauses of `$events`, into one snapshot. When a change alters any of it,
regenerate that snapshot and read its diff. Its sections are:

- `budget_summary`: the size of real deliveries, and of the text each path above adds.
- `delivery_clauses_index`: each distinct clause, its size and when it applies.
- `delivery_framing`: the words around a delivery or a pointer.
- `lifecycle_notices`: notes on compaction, forks, the status line and restarts.
- `remedies`: what a prompt or a Stop says is owed.
- `wakes`: the lines that wake a session.
- `fork_prompts`: each fork's fixed prompt.
