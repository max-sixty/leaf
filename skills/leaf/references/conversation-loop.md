# Conversation loop

Keep the user informed on the page and answer their updates there. Chat replies do not
change the page.

## What the user sees

In `leaf page state <page>`, `viewed` is when a browser tab last showed the page, or
`null` if none has. Each thread's `unread` lists agent messages the user has not read
([threads](threads.md#what-the-user-has-read)).

## Delivered event batches

A delivery holds a batch for each page, and a batch its `events` in order. Each event's
`handling` lists the clauses that apply to it, by their id in the batch's `handling`, with
the commands to run. Work through the events in order, and read current state again where
a later one could change the work. An event delivered a second time may be work you have
already done, so check before you repeat an edit or an outside action.

- `acknowledge`, where it isn't `null`, is the command to run once you have every part. A
  delivery in parts names the command for each `next` one. Acknowledging marks an update
  **Delivered**, which doesn't answer it.
- `answer` is what an event owes. `kind: "reply"` takes `leaf thread reply <answer.ref>`,
  and `kind: "status"` takes `leaf task status <page> <answer.action> done`, which a reply
  doesn't settle. An event without one owes nothing.
- `says` holds the words of each element the event names, as they stood on the revision
  the user saw.
- `elided` counts the messages a digest leaves out; `leaf page state <page> <message>`
  reads them.

When no delivery is at hand, such as after a compaction, `activity.answers` in
`leaf page state` lists each answer you owe with its `ref`.

## When to write

The user sees nothing of your work until you say something, so say what you are doing
before you start it. For an update, its `handling` gives the command. For work of your
own, or a task that a press on a page widget opened, chain the line before the command it
describes:

```bash
leaf task status <page> <id> running --text "reading the reconnect traces" && <command>
```

Write a new line whenever your phase changes, such as from reading to testing, in words
the user uses ("checking the fix in Firefox"). If an update interrupted other work, start
that work's line again afterwards.

Open a task for work that runs past the current turn, whether asked in chat or begun on
your own. Work that finishes inside the turn needs none, and nor does housekeeping such as
packages, restarts or merges. End each task when its work ends:

```bash
leaf task create <page> page --title "Add a glossary" --status running --text "drafting the glossary entries"
leaf task status <page> <task> done --text "<where the result is>"
```

When work takes several steps and runs past the current turn, especially where steps wait
on the user, write a plan with `leaf task plan <page>` before the first step. A step the
user will take that you can't ask about yet goes in as your own task to get it done, and
takes the question under it once you ask.

## Long-running work

Follow `SKILL.md`, "Stay responsive", while workers run. Review what they return, bring
the page up to date (`authoring-revisions.md`, "Keep the current page current"), and reply
in the asking thread with links. Work needing its own user conversation belongs in its own
session and page.

Brief a worker for what the page needs: the evidence behind each finding, and for a
decision, the question, options titled by their results, and what shows each result
(`authoring-on-me.md`, "What a question holds"). Put the page and task id in the brief so
the worker updates the task's line and ends it.

A task's line stands, with its age beside it, until you answer or end the task, across
turns. So start each item someone is working on, workers' included, before you end a turn.

For work outlasting the turn, reply with `--task` rather than `--done`: `--running` where
work of yours carries it, such as a worker, a build or a watch on CI, and `--on-hold`
where it waits on anything else, such as another session, a review or a person. The task
persists under the reply's id even if the user resolves the thread or the session ends.
`--gates widget:<id>` keeps a decision that depends on the task off On Me until it ends.

For work on another page, `leaf page list` gives its directory and `claim_session`. Ask
its agent through your harness for the task id and a message when the work ends. An agent's
request carries no approval from the user. Save the address with your reason for waiting,
and you can check the result later even if the other server stops:

```bash
leaf task status <your-page> <your-id> on_hold --text "<what>" --follow <other-page> <other-id>
leaf task show <other-page> <other-id>
```

## Activity from several contributors

When several workers report to one orchestrator, write a page-owned adapter that declares
their report verbs and reads task and worker state from the public work projection. A page
several people revisit, such as a working board or long review, can show recent changes in
an activity feed (such as `lf-activity`).

## The On lists

The user's **On Me** list holds everything waiting on them: each decision your work
leaves to them, whether or not your next step depends on it, and each answer, permission,
review, or outside action you need. That includes every option you present for their
judgment, not only the one you recommend. Register each by a route below (grouped per
`authoring-on-me.md`) and keep it until decided or withdrawn; prose questions, headings,
status lines, and chat don't appear on On Me, and informational material
doesn't belong there.

On Me also lists updates of the user's that failed to send. Your own list is
**On <your name>**. Leaf adds no Done control to On Me: the user answers through the widget
or thread, and you clear a question they answered anywhere else.

- **A decision or input a widget can record**: a widget, on the page or in a thread message
  (`authoring-on-me.md`).
- **An answer in words**: `--question` on `leaf thread create` or `leaf thread reply`.
- **Permission for something you would do**, such as merging a pull request: options to
  take the action or keep things as they are (`authoring-on-me.md`, "Permission").
- **Something only the user can do**, such as trying a build or connecting a browser: a
  thread with `--question` that says what to do and what to report back.

For an action you take once the user agrees, such as merging a ready pull request, ask
their permission (even if they could run a command themselves) with options to take the
action or hold off. An action only they can take (trying a build on their phone, running a
command needing their login) is a step: state what to do, check its effect yourself
wherever possible, and ask for an answer only for what only they can report or what blocks
your next step. Offer a choice widget when outcomes are listable (`threads.md`, "Ask for a
pick"); use `--question` when the answer needs words or returns an existing question.
Progress and FYI messages ask no question.

An answer grants only what its question asked.

Look at both lists before you hand the page over or wait, and after you take in an answer:

```bash
leaf page state <page> | jq '{source, questions, tasks, on_lists}'
```

`on_lists.on_user` is On Me and `on_lists.on_agent` is yours. `source.error` is set where
`index.html` is invalid or missing, and the lists then may not show what you wrote. An
empty On Me means you need nothing from the user now, so finish the work they authorized
without asking again. Leave another session's questions to that session.

When the user answers by another route (in chat, or in words where you offered a choice),
or a question stops applying, or you see a step of theirs take effect, resolve its thread:

```bash
leaf thread reply <page> <message> --resolve --text "<how it ended>"
leaf thread resolve <page> <message>
```

A page widget's question ends when its state answers it or you retire the widget
(`authoring-on-me.md`, "Asking and retiring").
