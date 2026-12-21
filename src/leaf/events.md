# Events and threads

Every event carries `id`, `ts`, `author`, `kind`, `seq` (its line number in
`events.jsonl`) and `attention`, which admission stamps ("Authorship and voice").
Document-bound events also carry `revision`, and an agent's event posted from a harness
session carries that session's `agent` and `session`. An `id` is an opaque string
matched whole. Admission mints eight hex characters unique within the page's log,
so an id is not a global identifier. Each kind's record schema is `$events.kinds` in
`../../browser/runtime/kernel-registry.json`; this table says what each kind means:

| Kind                                         | Author        | Door                                                                                                                                                        | Fields                                                                                                                                                                                                                                                                                                                                                                  | Meaning                                                                                                                                                                                                                                |
| -------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="kind-comment"></a>`comment`           | user or agent | `POST /api/event`, `leaf thread create`                                                                                                                     | `text`, `drawing` or `emoji`; optional `anchor`, `suggestion`, `about: "design"`, `title`, `viewing` (browser)                                                                                                                                                                                                                                                          | opens a thread; with `emoji`, a reaction ("Reactions")                                                                                                                                                                                 |
| <a id="kind-reply"></a>`reply`               | user or agent | `POST /api/event`, `leaf thread reply`                                                                                                                      | `parent`; `text`, `emoji`, or `no_reply: true`; `responds` on an agent's answer; `turn`, the posting session's turn; `task: {title, state?, waiting_on?, gates?}`, and a replacement or null `anchor` (CLI only)                                                                                                                                                        | a message in the thread of `parent`; an agent's answer settles the update `responds` names, without closing the thread (`no_reply: true` settles quietly without a visible message); an agent reply may also move or detach the thread |
| <a id="kind-edit"></a>`edit`                 | user or agent | `POST /api/event`, `leaf thread edit`                                                                                                                       | `message`, `text`; `base` (browser)                                                                                                                                                                                                                                                                                                                                     | replaces the text of a message its own author wrote; the original stays in the log ("Messages")                                                                                                                                        |
| <a id="kind-read"></a>`read`                 | user          | `POST /api/event`                                                                                                                                           | `messages: [{message, version}]`                                                                                                                                                                                                                                                                                                                                        | records the agent-content versions the user has read; bookkeeping ("Read state")                                                                                                                                                       |
| <a id="kind-seen"></a>`seen`                 | user          | `POST /api/event`                                                                                                                                           | `revision`                                                                                                                                                                                                                                                                                                                                                              | records the newest live revision a tab showed the user, as they leave; bookkeeping ("Read state")                                                                                                                                      |
| <a id="kind-thread_title"></a>`thread_title` | agent         | `leaf thread edit --title`, or Leaf's own title request (`thread_titles.py`)                                                                                | `thread`, `title`                                                                                                                                                                                                                                                                                                                                                       | names a thread; the latest title wins                                                                                                                                                                                                  |
| <a id="kind-activation"></a>`activation`     | page          | revision activation                                                                                                                                         | `revision`, `activation`, `replaced`, `restated`                                                                                                                                                                                                                                                                                                                        | a revision a read activated after another went live here, before the reanchors it caused                                                                                                                                               |
| <a id="kind-reanchor"></a>`reanchor`         | page          | revision activation                                                                                                                                         | `thread`, `revision`, `anchor: {element} or null`                                                                                                                                                                                                                                                                                                                       | moves an open thread whose passage or visual part no longer resolves to its surviving section, or detaches it, adding no message ("Anchors")                                                                                           |
| <a id="kind-summary"></a>`summary`           | agent         | `leaf thread summarize`                                                                                                                                     | `thread`, `from`, `through`, `text`; optional `label`                                                                                                                                                                                                                                                                                                                   | folds a contiguous range of a thread under optional Markdown; the originals stay revealable                                                                                                                                            |
| <a id="kind-resolve"></a>`resolve`           | user or agent | `POST /api/event`, `leaf thread resolve`, or `leaf thread reply --resolve`                                                                                  | `thread`                                                                                                                                                                                                                                                                                                                                                                | resolves a thread                                                                                                                                                                                                                      |
| <a id="kind-reopen"></a>`reopen`             | user or agent | `POST /api/event`, `leaf thread reopen`                                                                                                                     | `thread`                                                                                                                                                                                                                                                                                                                                                                | reopens a resolved thread                                                                                                                                                                                                              |
| <a id="kind-action"></a>`action`             | user          | `POST /api/event` from a widget                                                                                                                             | `widget`, `verb`, `detail`, `answered`; server-stamped `meaning`                                                                                                                                                                                                                                                                                                        | changes the document through the widget ("Admission")                                                                                                                                                                                  |
| <a id="kind-report"></a>`report`             | agent         | `leaf page report`                                                                                                                                          | `widget`, `verb`, `detail`; server-stamped `meaning` (as for `action`, under a verb (`verbs`) declaring `writer: "agent"`)                                                                                                                                                                                                                                              | provisional widget state, in force until a stamped version settles it                                                                                                                                                                  |
| <a id="kind-pickup"></a>`pickup`             | page          | the delivery transport, or a harness's failure answer                                                                                                       | `events`, `phase` (`queued`, `opened` or `failed`), `session`, `turn`; `failure` (when `failed`); `refs`, the `answer.ref` its delivery gave each input owed an answer                                                                                                                                                                                                  | the named inputs reached the Codex queue, entered an exact agent turn or the wake that follows it, or were given up with no answer coming; idempotent per event, phase, session and turn; never a `start` (`delivery.py`)              |
| <a id="kind-ack"></a>`ack`                   | page          | the delivery's ack (`delivery.receive_batch`)                                                                                                               | `through`, the seq the ack confirms                                                                                                                                                                                                                                                                                                                                     | the complete delivery of the log through `through` reached its durable consumer; the greatest `through` is the acknowledgement cursor                                                                                                  |
| <a id="kind-version"></a>`version`           | agent         | `leaf page stamp`                                                                                                                                           | `version`, `revision`, version note `text`, `settles` (the `report` ids it answers)                                                                                                                                                                                                                                                                                     | maps a stamped version to an immutable revision                                                                                                                                                                                        |
| <a id="kind-error"></a>`error`               | page          | the runtime                                                                                                                                                 | `text`                                                                                                                                                                                                                                                                                                                                                                  | a failure the page reported in front of the user; the agent hears it as a report                                                                                                                                                       |
| <a id="kind-render"></a>`render`             | page          | the page's server (`handover_pass.py`)                                                                                                                      | `revision`, `findings` (`findings.Finding.json`, less `values`)                                                                                                                                                                                                                                                                                                         | what the render check newly found in a version the agent handed over                                                                                                                                                                   |
| <a id="kind-task"></a>`task`                 | agent         | `leaf task create` or `leaf task plan`, or a reply's `task` (`leaf thread reply --task`)                                                                    | `subject` (a thread, a widget, another element, or the page); `title`; optional `state` (`waiting`, `later` or `on_hold`, default `waiting`, or `later` from `plan`); `waiting_on` (when `on_hold`); optional `gates` (widget question ids gated off On Me while open); server-stamped `revision` on a widget's own task                                                | opens an own task, one the agent owes of its own accord (`tasks.py`)                                                                                                                                                                   |
| <a id="kind-task_status"></a>`task_status`   | agent         | `leaf task status <page> <id> waiting\|later\|on_hold\|done\|failed\|dropped`                                                                               | `item`, an open own task's id or (with `state: "done"`) the event id of a press on a page widget; `state` (`waiting`, `later`, `on_hold`, `done`, `failed`, or `dropped`); on hold, required `waiting_on` and optional `following` (page directory and task id); optional `gates` (open own tasks only, replaces gates when present); optional `detail` (terminal only) | moves an open own task to `state` (ending it for `done`/`failed`/`dropped`), settles a press on a page widget on `done`, updates `gates` when present, and clears any active start on it (`tasks.py`, `workflows.py`)                  |
| <a id="kind-start"></a>`start`               | agent         | `leaf task status <page> <id> running`, `leaf task create --status running`, `leaf thread reply --task … --running`, or progress posted to an update's task | `item`, the id of an update's open task or of an open own task; `text`, the status line; `turn`                                                                                                                                                                                                                                                                         | takes the item in hand (promoting a `later`/`on_hold` own task to `waiting`) until it ends, a `task_status` moves it, or a `handover` follows; the newest start on an item replaces the one before (`tasks.py`)                        |
| <a id="kind-handover"></a>`handover`         | agent         | `leaf wait` when a session enters wait on held pages, or the website harness as a turn ends                                                                 | —                                                                                                                                                                                                                                                                                                                                                                       | hands over saved source and puts down every earlier start (`activity.declaration`, `tasks.item_starts`)                                                                                                                                |
| <a id="kind-plan"></a>`plan`                 | agent         | `leaf task plan`                                                                                                                                            | `steps`, an outline of headings `{depth, title}` and items `{depth, item}`                                                                                                                                                                                                                                                                                              | replaces the agent's plan, which arranges tasks and questions under headings without owning them (`plans.py`)                                                                                                                          |
| <a id="kind-undo"></a>`undo`                 | user          | `POST /api/event`                                                                                                                                           | `undoes`, `answered`                                                                                                                                                                                                                                                                                                                                                    | withdraws one of the user's own undoable events ("Undo")                                                                                                                                                                               |

