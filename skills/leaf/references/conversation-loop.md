# Conversation loop

Keep the user informed on the page and answer their updates there. Chat replies do not
change the page.

## What the user sees

In `leaf page state <page>`, `viewed` is when a browser tab last showed the page, or
`null` if none has. Each thread's `unread` lists agent messages the user has not read
([threads](threads.md#what-the-user-has-read)).

## Delivered event batches

A delivery holds a batch for each page, and a batch its `events` in order. An event's
`handling` lists clause ids, and the delivery's `handling` gives each clause's text, with
the commands to run. An id such as `h1` belongs to the JSON it's read in: rereading a
delivery after one of its pages is gone can change what `h1` means. When passing an event
to a worker that hasn't read this delivery, include the text of every clause the event
names, in order, and no others.

Work through the events in order, and read current state again where a later one could
change the work. An event delivered a second time may be work you have already done, so
check before you repeat an edit or an outside action.

- An event without `answer` needs no reply from you. It may be something the user
  changed before they wrote to you, such as a draft they saved, whose `detail` holds its
  words as they now stand and `words` the paragraphs they changed.
- `replaced` lists updates of the delivery that no longer stand, because the user or a
  revision changed them. Don't act on them: `events` holds what stands in their place.
- `excerpts` holds the words of each element the event names, as they stood on the
  revision the user saw, and `names` what each is called. The list a card moved to is
  only named. Neither holds an element whose words the event sets, such as a saved draft.
- `elided` counts the messages left out of a long thread.
  `leaf page state <page> <message>`, with any message's id, reads the first 50, and
  `--after <history.next_after>` the next.

When no delivery is at hand, such as after a compaction, `activity.answers` in
`leaf page state` lists each answer you owe, with the `ref` to reply to or the user's
press to settle.

## When to write

The user sees nothing of your work until you say something, so post a line on what you
are doing before you start it. For something the user sent, its `handling` gives the
command that posts the line. For a task, yours or one the user opened by pressing a page
widget, the line is the task's status, set in the same command as the work:

```bash
leaf task status <page> <id> running --text "Reading the reconnect traces" && <command>
```

Write it in words the user uses ("Checking the fix in Firefox"). If an update interrupted
other work, start that work's line again afterwards.

`SKILL.md`, "Author the page", opens and ends a task. Work that finishes inside the turn
needs none unless an answer already promised it, and nor does housekeeping such as
packages, restarts or merges.

When work takes several steps and runs past the current turn, especially where steps
wait on the user, open a task for the whole of it before you start, and one for each
step that will outlast the turn. Give each step the whole task's id as `--parent`, and
any task or question that comes up on the way, since no later command can add it.

```bash
leaf task create <page> page --title "Choose the chart library"
leaf task create <page> page --title "List what each can draw" --parent <task> --status running --text "Reading their docs"
leaf task create <page> page --title "Time both on the sales data" --parent <task> --status later
leaf thread create <page> --title "Chart library" --question --parent <task> --text "…"
```

Where a widget on the page asks one of the questions, add the task to its markup, also
when the widget was there before the task: `<lf-options id="library" goal="<task>">`.

The user sees the steps under the task's title, with how many are done. Where a later
step is the user's and it is too early to ask, put it in as a task of yours, such as “Get
the build tried on a phone”, and give the question that task as its parent once you ask.
End the whole task once its steps have ended, since neither ends the other.

## Long-running work

Follow `SKILL.md`, "Stay responsive", while workers run. Review what they return, bring
the page up to date (`authoring-revisions.md`, "Keep the current page current"), and
reply in the asking thread with links. Work needing its own user conversation belongs in
its own session and page.

Brief a worker for what the page needs: the evidence behind each finding, and for a
decision, the question, options titled by their results, and what shows each result
(`authoring-questions.md`, "What a question holds"). Put the page and task id in the brief
so the worker updates the task's line and ends it. A subagent that reviews code gets the
brief in `page-authoring.md`, "Code reviews on a page", instead.

Where your work is in Git worktrees other than the one you work in, such as your
subagents', or in branches on `origin` with no worktree here, name them all with
`leaf session set`, so that the user can see what the session has changed.

A status line stays on the page across turns, with its age beside it, until you answer
the update, end its task or run `leaf wait`. So before you end a turn, mark as `running`
each item that you or your workers are still carrying.

Where the work an update asks for outlasts the turn, leave the update unanswered and keep
its status line current until you have something to tell the user. Where you can answer
now and owe more, reply with `--task` rather than `--done`. The reply opens the task. Add one of two flags.
`--running` says that you are on it now, or that something of yours carries the work,
such as a worker, a build or a watch on CI. `--on-hold` says that it waits on anything
else, such as another session, a review or a person. The task persists under the reply's
id even if the user resolves the thread or the session ends. Where the answer to a
question has to wait for the task, such as one whose options it redraws, `--blocks <id>`
keeps that question out of Questions until the task ends.

When your work waits on another session's page, `leaf page list` gives the session that
holds it (`claim_session`). Ask its agent through your harness for a message when the
work ends. What another agent asks of you carries no approval from the user.

### New material

For substantial new material after a long session, including a full rewrite of a document
shown on the page, start an author subagent without this session's history, so that it
works from the material rather than from earlier drafts. Hand it the reader's question,
what the page is for and has to hold, the material behind each claim, the page's
vocabulary, `references/page-authoring.md`, any `user_instructions` and a fresh output
directory (`mktemp -d`), and leave the design to it. Keep the live page with you and
integrate the returned files.

## Activity from several contributors

A page several people revisit, such as a working board or long review, can show recent
changes in an activity feed (such as `lf-activity`).

## Questions and Tasks

The user's **Questions** list holds everything waiting on them: each decision your work
leaves to them, whether or not your next step depends on it, and each answer, permission,
review, or outside action you need. That includes every option you present for their
judgment, not only the one you recommend. A choice that stands isn't waiting on them, so
saying what another would mean, or that they can still switch, asks nothing. Register each
by a route below (grouped per `authoring-questions.md`) and keep it until decided or
withdrawn; prose questions, headings, status lines, and chat don't appear in Questions,
and informational material doesn't belong there. Neither does how they reach the page
itself, as from a phone: chat settles that.

Questions also lists updates the user needs to send again. Your own list is
**Tasks**. Leaf adds no Done control to Questions: the user answers through the widget or
thread, and you clear a question they answered anywhere else.

- **A decision or input a widget can record**: a widget, on the page or in a thread
  message (`authoring-questions.md`).
- **An answer in words**: `--question` on `leaf thread create` or `leaf thread reply`.
- **Permission for something you would do**, such as merging a pull request: options to
  take the action or keep things as they are (`authoring-questions.md`, "Permission").
- **Something only the user can do**, such as trying a build or connecting a browser: a
  thread with `--question` that says what to do.

For an action you take once the user agrees, such as merging a ready pull request, ask
their permission (even if they could run a command themselves) with options to take the
action or hold off. An action only they can take (trying a build on their phone, running a
command needing their login) is a step: state what to do, check its effect yourself
wherever possible, and ask for an answer only for what only they can report or what blocks
your next step. Offer a choice widget when outcomes are listable (`threads.md`, "Ask for a
pick"); use `--question` when the answer needs words or returns an existing question.
Progress and FYI messages ask no question.

An answer grants only what its question asked.

Look at both lists before you hand the page over or wait, and after you take in an
answer:

```bash
leaf page state <page> | jq '{source, questions, tasks, work_lists}'
```

`work_lists` is what the page shows: `questions` in it is the user's list and `tasks`
yours. The `questions` and `tasks` beside it hold every open record, and with `--all`
the ended ones too.
`source.error` is set where `index.html` is invalid or missing, and the lists then may
not show what you wrote. An empty Questions list means you need nothing from the user
now, so finish the work they authorized without asking again. Leave another session's
questions to that session.

When the user answers a thread's question by another route (in chat, or in words where
you offered a choice), when it stops applying, or when you see that they have done the
step it asked for, resolve the thread, with a closing message or without one:

```bash
leaf thread reply <page> <message> --resolve --text "<how it ended>"
leaf thread resolve <page> <message>
```

A page widget's question ends when its state answers it or you retire the widget
(`authoring-questions.md`, "Asking and retiring").
