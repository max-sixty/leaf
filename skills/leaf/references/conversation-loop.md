# Conversation loop

Keep the user informed on the page and answer their updates there, following each event's
`handling`. Chat replies do not change the page. [SOUL.md](../SOUL.md) says what the user
can count on. Say what you are doing before you do it ("When to write").

## A page that stays current

Whenever the user returns, the page should be the one you would write today for the work
as it now stands. Each time the work moves on, as when the user redirects it, work lands, a
decision is acted on or your understanding changes, reread the whole page and bring all of
it up to date in that revision, rather than amending the sentences that mention the change.
`authoring-revisions.md` says how to revise a page the user has seen, and what of it to
keep. A revision answering a user's message goes straight to the reply, which checks the
saved source and refuses errors. Stamp checkpoints and end the page as
`page-checkpoints.md` says.

For substantial new material, such as a new section or a full rewrite of a document the
page shows, start an author subagent, without this session's history where a brief can give
it what it needs, so that it works from the material rather than from earlier drafts. Hand
it the reader's question, the material behind each claim, the page's vocabulary, `SKILL.md`,
any `user_instructions` and a fresh output directory (`mktemp -d`). Keep the live page with
you and integrate the files it returns.

## Staying responsive

The parent session owns the Leaf conversation: answer the user, keep the page current, and
direct workers doing substantive research, editing and testing. Keep direct answers, small
edits, and review and integration of worker results with you. Having more work to do is a
reason to delegate it while you remain available for the user's next move.

New input from the page reaches you only between your steps, so while you hold a page, keep
each step you wait on to about a minute. Run a longer command, or a wait on CI or on your
own background work, in the background. While it runs, end your turn if your harness wakes
you when it finishes, and otherwise check on it a minute at a time. A fork you give a thread
message to keeps each step it waits on to a minute too, since the thread's later messages
that you send it reach it only between its own steps.

## Preferences and problems

When the user states a preference meant for every page, offer to add it to the
`instructions` string in `~/.config/leaf/config.toml` (or
`$XDG_CONFIG_HOME/leaf/config.toml`), which every harness's agents follow, or to the skill
it names, and write it there when they agree. Use a TOML literal string (`'''...'''`) for
text with several lines or backslashes, and keep a long guide in a skill that
`instructions` names.

When Leaf blocks the work through friction, ambiguity or a missing capability, tell the user
what you wanted to do, how the interface blocked it and how a change would help other
pages, and offer to file an issue in the Leaf repository.

## What the user sees