## Anchors

An `anchor` identifies a passage by `element` and `quote`, along with `prefix` and
`suffix` (the neighbouring words that distinguish identical passages). From a user's
selection, the browser writes both `prefix` and `suffix` (using an empty string when the
passage meets a fence, a reading ownership boundary such as a widget or native input).
`leaf thread create` and reply commands that move a thread write the agent's `element`
and `quote`: when Leaf's file reading finds the quote once, they also fill in both sides
from that match; otherwise they omit both sides. An omitted side imposes no constraint,
so the quote resolves only when it appears once. If an anchor's quote doesn't match
uniquely, the page attaches the thread to its element, or shows it in Threads if it has
no element (`validation.md`, "Passages").

Anchors on something other than a unique authored passage use these fields:

- **Projected data**: `datum` names the rendering key within its element, with `prefix`
  and `suffix` taken from the datum's own words, plus `source` when the projection names
  an external input (`inputs`).
  - A datum with an `identity` (a subject the emitter knows persists across source
    replacements) also records `source_revision`, the revision of the source the tab drew
    the value from.
  - Any other datum records `value`, a digest of the slice of source data it showed
    (computed by its widget; stored unread by the server). The page marks the comment as
    referring to earlier data when the datum at that key shows a different value.
  - An anchor naming neither `source_revision` nor `value` follows its key.
  - Admission checks that the element binds `source` and accepts an older revision (which
    means the source moved on, not that this value was replaced).
