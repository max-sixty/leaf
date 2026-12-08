# TODO

## Biggest current challenges

- **Improve and simplify Leaf's core.** This is the current focus, alongside the
  work bringing Effect UI up to par. Work that makes the core better and simpler,
  or makes widgets and packages easier to write, comes first. Small refinements to
  existing widgets matter less. A change that needs a complication in the core is
  unlikely to land unless the case can be used to make the core better.
- **Improve our outputs against a standard HTML output.** The
  [recovered comparison](agent-usability-evals.md#recovered-codex-comparison-2026-10-14)
  measures complete authoring and feedback cycles on saved Leaf and HTML pages.
  Use task-specific evidence to decide which compositions help, and measure current
  authoring time before adding more widgets or instructions.
- **Simplify the harness, host, and CLI workflow.** Make feedback delivery and
  agent wake-up reliable, including Codex's message back into the session and
  Claude Code's potentially overcomplicated state machine.
- **Make tasks and work in progress clear.** Find a robust state model that
  users can understand: what is running, waiting, blocked, or complete, and
  whose next move it is.
- **Keep authored pages flexible.** Find the useful middle ground between
  unrestricted HTML and brittle templates, especially for workspaces.
- **Make page-level Threads easy to create and use.** Give users a clear way
  to start, find, and continue conversations about the whole page.
- **Build coherent UI without repeated patches.** Improve the layout and
  interaction mechanisms so each new case does not require another fix.
- **Reduce the burden of tests.** Tests now take long enough to meaningfully
  slow development. Reduce their runtime and the work needed to run them while
  preserving useful coverage. `notes/shift-watch-cost.md` records the shift
  watch's idle-cost evidence and remaining optimization questions.
  Sharing one page across a test's cases (`tests/AGENTS.md`, "One page for the
  cases that can share it") reaches only cases that leave the log and the page's
  own UI alone, so most of the time spent opening pages needs each opening to
  cost less.

## Backlog

Open work outside "Biggest current challenges" lives in GitHub issues. Whoever
files or triages an issue weighs it against those challenges, the first above
all, and labels work outside them `etc`. An open issue carries at most one queue
label, which tells Tend (`leaf-agent`) whether to work it:

- **No queue label** — active work. Tend triages it on open, attempts a fix, and
  retries stalled work on its weekly sweep.
- **`backlog`** — queued for the maintainer, local sessions, or
  `/fan-out-backlog`. Tend leaves it alone unless explicitly mentioned
  (`@leaf-agent`).
- **`etc`** — someday or waiting on a stated trigger. Both Tend and
  `/fan-out-backlog` leave it alone.

Closed issues waiting on a trigger carry **`postponed`** (reopen only when the
trigger in the closing comment fires). Theme labels, such as `ux` and
`agent-experience`, and kind labels (`bug`, `enhancement`) are informational
(`gh label list`) and ignored by Tend.

An issue assigned to Max (`max-sixty`) waits on his decision, review, or
go-ahead, and its body or latest comment says which. Whoever takes up his answer
unassigns him. Every unassigned `backlog` item is open to an agent working
unattended; an agent that finds an unassigned item needing Max's decision
assigns him.

To hand a `backlog` or `etc` issue to Tend later, comment `@leaf-agent` (or
remove the label, then close and reopen it): editing labels alone does not start
triage or notify the bot.

An issue's title is an outcome, not an implementation plan; linked notes hold
the evidence and detailed briefs. Completed work lives in closed issues and git
history, and rejected ideas in a closed issue or the relevant research note. An
item marked **Unconfirmed** rests on a reading nobody has run or a design nobody
has tried; settle that before building it.

To list the backlog items open to an agent that no pull request has claimed:

```bash
gh issue list --search "label:backlog no:assignee -linked:pr"
```

An agent that takes an item opens its pull request early, as a draft if need be,
with `Closes #N` in the body, so the query above stops listing it for the next
agent.