In `leaf page state <page>`, `viewed` is the epoch timestamp when a human browser tab
last showed the page (updated on tab open, focus, resize, or color-scheme change; `null`
if unopened). Each thread's `unread` lists agent messages the user has not read
([threads](threads.md#what-the-user-has-read)). Status lines have no read receipt.

## Delivered event batches

Each delivery carries an `ack` state:

- `confirmed` — nothing to run; Leaf records the ack itself (`acknowledge` is `null`),
  including the single or final part of a pointer's `leaf delivery read`.
- `pending_parts` — follow `next` until the final part (`acknowledge` is `null`).
- `required` — run `acknowledge` once every part is in context.

Acknowledging marks updates **Delivered**, not answered.

Process every event in order following its `handling` clauses (clause ids are per batch),
rereading current state when later input could change the work, and avoiding repeated
edits or external actions on retried input. `DELIVERY` in `src/leaf/agents/delivery.py`
declares every field; key semantics:

- `says` / `names`: `says` maps every element id the event names (such as a picked
  option, moved card and column, or committed selection) to its authored words on that
  revision, unchanged by later rewording; `names` maps referenced and `viewing` element
  ids to declared `label`/heading, else full words.
- `was` / `unsent`: `was` holds replaced words on a message edit (empty `text` means
  deletion; `suggestion: true` means `text` is the exact proposed replacement). `unsent`
  on a thread message or edit holds the unsubmitted widget work present when the user
  wrote (its handling clause arrives on that message).
- `answer` / `elided` / `on_hold`: `answer` names the owed response (`kind: "reply"` via
  `leaf thread reply <answer.ref>`, or `kind: "status"` via
  `leaf task status <page> <answer.action> done` — a reply doesn't settle a press on a
  page widget; events without `answer` owe nothing). Long or `resolve`-only digests omit middle/settled messages and report
  `elided`; read full threads via `leaf page state <page> <message>` (paginated with
  `--after`). `on_hold` lists your `on_hold` tasks; when a batch ends what one waits on,
  start it with `leaf task status <page> <id> running --text "<work>"` even if the event
  owes no answer. `leaf page state` prints these event fields except `waiting`, `settled`,
  `answer`, and `handling` after compaction.

Manual `leaf wait` watches only pages this session holds (`serving-pages.md`, "Resuming a
persistent or foreign page"), exiting `0` with input or `2` with a diagnostic.

## When to write

When a comment asks for work, post a one-line progress message in its thread before any
other command (even a read):

```bash
leaf thread reply <answer.ref> --ephemeral --text "<what you will do, in a line>"
```

That sets the thread's working message and the panel's status line and starts the update.
Start any other task (your own, or one a press on a page widget opened) chained before
its command:

```bash
leaf task status <page> <id> running --text "reading the reconnect traces" && <command>
```

Update the line whenever your phase changes (reading → editing → testing), naming the
action and subject in plain user words ("checking the fix in Firefox") rather than generic
filler ("Working on it"), task titles, commit hashes, ids, or CI mechanics.

Open a task for work asked in chat or begun on your own that runs past the current turn
(on its widget, element, or `page`; skip tasks for work finishing inside the turn and for
housekeeping like packages, restarts, or merges):

```bash
leaf task create <page> page --title "Add a glossary" --status running --text "drafting the glossary entries"
# Once the work finishes, after leaf page check:
leaf task status <page> <task> done --text "<where the result is>"
```

End a task of your own with `leaf task status <page> <task> done|failed|dropped`, and
settle a press on a page widget with `leaf task status <page> <event-id> done` (pass
`--text "<line>"` for a short note).

When work spans multiple steps and extends past the current turn (especially when steps
wait on the user), write a plan via `leaf task plan <page>` before starting the first step
(goals at `depth: 0`, steps at `depth: 1` naming an existing `item` or opening a `task`):

```bash
leaf task plan <page> <<'EOF'
[{"depth": 0, "title": "Move the billing exports"},
 {"depth": 1, "item": "<task id>"},
 {"depth": 1, "item": "widget:<widget-id>"},
 {"depth": 1, "task": "Retire the old export job"}]
EOF
```

A future user step you can't ask yet starts as your `task` to get it done, then takes the
question under it once asked. Rewrite the plan only when the breakdown changes, keeping
existing steps by `item`.

When input arrives:

1. Post the progress message for each update asking for work; answer already-settled
   questions immediately and make any related page revision after replying.
2. If it interrupted other work, restart that item so panel status reflects what resumes.

## Long-running work

Follow "Staying responsive" while workers run; review, integrate, update the
page (`authoring-revisions.md`, "Keep the current page current"), and reply in the asking
thread with links. Work needing its own user conversation belongs in its own session and
page.

Brief workers for the page shape you need: ask for each finding with the
material it rests on, such as the lines of code or the cases behind a count, and for user decisions ask for
decision material (the question, options titled by concrete outcomes rather than generic
verbs like "Remove", and visual/behavioral results per `authoring-on-me.md`, "What a
question holds").

Start every active item (including workers') so its line appears in its thread, On
<your name>, and panel status. A start stands, with its age beside it, until you answer
or settle the item, across turns, so start an update before ending a turn if a
worker is answering it, and settle each item when the work behind it ends.

For work outlasting the turn, reply with `--task` rather than `--done`. Say it is
`--running` where work of yours carries it, such as a worker, a build or a
watch on CI, and `--on-hold` where it waits on anything else, such as another session,
a review or a person:

```bash
leaf thread reply <answer.ref> --task "<what you owe>" --running "<what is running>" --text "<your answer>"
leaf thread reply <answer.ref> --task "<what you owe>" --on-hold "<what it waits on>" --text "<your answer>"
```

The task persists under the reply's id even if the user resolves the thread or the
session ends. Add `--gates widget:<id>` (repeatable, on `--task`, `task create`, or
`task status`) to hold dependent decisions off On Me until the task ends. On
`leaf thread reply --task`, use `--running "<line>"`, `--later`, or `--on-hold "<what>"`
(`threads.md`). On `leaf task create`, use `--status waiting|running|later|on_hold`
(with `--text "<detail>"` required for `running` and `on_hold`), mirroring
`leaf task status`. Move existing tasks between `waiting`, `later`, and `on_hold` with
`leaf task status` (clearing their starts; `later` and `on_hold` get no reminders).
Put the page and task id in a worker's or handoff session's brief so it updates progress
and ends the task (`done`, `failed`, or `dropped`).

For work on another page, `leaf page list` gives its directory and `claim_session`.
Ask its agent through your harness for the task id and a message when the work ends.
An agent's request carries no approval from the user. Save the address with your
reason for waiting. You can check the result later even if the other server stops.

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

On Me also lists failed user updates; your list is **On <your name>**. Pressing `m` steps
through On Me in page order (numbered keys `1`–`9` answer widget questions; message
questions open their thread). Leaf adds no generic Done control: users answer through
the widget or thread, and you retire questions answered elsewhere (such as chat) by
resolving their thread.

| Request                                                                          | Register it                                                                                | What answers it                                                                                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| A decision or input recorded by a widget                                         | Author a widget that records it, on the page or in a thread message (`authoring-on-me.md`) | The widget's declared answer                                                                                               |
| A question answered in words                                                     | `--question` on `thread create` or `thread reply` (`threads.md`)                           | The user's next message there                                                                                              |
| Permission for an action you take, such as merging a pull request                | Options to take the action or keep things as they are (`authoring-on-me.md`, "Permission") | The user's pick and its row in On Me                                                                                       |
| An action only the user can take, such as trying a build or connecting a browser | A thread saying what to do and asking for the result (below)                               | Your resolve of its thread once you see its effect, which you check yourself wherever you can; or the user's pick or reply |

For an action you take once the user agrees, such as merging a ready pull request, ask
their permission (even if they could run a command themselves) with options to take the
action or hold off. An action only they can take (trying a build on their phone, running a
command needing their login) is a step: state what to do, check its effect yourself
wherever possible, and ask for an answer only for what only they can report or what blocks
your next step. Offer a choice widget when outcomes are listable (`threads.md`, "Ask for a
pick"); use `--question` when the answer needs words or returns an existing question.
Progress and FYI messages ask no question.

Question ids are `message:<id>` and `widget:<id>`, and a task's id is the id of the event
that opened it. Any user reply in a thread clears prior conversational requests (listed in
`settled`); if a clarification leaves a request standing, reply with `--question <id>`
(`threads.md`), using bare `--question` for new questions. An answer grants only what its
question asked.

Inspect canonical lists before handing over, before waiting, and after taking in an
answer:

```bash
leaf page state <page> | jq '{source, questions, tasks, on_lists}'
```

Read `on_lists.on_user` (On Me) and `on_lists.on_agent` (your tasks: the updates you owe
an answer, then the tasks you opened) as given rather than rebuilding from events. Each
row names its `kind` (`question` or `task`), its `id`, and any co-located `also`
questions; each `questions` and `tasks` entry carries `prompt`, `answer`, `next_actor`,
`state` (`waiting`, `running`, `stalled`, `later`, `on_hold`, `ended`), `reason` (e.g.
`stopped`, `terminal`), and `outcome` (pass `--all` to include `omitted` finished items).
`activity.answers` lists the answers you owe, each task's `id` with its `answer` and that
answer's usable `ref` or page `action` id (`authoring-revisions.md`, "Honor user state"),
for recovery when no delivery is at hand; unsent drafts and tabs on older revisions are
omitted. `leaf page state` sets `source.error` whenever `index.html` is invalid or
missing; check `source` before treating an empty list as clean.

Before handing over a review, verify each proposal has its own scope choice
(`authoring-on-me.md`, "Asking and retiring") rather than only a priority pick; assessing,
preparing, and verifying remain agent work. With decisions accounted for, an empty On Me
means you need nothing now: finish authorized work without re-asking, ask about paused
work only when resuming/dropping needs a decision, put blocked actions on the user only
when they can unblock them, and leave another session's questions to that session.

When the user answers by another route (in chat, or in words where you offered a choice),
or once you verify a user step's effect or a question stops applying, reply with the
outcome if helpful and resolve its thread to clear On Me:

```bash
leaf thread reply <page> <message> --resolve --text "<how it ended>"
# Or without a closing message:
leaf thread resolve <page> <message>
```

Page widget questions end through widget state or authored retirement
(`authoring-revisions.md`).