- **Multi-datum selections (`from` and `datum`):** A selection spanning from one datum
  into a later one that the widget drew from the same value (such as dragging across diff
  lines) sets `from` to the starting datum, `datum` to the ending datum, `prefix` from
  the first datum's words, and `suffix` from the last's.
- **Visual parts and design targets (`part`, `name`):** `part` names a declared part of
  a picture, and `name` is the accessible name of the control, region or picture a design
  comment landed on. `name` is a description rather than an identity: an authored id or a
  unique quote locates the comment exactly, otherwise its element is all it names. A
  native input's editable value never becomes a `name` or a quote.
- **Ambiguous selections (`detached: true`):** When surrounding context cannot distinguish
  which of several identical passages was selected, the anchor sets `detached: true`,
  preserving the quoted words without claiming a location.

When a comment or reply anchor names an element with no datum, admission writes
`element` beside the anchor: that element's tag, name, and truncated text as read on the
revision the message was made on. A thread about that element — or moved onto it after a revision rewrote its
quoted words — takes the element's name from that `element` record
(`action_words.thread_element`), even if a later revision removes the element.

When a revision removes an open thread's quoted passage or visual part, revision
activation appends a `reanchor` event (`authored_checks.source_history.revision_reanchors`).
An automatic reanchor never invents a new passage: it falls back to the surviving element
or detaches the thread. Data updates don't create a revision and record no `reanchor`, so
a thread on projected text keeps its anchor until a reply moves it. A reply may set a new
passage; `events.build_threads` uses the latest reply transition or `reanchor` as the
thread's current location. The opening comment always keeps its original anchor, naming
the words or part the thread is about regardless of later moves.

A comment written in the panel with nothing selected is a page comment: it is about the
whole page and has no anchor. With it, the browser sends `viewing`: the ids of the addressable elements around
the words and pictures visible on screen when the user sent the comment, in page order
(`runtime/readings/reading-place.js`, `sectionsInView`), so on a page showing one section
at a time the agent can tell which section "this one" meant. Page chrome with an
authored id, such as a header, is included. The thread stays on the whole page, because
the user chose to comment there; `viewing` records only what they saw. Because the browser
reads these ids from the drawn DOM, admission validates only their shape.

A `drawing` holds up to 32 freehand strokes on a comment and may be the comment's only
content. The browser anchors it on the element that its first stroke starts on or nearest,
recording `box` (frame dimensions), `says` (page words under the ink), and the window's
`viewport` and `scheme`. When present, `drawing.frame` identifies the native visual under
that point by a structural path inside its element, so inserting or removing a sibling
detaches it rather than retargeting it. Coordinates are local to the frame
(`browser/runtime/annotations/composing/drawing-record.js`). Because file-side reads
cannot reproduce rendered DOM geometry, admission validates only the shape, stroke limit,
and 500-character limit on `says`, rejects a drawing missing an anchor or `box`, and
doesn't re-read it. `$events.handling.comment` tells the agent how to read a drawing, and
`leaf page picture` redraws it as the user saw it (`pages/render_check/picture.py`).

A `version` event, a reply that activates the saved source, or an `activation` carries
`activation`, the exact immutable bundle name (`r<revision>-<digest>`). It is the first
event for that revision's activation, and its `seq` places the revision in the log. A
page's first revision, when activated by a read, has no event naming its bundle because
no comparison needs its log position. Only Leaf's activation of a checked source writes
`activation` (`revision_activation.py`'s header describes how an activation and the
reanchors it triggers land together). When a revision replaces an earlier one, the event
also carries two fields:

