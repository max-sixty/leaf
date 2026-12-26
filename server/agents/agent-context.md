# Agent context delivery

Every way that text from Leaf reaches an agent, or a model request that Leaf makes for
one. Each line says when, what the text is, and which function or file holds the words.
[session-lifetime.md](session-lifetime.md) says when Leaf wakes a session and when Stop
keeps a turn going.

## Delivery paths

### Hooks

- **A prompt** (`UserPromptSubmit`, `PreInvocation`, `message_end`, `turn_end`): the
  user's new input, whole or as a pointer to read (`delivery.ts`), with the clauses of
  `$events.handling` and `$events.answering` in the kernel registry that fit each event.
  Also what the agent owes or has running, and what is wrong with a page (`remedies` in
  `hook-transport.ts`).
- **A tool boundary** (`PostToolBatch`, `PostToolUse`, `PreInvocation`): new input the
  same way.
- **Either of those**: the lines queued since the last one. A command queues what it
  noted (`agent-queue.ts`), and Leaf what its forks wrote, changed or found
  (`turn-end-check.ts`, `page-repair.ts`, `summary-fork.ts`). A prompt also queues a
  line where the session has moved to a worktree its own list leaves out
  (`session-changes.ts`).
- **Stop** (`Stop`, `agent_before_settle`), except on Claude Code, where it only closes
  the turn: why the turn goes on (`remedies` again), with new input where no watch
  follows the turn.
- **A session's start** (`SessionStart`): after a compaction, what to read again and the
  user's `instructions` from `~/.config/leaf/config.toml`, if the session holds a page
  (`reloadSkill` in `hooks.ts`). In a session that a conversation was moved to, the
  pages it couldn't take (`takeMoved` in `reconnect.ts`).

### Turns that Leaf starts

- **A wake between turns**, from a watch or a nudge: one line for new input or for what
  the last turn left owed, each quoting the user whole (`wake.ts`).
- **A turn on Codex**: a pointer through `codex queue` (`deliveryPointerXml` in
  `delivery.ts`), or, from the website's host, the whole delivery as a tool output, with
  what the site does with the agent's words. Where that turn leaves an update unanswered,
  the host starts one more, to say so (`POSTED_WORDS` and `settle` in
  `worker/server/agent.ts`).
- **A new conversation on leaf.page**: what differs there from a page at home
  (`worker/hosted-agent.md`), the skill's files for answering on an existing page, and
  the page's source (`SKILL_FILES` in `worker/server/agent.ts`). The site's pages also
  select a package that replaces the clauses on how to answer to match
  (`worker/hosted-agent/`).

### Background forks

Only Claude Code has these. Each sends the session's conversation again with a prompt,
and adds nothing to the conversation.

- **The turn-end check**, as a turn ends: `turn-end-check.ts`.
- **The line fork**, when the user writes in a thread: `forks.ts`.
- **The summary fork**, beside a line fork in a long thread: `summary-fork.ts`.
- **The repair fork**, for stale passages the check found: `page-repair.ts`.

### Requests without the conversation

- **An ask's writer**, when the turn-end check finds a question to put to the user:
  `turn-end-check.ts`.
- **A thread's title**, for a thread the user opened: `thread-titles.ts`.
- **A widget's request**: the text and instructions its code sends
  (`server/agents/inference/index.ts`).

### Commands and files the agent reads

- **A delivery**: `leaf wait` and `leaf delivery read`.
- **Any other command's result**, the largest being `leaf page state`, `leaf page check`
  with its screens, `leaf page events` and `leaf page observations`.
- **The packages' vocabulary and instructions**: `leaf page reference`.
- **The user's `instructions`** again: `leaf page init`, `leaf page claim` and a
  session's `leaf server start`.
- **Refusals and advice**, from any command: `findings.ts` and `page-ops.ts`.
- **On Codex**, the description of the tool that runs `leaf` outside the sandbox
  (`RUN_TOOL` in `mcp.ts`).
- **The Leaf skill** and its references: `skills/leaf/SKILL.md`.
- **On Claude Code**, a note that the session was renamed, if the user has Leaf count
  what waits on them in its name (`questionsTitle` in `claude-code.ts`).

## Size

A hook sends a delivery as a pointer past its harness's `hookContextBytes`, which Pi
leaves unset, or when its time is nearly out (`CONFIRM_WITHIN_MS` in
`hook-transport.ts`). A thread in a delivery shows `SHOWN_MESSAGES` messages
(`delivery.ts`), and up to as many more that hold a widget. The turn-end check gets
`PAGE_TEXT_CHARS` characters of each page (`turn-end-check.ts`).

Nothing bounds a message, a wake, the queued lines, what a hook says without a delivery
or beside a pointer, a delivery that a command prints or that starts a turn on Codex, a
thread in a fork's prompt, the user's `instructions` or a whole page's state.
