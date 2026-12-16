# Conversation loop

Keep the user informed on the page and answer their updates there, following each event's
`handling`. Chat replies do not change the page.

## What the user sees

In `leaf page state <page>`, `viewed` is the epoch timestamp when a browser tab last
showed the page (refreshed ~every 10 s while visible, `null` if unopened). Each thread's
`unread` lists agent messages the user has not read ([threads](threads.md#what-the-user-has-read)).
Status lines have no read receipt.

## The user's view

`user_views` in `leaf page state <page>` lists the user's fresh browser loads (or the
single newest load if all are stale; pass `--all` for the last day), giving viewport,
usable area after Leaf chrome, color scheme, pointer, scroll position, visible regions,
and `checks` (browser-measured layout issues — context, not a substitute for
`leaf page check --render` per `page-checkpoints.md`, "Pre-handover review"). `visible`
reports visibility at the last report, `freshness` turns `stale` after 45 s, and
`matches_active_revision` checks whether the tab shows the active revision. An empty list
means no browser reported; a region on screen doesn't mean the user read it.

## Delivered event batches

Each delivery carries a `receipt` state:

- `confirmed` — nothing to run; Leaf records receipt itself (`acknowledge` is `null`),
  including the single or final part of a pointer's `leaf delivery read`.
- `pending_parts` — follow `next` until the final part (`acknowledge` is `null`).
- `required` — run `acknowledge` once every part is in context.

Confirming marks updates **Delivered**, not answered.

Process every event in order following its `handling` clauses (clause ids are per batch),
rereading current state when later input could change the work, and avoiding repeated
edits or external actions on retried input. `DELIVERY` in `src/leaf/agents/delivery.py`
declares every field; key semantics:

- `says` / `names`: `says` maps every element id the gesture names (such as a picked
  option, moved card and column, or committed selection) to its authored words on that
  revision, unchanged by later rewording; `names` maps referenced and `viewing` element
  ids to declared `label`/heading, else full words.
- `was` / `unsent`: `was` holds replaced words on a message edit (empty `text` means
  deletion; `suggestion: true` means `text` is the exact proposed replacement). `unsent`
  on a thread message or edit holds the unsubmitted widget work present when the user
  wrote (its handling clause arrives on that message).
- `answer` / `elided` / `on_hold`: `answer` names the owed response (`kind: "reply"` via
  `leaf thread reply <answer.ref>`, or `kind: "task"` via
  `leaf task status <page> <answer.action> done` — a reply doesn't replace a page-action
  settlement; events without `answer` owe nothing). Long or `resolve`-only digests omit middle/settled messages and report
  `elided`; read full threads via `leaf page state <page> <message>` (paginated with
  `--after`). `on_hold` lists your `on_hold` to-dos; when a batch ends what one waits on,
  start it with `leaf task status <page> <id> running --text "<work>"` even if the event
  owes no answer. `leaf page state` prints these event fields except `waiting`, `settled`,
  `answer`, and `handling` after compaction.

Manual `leaf wait` watches only pages this session holds (`serving-pages.md`, "Resuming a
persistent or foreign page"), exiting `0` with input or `2` with a diagnostic.

## When to write

When a comment asks for work, post a one-line progress note in its thread before any other
command (even a read):

```bash
leaf thread reply <answer.ref> --ephemeral --text "<what you will do, in a line>"
```

That sets the thread's working line and panel status and starts the update. Start any
other item (to-do or page widget action) chained before its command:

```bash
leaf task status <page> <id> running --text "reading the reconnect traces" && <command>
```

Update the line whenever your phase changes (reading → editing → testing), naming the
action and subject in plain user words ("checking the fix in Firefox") rather than generic
filler ("Working on it"), to-do titles, commit hashes, ids, or CI mechanics.

Open a to-do for work asked in chat or begun on your own (on its widget/element or `page`;
on a new page, open and start it before authoring; skip to-dos for housekeeping like
packages, restarts, or merges):

```bash
leaf task create <page> page --title "Add a glossary" --status running --text "drafting the glossary entries"
# After authoring and passing leaf page check:
leaf task status <page> <todo> done --text "<where the result is>"
```

When work spans multiple steps and extends past the current turn (especially when steps
wait on the user), write a plan via `leaf task plan <page>` before starting the first step
(goals at `depth: 0`, steps at `depth: 1` naming an existing `item` or opening a `todo`):

```bash
leaf task plan <page> <<'EOF'
[{"depth": 0, "title": "Move the billing exports"},
 {"depth": 1, "item": "<to-do id>"},
 {"depth": 1, "item": "widget:<widget-id>"},
 {"depth": 1, "todo": "Retire the old export job"}]
EOF
```

A future user step you can't ask yet starts as your `todo` to get it done, then takes the
question's obligation under it once asked. Rewrite the plan only when the breakdown
changes, keeping existing steps by `item`.

When input arrives:

1. Post the progress line for each update asking for work; answer already-settled
   questions immediately and make any related page revision after replying.
2. If it interrupted other work, restart that item so panel status reflects what resumes.

## Page availability and handoff

Reconcile both On lists ("The On lists") before handing over. Page availability creates no
user obligation. Tell the user what they can do on the page per your harness contract: from
the first handoff on, every turn's final response includes the exact page URL (progress
messages omit it; exports give their file URL; harnesses with an embedded panel use their
handoff link). When finished with the page, call `leaf page close <page>`
(`page-checkpoints.md`, "Ending").

End a to-do with `leaf task status <page> <todo> done|failed|dropped`, and settle an owed
page action with `leaf task status <page> <event-id> done` (pass `--text "<line>"` for a
short note).

## Long-running work

Follow `SKILL.md`, "Stay responsive", while workers run; review, integrate, update the
page (`authoring-revisions.md`, "Keep the current page current"), and reply in the asking
thread with links. Work needing its own user conversation belongs in its own session and
page.

Brief workers for the page shape you need: ask for backing evidence with each finding
(`page-authoring.md`, "Show what a claim rests on"), and for user decisions ask for
decision material (the question, options titled by concrete outcomes rather than generic
verbs like "Remove", and visual/behavioral results per `authoring-on-me.md`, "What a
question holds").

Start every active item (including workers') so its line appears in its thread, On
<your name>, and panel status. A start stands, with its age beside it, until you answer
or settle the item, across turns, so start an update before ending a turn if a
background worker is answering it, and settle each item when the work behind it ends.

For work outlasting the turn, reply with `--todo` rather than `--done`. Say it is
`--running` where work of yours carries it, such as a background agent, a build or a
watch on CI, and `--on-hold` where it waits on anything else, such as another session,
a review or a person:

```bash
leaf thread reply <answer.ref> --todo "<what you owe>" --running "<what is running>" --text "<your answer>"
leaf thread reply <answer.ref> --todo "<what you owe>" --on-hold "<what it waits on>" --text "<your answer>"
```

The to-do persists under the reply's id even if the user resolves the thread or the
session ends. It holds the decisions the user's message was about off On Me until it
ends, since the user is waiting on the work to decide; the reply's record lists them in
`todo.gates`. `--gates widget:<id>` (repeatable, on `--todo`, `task create`, or
`task status`) names the decisions that wait on a to-do instead. Work that no decision
waits on, such as a follow-up the user mentioned in passing, goes in
`leaf task create <page> <thread-id> --title "<what>"` beside a `--done` answer, which
leaves the decision on On Me. On `leaf thread reply --todo`, use `--running "<line>"`, `--later`, or `--on-hold "<what>"`
(`threads.md`). On `leaf task create`, use `--status active|running|later|on-hold`
(with `--text "<detail>"` required for `running` and `on-hold`), mirroring
`leaf task status`. Move existing to-dos between `active`, `later`, and `on-hold` with
`leaf task status` (clearing active starts; `later` and `on-hold` suppress idle wakes).
Put the page and to-do id in a worker's or handoff session's brief so it updates progress
and ends the to-do (`done`, `failed`, or `dropped`). Work finishing inside the turn needs
no to-do.

For work on another page, `leaf page list` gives its directory and `claim_session`.
Ask its agent through your harness for the to-do id and a message when the work ends.
An agent's request carries no approval from the user. Save the address with your
reason for waiting. You can check the result later even if the other server stops.

```bash
leaf task status <your-page> <your-id> on-hold --text "<what>" --follow <other-page> <other-id>
leaf task show <other-page> <other-id>
```

## The On lists

The user's **On Me** list holds everything waiting on them: each decision your work
leaves to them, whether or not your next step depends on it, and each answer, permission,
review, or outside action you need. That includes every option you present for their
judgment, not only the one you recommend. Register each by a route below (grouped per
`authoring-on-me.md`) and keep it until decided or withdrawn; prose questions, headings,
status lines, and chat don't appear on On Me, and informational material
is not an obligation.

On Me also lists failed user updates; your list is **On <your name>**. Pressing `m` steps
through On Me in page order (numbered keys `1`–`9` answer widget obligations; message
obligations open their thread). Leaf adds no generic Done control: users answer through
the widget or thread, and you retire questions answered elsewhere (such as chat) by
resolving their thread.

| Request                                                                          | Register it                                                                                | What answers it                                                                                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| A decision or input recorded by a widget                                         | Author a widget that records it, on the page or in a thread message (`authoring-on-me.md`) | The widget's declared answer                                                                                               |
| A question answered in words                                                     | `--obligation` on `thread create` or `thread reply` (`threads.md`)                         | The user's next message there                                                                                              |
| Permission for an action you take, such as merging a pull request                | Options to take the action or keep things as they are (`authoring-on-me.md`, "Permission") | The user's pick and its row in On Me                                                                                       |
| An action only the user can take, such as trying a build or connecting a browser | A thread saying what to do and asking for the result (below)                               | Your resolve of its thread once you see its effect, which you check yourself wherever you can; or the user's pick or reply |

For an action you take once the user agrees, such as merging a ready pull request, ask
their permission (even if they could run a command themselves) with options to take the
action or hold off. An action only they can take (trying a build on their phone, running a
command needing their login) is a step: state what to do, check its effect yourself
wherever possible, and ask for an answer only for what only they can report or what blocks
your next step. Offer a choice widget when outcomes are listable (`threads.md`, "Ask for a
pick"); use `--obligation` when the answer needs words or returns an existing question.
Progress and FYI messages create no obligation.

Obligation ids are `message:<id>`, `widget:<id>`, and `update:<event-id>`. Any user reply
in a thread clears prior conversational requests (listed in `settled`); if a clarification
leaves a request standing, reply with `--obligation <id>` (`threads.md`), using bare
`--obligation` for new questions. An answer grants only what its question asked.

Inspect canonical lists before handing over, before waiting, and after taking in an
answer:

```bash
leaf page state <page> | jq '{source, obligations, queues}'
```

Read `queues.on_user` (On Me) and `queues.on_agent` (owed replies, page actions, and
to-dos) as given rather than rebuilding from events. Each row names its `id` and any
co-located `also` obligations; each `obligations` entry carries `prompt`, `answer`,
`next_actor`, `state` (`waiting`, `running`, `stalled`, `later`, `on_hold`, `done`),
`reason` (e.g. `stopped`, `terminal`), and `outcome` (pass `--all` to include `omitted`
finished items). `activity.obligations` lists owed answers with usable `ref` or page
`action` id (`authoring-revisions.md`, "Honor user state") for recovery when no delivery
is at hand; unsent drafts and tabs on older revisions are omitted. `leaf page state` emits a
`source-not-activated` finding beside `source.error` whenever `index.html` is invalid or
missing; check `source` before treating an empty queue as clean.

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

Page widget obligations end through widget state or authored retirement
(`authoring-revisions.md`).