- **`replaced`**: what the replaced revision had that the new one lacks — asking widgets,
  authored ids, and bound data sources with their contracts. Combined with the live
  revision's markup, these records let Leaf know what every earlier revision contained,
  such as whether a widget that no longer asks once did (`replaced_revisions.py`).
- **`restated`**: the ids that the new revision marks `restated` (`$restated`), so
  whichever event activates the revision retracts decisions resting on rewritten
  elements.

## Undo

The user may withdraw a comment or reply (including reactions), resolve, reopen,
action, or edit — the kinds marked `undoable` in `$events.kinds` — regardless of how far
the agent has progressed with it. A withdrawn message is omitted from every reading
unless a later message still in force or a task on the thread it opened depends on it;
in that case, the message stays in place with no text and no mark, `withdrawn` records
the undo and its original text or mark, and the browser draws it as **Deleted** so
replies keep their context (`events.build_threads`). A withdrawn message is not an update:
the agent owes it no answer, it doesn't reopen a thread, and its edits ask for nothing,
while an answer to it still settles earlier messages. The undo shortcut reaches a message
only while it is the user's newest undoable event; to delete an older message, the user edits it
to empty text ("Messages"), and undoing that edit restores the text. An `undo` cannot
itself be withdrawn. Admission rejects an `undoes` target unless it names an unwithdrawn
undoable event by the user (`events.UndoReading`).

`undo` names only the withdrawn event. It withdraws rather than deletes: the original
event stays in the log and every fold skips it, so the page shows the revision's authored
state plus remaining events in force (matching a reload and matching author-side
`restated`). A widget's `render()` draws a withdrawal like any other state change,
keeping the widget and its independent children intact.

The page's undo shortcut withdraws the user's newest undoable event, or nothing if that
event can't be withdrawn: a newer event that cannot be withdrawn (such as a pick that a
later revision restated) stops the walk, whereas bookkeeping events and already-withdrawn
events do not. It displays what it will undo and how long ago it happened, across all tabs and reloads. Pressing it
withdraws the event immediately (waiting only if a user message or settlement is still
in flight) and leaves the user at the affected thread, message, passage, or element —
travelling there if it was out of view — so the user sees what changed regardless of how
old the event was (`runtime/records/undo.js` names each event;
`ActionWords.action` formats the head action in the served list). A targeted control, such as a widget's Undo button, may
withdraw an older event it names. Both a targeted Undo and the undo shortcut can
withdraw an action whose `POST` hasn't returned yet: the browser keeps both commands in
its ordered ledger and sends the undo once the action's id is accepted. If the action is
refused, its pending undo is dropped; if the undo is refused, the action is restored.

## Authorship and voice

The server stamps every browser-posted event `author: "user"`, or `"page"` for an
`error`. Agent commands stamp `author: "agent"`, and admission
(`event_contracts.append_admitted`) fills in the posting session's `agent` (display name)
and `session` (harness session id) when an agent event doesn't specify them. Because
multiple sessions can write to one page, voice comes from the poster's environment rather
than the page claim, and the session id is the canonical identity (anyone can choose a
display name). A writer acting for another session specifies that voice explicitly, as
the page server does when titling a thread for its claimant. Commands run outside a
harness session omit both fields. Every reading formats an agent event's name through
`schema.agent_name`, and the browser displays that name as served.

Admission stamps `attention: true` when an event changes questions, pending answers,
work the agent has in hand (started updates and open own tasks on a thread or widget) and
its inputs, or widget input whose active `verbs` verb declares `attention: true`
(`$verbs`). `workflows.attention_reading` compares those readings before and after the
event, and the stamped value persists across later replies, revisions, and own task
endings (so a delivered cancellation remains input even after the cancelled work ends).
Reports, errors, every user message (including reactions), user edits, and render
readings containing failures always set `attention`; agent messages, render advice
(which rides along on the next delivery, `delivery.deliverable`), read marks, and
resolving or reopening an answered thread with no open question don't set `attention`.
An `undo` sets `attention` whenever the event it withdraws did — because the agent was
notified of that event, it is notified of the withdrawal whether or not it has acted on
it yet. `leaf wait`, delivery, pickup, the Stop guard, and the idle gate read
`attention` through `transaction.requires_agent_attention`, and the pending count counts
only user events.

Either side can open or resolve a thread. Because a thread has served its purpose once the
user has read it — and only the user knows when that is — the user ordinarily resolves a
thread; the panel and transcript indicate when the agent resolved it.

## Admission

`event_contracts.append_admitted` admits every event under the page transaction lease. A
retry whose `attempt` was already accepted returns that stored record without repeating
the append, while reusing an `attempt` for a different command is refused (HTTP 409).
Otherwise, admission reads the vocabulary captured by the event's revision (so
`page init` cannot reinterpret a document the user already acted on), checks the command
against its kind's schema before any gate reads its fields, allocates an id, runs the
kind's gates against the page and current log, derives `meaning` and `attention`, and
validates the finished record against its stored schema.

