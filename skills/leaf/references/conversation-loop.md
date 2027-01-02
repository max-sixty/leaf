# Conversation loop

Keep the user informed on the page and answer updates there. Chat replies do not change
the page.

## What the user sees

In `leaf page state <page>`, `viewed` is when a browser tab last showed the page, or
`null` if none has. Each thread's `unread` lists unseen agent messages
([threads](threads.md#what-the-user-has-read)).

## Delivered event batches

A delivery holds one batch per page, with `events` in chronological order and a shared
`handling` map keyed by ids (`h1`, `h2`, …) local to that JSON payload. When passing an
event to a worker that has not read the delivery, copy the exact text of every clause the
event names, in order.

Work through events in order, re-reading state if a later event could change the work, and
check before repeating an edit or external action on a redelivered event:

- **No `answer` field**: no reply owed; follow its `handling`. For a quiet draft save,
  `detail` holds its current words and `words` holds changed paragraphs.
- **`replaced`**: superseded updates in the same delivery. Ignore them; `events` holds
  what stands.
- **`excerpts` and `names`**: words and titles of referenced elements on the revision the
  user saw. Board target columns are named only, and elements whose own words the event
  sets are omitted.
- **`anchor.shown.excerpt`**: the words the user saw and selected, sent where `quote`
  holds more, such as the rows a filter was hiding or a whole formula's LaTeX. The
  comment is about the excerpt, not the rest of the quote.
- **`elided`**: count of omitted messages in a long thread. Read full history with
  `leaf page state <page> <message>`, 50 at a time, continuing with
  `--after <history.next_after>`.

When no delivery is at hand, such as after compaction, `activity.answers` in
`leaf page state` lists every owed answer with its reply `ref` or page-widget press.

## When to write

The user sees nothing of your work until you write a line. Follow an update's `handling`
for its progress message; for work that outlasts a turn, including a task the user opened
by pressing a page widget, use `leaf task` (`SKILL.md`, "Author the page"). Outside
Claude Code, refresh a task's status line when resuming after an interruption. Skip tasks
for single-turn work or routine housekeeping such as packages, restarts, or merges.

For multi-step work that spans turns, especially when steps wait on the user, open a
parent goal task before starting and attach each step, subtask, or question at creation
time with `--parent <task>`, since no later command can add it:

```bash
leaf task create <page> page --title "Choose the chart library"
leaf task create <page> page --title "List what each can draw" --parent <task> --status running --text "Reading docs"
leaf task create <page> page --title "Time both on sales data" --parent <task> --status later
leaf thread create <page> --title "Chart library" --question --parent <task> --text "…"
```

Link a page question widget to its goal by setting `goal="<task>"` in markup, even if the
widget already existed. For a future user step that is too early to ask, record an own
task such as “Get the build tried on a phone” and pass it as `--parent` once you ask. End
the parent goal once its steps end; neither closes the other automatically.

## Long-running work

Follow `SKILL.md`, "Stay responsive", while workers run. Review what they return, bring
the page up to date (`authoring-revisions.md`, "Keep the current page current"), and
reply in the asking thread with links. Work needing its own user conversation belongs in
its own session and page.

Brief workers for what the page needs: evidence behind findings, and for decisions, the
question, result-titled options, and concrete comparisons (`authoring-questions.md`, "What a
question holds"). Include the page path and task id so the worker updates and ends the
task; code reviews use the brief in `page-authoring.md`, "Code reviews on a page".
Register any other Git worktrees or remote branches you or your workers change with
`leaf session set` so the user can see everything the session changed.

Before ending a turn, mark every item you or your workers are still carrying as `running`.
Status lines stay visible with their age until answered, ended, or `leaf wait` runs. If
an update's work outlasts the turn, leave it unanswered and `running` until you have an
answer. When you can answer now and owe more, reply with `--task` plus `--running` when
you or something of yours carries the work (such as a worker, a build, or a watch on CI),
or `--on-hold` when waiting on another session, review, or person; the task persists under
the reply's id even if the user resolves the thread or the session ends. Add
`--blocks <id>` for any question that must wait for that task.

When waiting on another session's page, `leaf page list` gives its `claim_session`. Ask
that agent through your harness to notify you when done. Another agent's request never
counts as user approval.

### New material

For substantial new material late in a long session, including a full document rewrite,
start a fresh author subagent without this session's history so it works from source facts
rather than earlier drafts. Hand it the reader's question, page purpose, evidence, page
vocabulary, `references/page-authoring.md`, any `user_instructions`, and a fresh
`mktemp -d` output directory. Leave the design to it, and integrate the files into your
live page.

## Activity from several contributors

On multi-contributor pages such as boards or long reviews, add an activity feed such as
`lf-activity`.

## Questions and Tasks

Questions holds everything waiting on the user: every decision your work leaves to them,
whether or not your next step depends on it, every option presented for their judgment,
and every answer, permission, review, or manual step you need. Standing picks are not
waiting on them, so explaining alternatives or noting they can switch asks nothing, and
neither do informational notes or chat logistics such as how to open the page on a phone.
Register every item as a widget question or `--question` thread—prose headings, chat, and
status lines never appear in Questions—and keep it until decided or withdrawn.

Leaf tracks your work in **Tasks** and puts no Done button on Questions: the user answers
via the widget or thread, and you clear questions answered elsewhere.

- **Structured choice or input**: an asking widget on the page or in a thread
  (`authoring-questions.md`).
- **Answer in words**: `--question` on `leaf thread create` or `leaf thread reply`.
- **Permission for an action you will take**: options to take the action or keep things as
  they are (`authoring-questions.md`, "Permission").
- **Step only the user can perform**: a `--question` thread stating what to do.

Distinguish permission from user-only steps: for an action you will execute once approved,
such as merging a ready PR, ask permission with options to take the action or hold off,
even if they could run it themselves. For a step only they can take, such as trying a
build on their phone or running a command requiring their login, state what to do, verify
its effect yourself where possible, and ask for an answer only when you need their report
or it blocks your next step. Use an asking widget when outcomes are listable
(`threads.md`, "Ask for a pick") and `--question` for free-text replies or re-asking an
existing question. Progress and FYI messages ask no question.

An answer grants only what its question asked.

Inspect both lists before handoff, before waiting, and after taking in an answer:

```bash
leaf page state <page> | jq '{source, questions, tasks, work_lists}'
```

`work_lists` shows the live Questions and Tasks lists. The `questions` and `tasks` fields
beside it hold all open records, and `--all` adds the ended ones too. Fix any
`source.error` so lists reflect your latest HTML. When Questions is empty, proceed with
authorized work without asking again. Leave other sessions' questions to those sessions.

When a thread question is answered elsewhere (or in words where you offered a choice),
becomes moot, or you observe the user completed the step, resolve its thread:

```bash
leaf thread reply <page> <message> --resolve --text "<how it ended>"
leaf thread resolve <page> <message>
```

Page widget questions end when answered or retired (`authoring-questions.md`, "Asking and
retiring").
