# File or triage an issue

Open work on Leaf lives in GitHub issues. An issue's labels and assignee tell Tend
(`leaf-agent`), `/fan-out-backlog` and local sessions whether to work it, so a label
that misstates where an issue stands sets an agent working on something the
maintainer parked, or leaves work nobody picks up.

Whoever files or triages an issue weighs it against the current focus (root
`AGENTS.md`, "Current focus") and labels work outside it `etc`. An open issue carries
at most one queue label:

- **No queue label** — active work. Tend triages it on open, attempts a fix, and
  retries stalled work on its weekly sweep.
- **`backlog`** — queued for the maintainer, local sessions, or
  `/fan-out-backlog`. Tend works it only when explicitly mentioned
  (`@leaf-agent`).
- **`etc`** — someday or waiting on a stated trigger. `/fan-out-backlog` leaves it
  alone, and Tend works it only when mentioned.

Tend's weekly run closes `backlog` and `etc` issues that are settled and comments on
those whose trigger fired or whose facts moved, but builds none of them.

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

An issue's title is an outcome, not an implementation plan. While its design is under
way, a linked note can hold the evidence and detailed brief; closing the issue as
`postponed` moves that note's content into the issue and deletes the note. Completed
work lives in closed issues and git history, and rejected ideas in a closed issue or
the relevant research note.
An item marked **Unconfirmed** rests on a reading nobody has run or a design nobody
has tried; settle that before building it.

To list the backlog items open to an agent that no pull request has claimed:

```bash
gh issue list --search "label:backlog no:assignee -linked:pr"
```

An agent that takes an item opens its pull request early, as a draft if need be,
with `Closes #N` in the body, so the query above stops listing it for the next
agent.