A refusal (`EventRefused`) carries one finding (`findings.py`): either a CLI error or a
final HTTP 400 whose JSON body includes `findings` alongside the `error` string shown in
the browser. An unexpected fault raises instead, because the append may or may not have
succeeded; `http.PageEndpoint._answer` returns HTTP 500 without `final`, and the browser
retries the same attempt.

Transports own only their input boundary (which kinds and fields they accept).
`thread.post_reply` matches its own `attempt` before admission by kind and response
address, so a repeated failure answer returns the first; a CLI answer's `attempt` covers
its whole write, so only an identical retry matches. Attempt identity compares every
field except those the server assigns and those saying where the sender stood
(`revision`, `viewing`), since one draft's attempt can be sent from two tabs or again
after a reload (`event_log._attempt_payload`). `$events.ownership`
lists the `derived` fields supplied only by admission and the `browser_discard` fields
dropped at browser ingress; the running kernel fixes this list, and no layer overrides
it.

An `action` from a widget whose tag declares `awaits`, and an `undo` of one, must carry
`answered` ("Widget answers"); admission refuses such an event without it and any other
event with it, and accepts the widget's value without recomputing it.

`meaning` records facts that a reader without the sending registry cannot recover from
the event alone. Every `action` and `report` records:

- **`scope`**: `"page"` or `"thread"`. Paired with `revision`, `scope` identifies the
  document holding the widget (`events.event_document`): the page revision for a page
  event, or the thread message markup for a thread event.
- **`unit`**: the fold unit. Leaf keys each widget event by `[widget, unit, verb]` —
  the widget, the unit of its state the event changes, and the verb. Actions at the same
  key compete (a newer action supersedes an earlier one), while different keys are
  independent. Thread folds keep reading a key after its widget retires.
- **`depends`**: the ids that the event rests on — the owner, the unit, and the values of
  attribute-set and position fields. A free-text detail string never becomes a dependency
  just by matching an HTML id. The log stores no ancestry; retraction checks containment
  against the current document (`event_meaning.py`).
- **`state`**: the operation and detail domain under which the action was admitted, so
  under a later layer whose domain excludes that value, the event stays in history only
  (`layer-registry.md`).
- **`answer`**: set on an action from an asking widget whose `answered` value marks the
  question answered, when the action either records the answer itself (its verb is
  `awaits.value`) or transitions the question from open to answered. Holds the thread
  id from the widget's authored `resolves` attribute in the sending document, or `null`.
  When the deciding verb's `withdraws` outcome is chosen, the action declines the
  proposal and doesn't resolve a thread.
- **`creates`**: the tag of the child element added by a `creates` verb. That child is
  the action's unit, so it persists as long as the action stays in force, whether or not
  any revision contains it.

Recorded effects own their payload schemas (`registry.contract.detail_schema`), and every
payload is a closed object. Both writers share the applicability gates: selected ids must
belong to the recording widget, and a position must name an owned unit, an admissible
destination, and a valid rank (`registry.contract.RANK`) in the named revision. Reports
target page widgets; user actions may also target widgets in thread markup.

### Position moves

A position record places its unit by a rank key rather than an array index, so undoing or
superseding one unit's move never shifts another unit. The rank lies between the
container's authored units on the move's revision.

When a new revision authors a container's units in a different order, the event that
activates the revision translates every move in force into the new revision's ranks and
stores the mapping under `replaced.ranks` (`projection.translated_ranks`). Both the
Python and browser folds place each move at its latest translated rank:

- A moved unit lands right after the nearest preceding unit (from the previous fold) that
  the new revision still authors in that container and that is not itself placed by a
  move in force — or at the start of the container if no such unit exists.
- Multiple units placed after the same preceding unit keep their relative order.
- Moves hidden by a newer move of the same unit are translated too, so undoing the newer
  move restores the unit to where the user left it.

`undo` can withdraw any move, including one whose position already matches the newer
markup (which can leave the screen unchanged). Admission rejects a move submitted against
an older revision if the newest revision authors that container differently or if an
intervening revision translated a move into it, because the submitted rank came from the
older revision's ranks.

### Widget answers

Three rules determine whether a widget's question is answered and how user decisions
carry across revisions:

1. **Each action carries `answered`.** Every action on an asking widget and every undo
   of one carries `answered`: whether the question is answered as the event leaves the
   widget's state, computed by the widget's own `answered` logic (`extending-leaf.md`,
   "Verbs, `state`, questions, and bound data") during the input's task and sent with
   it. The latest such event in force decides (`questions.action_answers`).
