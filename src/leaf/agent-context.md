# Agent context delivery

Every way that text from Leaf reaches an agent, or a model request that Leaf makes for
one. Each line says when, what the text is, and which function or file holds the words.
`session-lifetime.md` says when Leaf wakes a session and when Stop keeps a turn going.

## Delivery paths

### Hooks

- **A prompt** (`UserPromptSubmit`, `PreInvocation`, `message_end`, `turn_end`): the
  user's new input, whole (`delivery.inline_context`) or as a pointer to read
  (`delivery.pointer_context`), with the clauses of `$events.handling` and
  `$events.answering` in the kernel registry that fit each event. On Codex the input
  waits for a tool boundary or Stop. Also what the agent owes or has running, and what
  is wrong with a page (`hook_transport.remedies`).
- **A tool boundary** (`PostToolBatch`, `PostToolUse`, `PreInvocation`): new input the
  same way, and a reminder to renew a status line (`hook_transport.status_reminders`).
- **Either of those**: the lines queued since the last one. A command queues what it
  noted (`agent_queue.tell`), and Leaf what its forks wrote, changed or found
  (`turn_end_check.py`, `page_repair.py`, `summary_fork.py`) and why it held back a
  page's renewal (`vendoring.follow_copy`).
- **Stop** (`Stop`, `agent_before_settle`), except on Claude Code, where it only closes
  the turn: why the turn goes on (`hook_transport.remedies`), with new input where no
  watch follows the turn.
- **A compaction** (`SessionStart`): what to read again, and the user's `instructions`
  from `~/.config/leaf/config.toml`, if the session holds a page
  (`hooks.reload_skill`).

### Turns that Leaf starts

- **A wake between turns**, from a watch or a nudge: one line for new input
  (`wake.input_line`) or for what the last turn left owed (`wake.left_line`), each
  quoting the user whole (`delivery.quoted_input`), or a queued line as it stands.
- **A turn on Codex**: the whole delivery as a `leaf_delivery` tool output, from the
  desktop app or the website's host (`codex.app_server_turn_start_params`), or a pointer
  through `codex queue` (`delivery.delivery_pointer_xml`).
- **A new conversation on leaf.page**: where the agent is and what its work covers
  (`worker/leaf_website/hosted-agent.md`).

### Background forks

Only Claude Code has these, and none where the user set `own_model_calls = false`
(`machine.own_model_calls`). Each sends the session's conversation again with a prompt,
and adds nothing to the conversation.

- **The turn-end check**, as a turn ends: `turn_end_check.fork_prompt`.
- **The line fork**, when the user writes in a thread: `forks.line_prompt`.
- **The summary fork**, beside a line fork in a long thread: `summary_fork.prompt`.
- **The repair fork**, for stale passages the check found: `page_repair.prompt`.

### Requests without the conversation

- **An ask's writer**, when the turn-end check finds a question to put to the user:
  `turn_end_check.writer`.
- **A thread's title**, for a thread the user opened: `thread_titles.title_request`.
  Where the user set `own_model_calls = false`, Leaf takes the title from the thread's
  opening words instead.
- **A widget's request**: the text and instructions its code sends (`llm.generate`).

### Commands and files the agent reads

- **A delivery**: `leaf wait` and `leaf delivery read` (`delivery.delivery_reading`).
- **Any other command's result**, the largest being `leaf page state`
  (`agent_state.py`), `leaf page check` with its screens (`screens.py`),
  `leaf page events` and `leaf page observations`.
- **The packages' vocabulary and instructions**: `leaf page reference`
  (`vocabulary.cmd_reference`).
- **The user's `instructions`** again: `leaf page init`, `leaf page claim` and a
  session's `leaf server start` (`machine.user_instructions`).
- **Refusals and advice**, from any command: `findings.py`.
- **On Codex**, the description of the tool that runs `leaf` outside the sandbox
  (`mcp_tool.TOOL_SCHEMA`). It returns what the command printed.
- **The Leaf skill** and its references: `skills/leaf/SKILL.md`.
- **On Claude Code**, a note that the session was renamed, if the user has Leaf count
  what waits on them in its name (`claude_code.on_me_title`).

## Size

A hook sends a delivery as a pointer past `Harness.hook_context_bytes`, which Pi leaves
unset, or, on every harness but Codex, when its time is nearly out
(`hook_transport.CONFIRM_WITHIN`). A thread in a delivery shows `thread_context.SHOWN`
messages, and up to as many more that hold a widget. A delivery past
`delivery.READ_BYTES` is read in parts. The turn-end check gets
`turn_end_check.PAGE_TEXT_CHARS` characters of each page.

Nothing bounds a message, a wake, the queued lines, what a hook says without a delivery
or beside a pointer, a delivery that starts a turn on Codex, a thread in a fork's
prompt, the user's `instructions` or a whole page's state.

## Budget and wording review

`tests/model/test_agent_context.py` records the words and sizes in one snapshot. When a
change alters any, regenerate it and read its diff. Its sections are `budget_summary`,
`delivery_clauses_index`, `delivery_framing`, `lifecycle_notices`, `remedies`, `wakes`
and `fork_prompts`.