2. **A rewrite retracts only what it restates.** A revision's `restated` list removes
   each named element from earlier user actions whose `depends` includes it
   (`events.restated_reading`). An action with an `attribute` record drops that element
   as a member and keeps the rest — so a rewritten option preserves the rest of the pick,
   and a restated `lf-options` keeps every pick. Any other action depending on the
   element stops applying (for example, a draft's words or an `lf-options`'s Done stop
   applying when the draft or group is restated). No key falls back to an earlier
   superseded decision. An action made on an older revision that arrives after the
   restating revision (as from a stale tab) is read the same way, and one that no longer
   applies never takes effect.
3. **A restating revision asks again.** A revision that marks a widget or an element
   inside it `restated` reopens the widget's question — and an action made on an earlier
   revision that arrives afterward keeps it open — until the user's next action on the
   widget says otherwise. The server determines this from the revision alone. Editing a
   widget's markup without marking anything `restated` doesn't ask the question again
   (for example, adding `settled` to a decided widget).

The served entry's `value` holds the event's record as it stands, and the browser folds
that value rather than the raw event detail.

## Following the log

`leaf page events PAGE --follow [--after SEQ]` streams the log's change feed. It prints
each stored record after `SEQ` (default `0`) as one JSON line, including `meaning`, then
streams each newly admitted event as it lands. Readers skip unrecognized fields or kinds
rather than rejecting the record. `seq` is the resume cursor: restarting with `--after`
set to the last printed `seq` neither misses nor repeats events. `SIGINT`, `SIGTERM`, and
a closed stdout end the feed with exit `0`. If the log is removed, replaced, or truncated
below what was read, the feed exits `1` with `<log> is gone`, because its `seq` numbers
no longer identify that file's lines. The feed wakes on the page's native file
subscription, so it sees events appended by any process.

The feed covers the event log only. Values under `data/` are replaced in place with no
sequence number, so readers that need them read `leaf page state` or the publication
files.

## Threads

A thread is keyed by the id of the comment that opened it (`events.build_threads`).
`../../skills/leaf/references/threads.md` documents what each thread command does for the
user and when an agent uses it.

### Reactions

A reaction is a `comment` or `reply` whose content is a single emoji (`emoji`) instead of
`text`. A user's reaction is either a comment (anchored to a passage, element, or page)
or a reply (pointing to `parent`). An agent's reaction is always a reply, written with
`leaf thread reply --emoji`.

Every user message — text or reaction — reaches the agent and hands the agent a turn it
must settle. A user's reaction also answers earlier agent questions in its thread, just
like a text reply. When a reaction or brief acknowledgment needs no visible reply (such
as a 👍 on the agent's answer), the agent settles it quietly with
`leaf thread reply <ref> --no-reply` (`no_reply: true`), which settles the update in
`thread["turns"]` without adding a message to `thread["msgs"]`, marking the thread
unread, or reopening a resolved thread. An agent's reaction answers the user's update just
like a text reply. Admission accepts any single emoji matching the record schema's
`emoji` pattern; the layer's `$reactions` lists the quick-pick emoji offered in the
browser, held to the same pattern.

The browser draws a user's reaction on an agent message as a chip on that message
(keeping the thread quiet while waiting, without "Queued" chrome), and draws every other
reaction as a normal message in its thread — so a thread that a reaction opened behaves
like any other thread immediately. The user removes a reaction by pressing its emoji
again regardless of later replies: on a message at any time, and on the page while its
thread is open and still anchored where the reaction was placed.

### Read state

Read state is separate from whose turn it is and doesn't answer a turn or question.
Each agent content version (the original message id and each subsequent `edit` id) is
unread until a `read` event names it or the user acts in the thread after it;
`read_state.py` defines which acts mark messages read. This produces each thread's
`unread` (a message-id-to-version map in browser state, and a list of message ids in
`page state`). A `seen` event does the same at the page level: it records the newest live
revision a tab showed the user while visible and focused, posted as the user leaves, and
the highest named revision becomes the served state's `seen`. A hosted copy doesn't serve `seen`, because its viewer isn't the page's user.
Read records persist across tabs and revisions and never enter agent delivery. Because a
page has one user for its lifetime, `read` and `seen` don't include an account.

### Turns

An agent comment opens a thread, and a substantive reply opens or resumes one. Either
waits on the user only through an explicit question: the message's own, declared with
`--question` (id `message:<message>`, its text the prompt), or one declared via `awaits`
by a widget in its markup. An answering command declares what it leaves with `--done`
(nothing further), `--no-reply` (quietly settling the input with `no_reply: true` and no
visible message), `--task <title>` (opening an own task on the thread,
`tasks.own_task_reading`, with `--running`, `--later`, or `--on-hold` setting its initial
state and repeatable `--gates widget:<id>` gating widget questions off On Me until the
task ends), or `--question`. `--resolve` with `--done`, `--no-reply`, or
`<page> <message>` appends a `resolve` event in the same transaction. The browser cannot
write `task`, `no_reply`, or `question`. Any user reply (text or reaction) hands the
thread back to the agent ("Reactions").

An agent reply records the delivery event it answers in `responds`; a proactive
`leaf thread reply` omits `responds` and leaves unanswered any update in that thread. A
reply at a reference lands only while the named input is still the newest input in force
in its thread (`thread.post_reply`), and it settles every waiting input up to that point
in the thread — user messages and thread-widget actions alike (`events.settle`) — so an
answer never settles input the agent hasn't seen. A reply targeting an already-answered
input omits `responds`; if that earlier answer opened a task that is still open, the
command prints its id for `leaf task status`. A substantive reply reopens a resolved
thread without bringing back questions that the resolve ended; failure answers, quiet
`no_reply` settlements, user reactions, and `unannounced` agent messages in a
user-resolved thread (below) leave a resolved thread resolved.

A user's `resolve` takes a thread off their list and retires the questions the agent
asked them there, without settling anything the agent owes: any unanswered update or
thread-widget answer stays owed, and the agent's reply lands in that thread
(`events.updates_to_answer`). A thread that the user resolved reopens when either side sends `reopen` (`leaf thread
reopen` for the agent), when the user posts a substantive reply or edits a message there,
or when the agent asks the user something there (in words or with a widget). Any other agent
message in a user-resolved thread — including the result of work it opened a task for — is recorded
as a `reply` with `unannounced: true`, which doesn't reopen the thread (`thread.post_reply`
sets it, and the CLI reports it beside the record). An agent's `resolve`, or a user's
answer on a widget whose `resolves` names the thread, answers for the thread: until the
thread reopens, it owes no reply.

When a harness gives up on an update, it writes a failure record (`thread.fail_answer`):
a `reply` for a message, or a failed `pickup` for an answer owed to a press on a page
widget, each carrying a harness-owned `failure` code. Only the harness writes `failure`,
and the panel draws such a reply as a failure answer that doesn't answer the turn.

A widget declaring `awaits` inside a reply's markup asks its own question. The question
stays open until an action on the widget marks it answered. Earlier actions on it aren't
handed over (they carry no receipt and need no reply). The answering action carries a
receipt and hands the turn to the agent; undoing it returns the question to the user, and
the agent no longer owes a reply. An action on a thread widget that answers no
question (such as moving a card on a board sent in a reply) keeps a delivery receipt
and owes no reply, just like a page action (`workflows.py`).

How user messages, resolves, and replies affect questions in a thread:

- **Widget questions (state-answered):** While a thread is open, a user message sent
  after a thread widget's question hands that question to the agent (still open) until
  the agent answers that update (`questions.thread_question_readings`). A thread
  anchored on a page widget's question works the same way: commenting removes the
  question from the user's On Me list while the update's task is on the agent's list,
  even if the user resolves the thread (`questions.anchors_with_agent`). Once the agent
  replies, the question returns to On Me unless an open own task names it in `gates`
  (`questions.apply_task_gates`), so the delivery of the user's words lists the page
  questions the thread holds off On Me under `discussed`
  (`questions.discussed_in_thread`), for the agent to name those its `--task` answer
  serves. When delivering the user's reply, Leaf lists any thread-widget question
  earlier in the thread under `waiting`, because no page revision can update a thread
  widget's state (`questions.waiting_in_thread`).
- **Message questions (`question: true`):** A user message (text or reaction) answers
  every open message question posted earlier in the thread, without resolving the thread.
  A message asks either through its text or through a widget in its markup, not both:
  under bare `--question`, an asking widget in the message owns the On Me question
  and `question: true` is written only when no asking widget is present (explicit prior
  question ids via `--question message:<id>` still re-ask those questions).
- **Resolving and reopening:** A `resolve` by either side ends every message question
  posted before it (which is how the agent retires a question the user answered
  elsewhere). Reopening a thread with a reply doesn't bring those ended questions back.
  A `reopen` brings back the questions ended by resolves since the thread was last open —
  except an agent's `reopen` doesn't bring back questions that a user's `resolve` ended.
  Undoing a `resolve` also reopens the questions that `resolve` ended (`questions`).
- **Re-asking an ended question:** An agent reply whose `question` lists prior question
  ids (each using the id of the message that originally asked it) reopens each listed
  question regardless of how it ended. Each reopened question keeps its original id and
  words, attaches to the new reply, and stays open until the user's next message answers
  it (`questions.question_ids`).

`work_reading.WorkReading` reads each question and task once: `questions`, what waits on
the user (page widgets, thread widgets and message questions), and `updates`, the task
each update the user handed over opens (`workflows.handed_over`), read after the
questions it depends on; `tasks.py` reads the agent's own tasks. `questions.py` owns each
question's status and next actor, and `tasks.update_task` those of each update's task.
`$keys.awaits` in `browser/registry.json` defines when a widget's question exists and
its id, and `Question` and `Task` in `serving/served_state/state.schema.json` list the
served fields of each. `standing.collection` selects `all`, `user`, and `unanswered`
from questions or updates. An own task is one the agent opens of its own accord (`source.kind` `task`); Leaf
never opens one from a question or an update.

### Messages

- **`edit`**: revises only the `text` of a comment or reply written by the same author
  (the user, or an agent including a predecessor session); a reaction or bare drawing has
  no text to edit. An agent's edit may also rewrite the message's HTML, and every reading
  of its elements uses the latest markup (`events.thread_structure`). A user's action on
  a widget inside the message stays keyed to the widget's id, applying to whatever markup
  the edit leaves under that id and stopping once the id is removed; no other message or
  revision may reuse an id that any version of the message held. Readings show the latest
  text on the original message (labelled edited), and the message's `edited` field
  records that edit and the replaced text (`was`). Editing to text identical to the
  current message is refused. A browser edit names `base` (the id of the message or its
  latest edit in force) and lands only while `base` is still latest, preventing a stale
  tab from silently overwriting another tab's edit. A withdrawn edit stops applying: the
  message shows its latest edit still in force, otherwise its original text. A withdrawn
  message cannot be edited.
- **Deleting via empty `edit`**: an `edit` with empty `text` deletes the message.
  Readings keep the message in place with empty `text` and `edited.was` holding the prior
  words, so replies to it keep their context; the browser draws it as **Deleted** and
  offers no edit control. A user's deletion is an update like any edit, and the agent's
  answer says what the deletion changes. A message with a drawing keeps its drawing.
- **Edits**: an agent's `edit` corrects its words and doesn't hand a turn to the user. A
  user's `edit` is its own update (`events.build_threads`, `edits`): it reopens a
  resolved thread and is owed an answer naming the edit in `responds` and the rewritten
  message as its parent. Only the reading of the updates the agent owes an answer
  (`events.updates_to_answer`) reads these edits; all other readings read the messages
  (`events.exchange`).
- **Thread titles**: a comment or reply's `title` names its thread atomically with the
  message, leaving any existing title unchanged. `thread_title` names or renames a thread
  with a single line of plain text. An unnamed thread has a `null` title.
- **`summary`**: covers an inclusive `from`–`through` range of one or more messages in
  one thread. Read summaries whose endpoints remain in the thread in log order.
  Each replaces every earlier summary it overlaps in full. Messages outside the
  surviving ranges appear in full. The browser and the agent receive the summaries
  in message order, each with the exact message IDs it `covers`.
  A delivery's `summary_hint` suggests the first long enough stretch in full
  before the newest exchange, taking in the adjacent fold above it. Delivery omits
  `summary_hint` for a thread whose newest delivered message arrived in a round
  awaiting a line (`events.unlined`) while a follower listed the session's line forks
  (`leases.lane_up`). A parallel fork yields to any newer summary that overlaps
  the range the fork chose (`summary_fork`). `text` may be empty, and an optional
  `label` names the range. A summary doesn't answer, resolve, settle, or mark
  messages read.
- **Progress messages (`ephemeral: true`)**: an agent `reply` with `ephemeral: true` is
  a progress message. It carries no `responds`, `task`, markup, `failure`, or anchor
  transition, and takes no part in updates, settlements, or reopening. Posted to an
  update's task, it carries `start: {item}` alongside the reply's `turn`, so progress
  history and running work stay one fact (`tasks.start_reading`). It is superseded by
  the agent's next message in that thread — or, if the user wrote in between, by the
  agent's next non-progress message (`events.progress_completions`). Where no earlier
  user message still waits for an answer, a step carrying a `start` ends once that start
  is no longer active, and a step without one ends once its session's generation ends
  (`served_state.thread.progress_ends`). The browser draws only a progress message that
  hasn't ended, as a dim working message where it was posted.
- **Moving or detaching threads**: an agent `reply` may move its thread with an `anchor`
  captured against its revision, or detach it with a `null` anchor, in the same append as
  the message explaining the move. A thread whose opening comment `holds` a widget cannot
  move or detach: `holds` names the widget that the comment's anchor names (nothing
  inside it), and the widget stays held while the thread is open.
- **Markdown and media**: message bodies are stored as typed Markdown and rendered by the
  serving Leaf's runtime, so renderer and panel styles version together. In user
  messages, raw HTML renders as literal text; in agent messages, HTML (including widgets)
  renders after validation against the page's registry (`passages.message_markup`).
  Admission refuses any Markdown link or image pointing to a `/media/…` path missing from
  the page directory.
- **Pasted images**: a raster image pasted into a browser text box is uploaded first as
  page media, and the draft stores an ordinary Markdown image (`/media/<digest>.<ext>`);
  neither drafts nor events have an attachment field. An abandoned draft may leave
  unreferenced media, which Leaf keeps because deleting it safely would require proving
  that no immutable revision or event references it.
