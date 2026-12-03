# Threads and annotations in a module

Read with [module-authoring.md](module-authoring.md).

## Margin contributions

A widget puts its actions and statuses in the page's margin as the `margin` of
`Contribute`, from `/runtime/effect-widget.js`, a Mount on a node its view draws:
`h.div.onMount(Contribute({ margin }))`. Leaf draws the contribution's entries beside
the widget's element, in its margin cluster and in Page Map, where the margin's keyboard
routes and `t` reach them, and inserts nothing into the page's content. The view builds
`margin` from its Model on each draw, and Leaf draws the entries again whenever it
differs. Pressing an entry sends its `message` to the component, whose `update` does the
work, as a click's message does. A widget states one contribution, and the
`Contribute` that states it may give the widget's keys too. For example, in
`lf-notes`, whose Model holds `editing`, whose `disabled` prop says whether Save can
act, and whose `update` handles each message:

```js
import { Contribute } from "/runtime/effect-widget.js";

const notesEntries = (model, disabled) =>
  model.editing
    ? [
        {
          key: "save",
          action: "save",
          label: "Save",
          disabled,
          message: Message.Saved(),
        },
        {
          key: "cancel",
          action: "cancel",
          label: "Cancel",
          message: Message.Cancelled(),
        },
      ]
    : [{ key: "edit", action: "edit", label: "Edit", message: Message.BeganEditing() }];

// The component's view, which Effect UI calls with the Model:
view: (h, model) =>
  h.div
    .onMount(
      Contribute({
        margin: {
          subject: "Notes",
          entries: notesEntries(model, h.props.disabled),
        },
      }),
    )
    .children(/* the notes */),
```

`margin` is data, never controls: the entries available in the widget's current
state, each a plain object. Each entry needs a `key`, a `label`, and one of a `glyph`
(text), an `action` (one of Leaf's actions, whose symbol it shows; `module-reading.md`,
"Icons") or an `icon` (a Leaf icon, for an entry that shows what it holds rather than
what it does). `behavior`, `tone`, `rank` and `state` default to an ordinary primary
action, and each but a status names the `message` its press sends. A key the widget
binds to an entry's effect, such as Save's, is a row of `Contribute`'s `keys` that sends the entry's
message (`module-input.md`, "Commands and keyboard routes"), so the key and a press
reach the effect through one message. The entry shows neither the key nor the row's
`when`, so the view gives it the `disabled` that the row's `when` reads.

`kind` says what the whole contribution is: `action` by default, or `change`, `comment`,
`on-me`, `activity` and the margin's other kinds. The contribution may also hold
`readings`, items each with an `id` unique within the contribution, the `text` the
margin shows for it, an optional `kind` from the same list, and an optional `message`,
which pressing the reading sends. A reading sets `represents: true` when the widget's
own entries answer its question, as a pending suggestion's Accept and Reject do. Leaf
then leaves out the "Waiting on me" it would draw at the same target.

A widget that shows margin entries inside its own content, as the feature gallery does,
draws its own control as an entry with
`presentContributionEntry(control, entry, {selected, unread, receipt, awaitsUser, preview})`,
where `unread` draws the dot for agent words the user hasn't read beside the entry's
count, `receipt` shows whether the agent is working on it, and `awaitsUser` whether it
waits on the user. `receipt` is `null` or a workflow's
`{id, subject, state, reason, seen, detail}`. The control shows the agent at work while
`state` is `"running"`, and an update a turn has taken in while `state` is `"waiting"`
and `seen` is true. `preview` replaces the label the control previews when pointed at,
as its `lfPreview` would (`module-previews.md`). The function writes the control's
attributes and contents, so a component's view draws the control bare and calls the
function from a Mount on it, as the gallery's
`examples/developer/feature-gallery.page/widgets/lf-margin-entry-gallery.js` does.

## Visual parts

A visual whose drawn parts carry ids, such as `commit:3f2a`, lets users comment on each
part. It declares the ids' prefixes in `visual.prefixes` (here `commit:`) and marks
each part: each node in the visual's light DOM that carries `data-lf-part="<id>"` is the
part of that id, named by its `aria-label` or else by its words; a node inside another
visual standing in it is that visual's. Each id marks one node, each marked node needs
a name, and the `visual` declaration admits the id, a nonempty string with no
whitespace. A mark inside a shadow root is not read.

Where marks can't say it, the element states its parts as its `lfParts` property, an
object Leaf reads each time it needs the parts, which a component states with
`declare(node, {lfParts})` from a Mount (`module-widgets.md`, "`lf-layout`"), as
`lf-timeline` does. Its `read()` returns the parts drawn
now as `{id, element, label}`, in place of the marks, and may name an element in the
visual's shadow root. A part may also name `surface`, the descendant of its element
whose paint Leaf's marks follow, so a part that holds others, as a board's column
holds its cards, wears its marks on its own frame rather than around each card. An
SVG part, or the `surface` it names, wears its marks on its frame where it has one: the
first shape among its children, where that shape shows, isn't a line, and holds the whole
part. Its `lfParts.reveal(id)` shows a part when someone follows its thread, even if it is
visible already, so cancel work that would hide it. Leaf looks the part up as soon as
`reveal` returns, and only where it finds none calls `lfRevealDatum(id)`
(`module-reading.md`, "Following a reference") and waits for the promise that returns.
So a component, whose view draws a part in its next flush, gives the parts of the
frame it shows, and draws a part from another frame in `lfRevealDatum`, whose promise
settles once that draw has committed, as
`examples/rust-sort.page/widgets/lf-sort-film.js` does for a moment in another frame.
`label(id)` names a part in
Threads, in its margin entry and in Page Map without changing the visual, or returns
`null`. Each member is optional.

Leaf reads the parts again each time it sets the widget's properties
(`module-widgets.md`). A visual whose parts or their positions change at another time
says `lf-layout` on its element (`module-widgets.md`, "`lf-layout`"): a
part's margin entry stands level with the part, and Leaf learns that a part moved
inside the visual only from it.

The user picks a part as they pick any element that isn't words, with Alt-click or in
Select mode (`page-authoring.md`, "Stable anchors"). Leaf finds the part under the
pointer by hit-testing, so paint each part across the area a user aims at: an SVG shape
with `fill: none` takes a press only along its stroke.

A visual with too many parts to list, such as a chart's points, also gives `find` and
`at`, and its `read()` may return none, since `read()` is what the target picker and a
screen reader's list offer. `find(id)` returns the part an id names in the current
state, drawing an element for it if it must, or `null` where the state holds none; Leaf
asks it for a comment's part rather than searching `read()`, and a part it doesn't find
stands on the whole visual, since the visual may draw it once it can. `at(node)` returns
the part a node of the visual stands for where no element `read()` returns holds it, or
`null`: Leaf asks it for a hit inside the visual, such as the pointer over a line
through the data, and asks it for the visual itself when focus on the visual names a
target, such as the point its arrow keys reached.

Leaf puts the user on a part's `element` when they travel to it or leave a comment box
on it. A visual whose parts are no places to stand, such as the marks round a chart's
points, also gives `focus` and takes focus for its parts itself. Leaf calls `focus(id)`
as it places focus on the visual for a part, and at no other time, and the visual
settles on the part, as a chart moves its reading to the point even where it holds
focus already. So leaving a comment box, or travel the user cancels, changes nothing
the visual shows.

## Threads

### Threads module

Import Thread capabilities from `/runtime/threads.js`, which loads safely on plain HTML
pages off Leaf (returning an empty offline reading and no-op Commands/Mounts) as well as
on live Leaf pages:

- `readThreads` reads the page's threads or a region's placed threads, plus lazy
  `composing` (`{anchor, seated, exact}` for an open comment box), `commentable`, and
  (when scoped to a region) `outdated`.
- `OpenThread` opens a thread at `"thread"`, `"reply"`, or a specific `message` turn.
- `ComposeThread` opens Leaf's comment box on the widget or its unique projected `datum`.
- `ThreadAction` executes one of five mutations in `{action}` (`start`, `reply`, `edit`
  with `base` set to the message's `content_version`, `resolve`, or `react`), returning
  `"admitted"`, `"refused"`, or `"unrecorded"`.
- `ThreadSeat` is a Mount placed on an empty element to seat Leaf's inline thread cards
  and comment box for this widget or its `datum` (with optional `hold` label); unmounting
  rescues active composers and reply editors synchronously.
- `PrimaryReader` and `ThreadPart` are Mounts for a page's primary conversation reader:
  `PrimaryReader` emits `Open` and held `Threads` events (each carrying a `token` the
  component echoes back in `ready` to acknowledge its committed layout, plus optional
  `release` counter to release held news), and each empty keyed outlet mounts
  `ThreadPart` with `kind: "thread" | "message" | "reply"`.

```js
import {
  ComposeThread,
  OpenThread,
  PrimaryReader,
  ThreadAction,
  ThreadPart,
  ThreadSeat,
  readThreads,
} from "/runtime/threads.js";
```

### Reading and acting on Threads from a widget

`readThreads(get)` returns the `{phase, threads}` Leaf's Threads list reads, and an
`options.inputs` that reads it through its `get` runs again when it changes
(`module-reading.md`, "Reading the page"). `readThreads(get, region)` returns
`{phase, threads, places}` for the threads whose anchor stands inside `region` (open and
resolved alike, matching `readThreads(get)`), with `places` a `ReadonlyMap<string, Element>`
mapping each returned thread's `id` to its element inside `region`. A thread the user just started is there at once;
only `phase === "ready"` means every saved thread is. A Thread's `turns` are the
messages a drawing of it shows, in order: its opening message and each later message
but the user's reactions, which a message's `reactions` holds. `nameOf(get, thread)` returns its name in words
(`module-reading.md`, "Naming").

Address a Thread by its `key`, which stays the same after the server admits it; its `id`
is the name obligations and workflows use. `root` is its opening message, and
`attention` is the obligation record that speaks for it, or `null` when nobody owes a
move there: its `next_actor` is `"user"` when the thread waits on the user and
`"agent"` when it is with the agent, and its `state` says where that stands. `resolved`
is set while it stands resolved. A message's `reactions` lists the reactions it takes
and those in force, and is `null` on a message that takes none. An agent's message
carries `agent`, the name it shows under.

A Thread's `anchor` says what it is about, and is `null` for a comment on the whole
page. It names a `section`, an element's id, and may say where inside that element with
a `datum`, a `visual` part or a `quote`, the words of a passage; a quote may stand
inside a datum. `prefix` and `suffix`, where the anchor has them, are the text before
and after the quote, which tell two copies of the same words apart.
[events.md](../../../src/leaf/events.md), "Anchors", defines every field.

`agentName(get)` returns the page's current agent name, or "the agent" when none is
supplied. Use it when a package attributes agent activity.

A component acts on a Thread by issuing one of `/runtime/threads.js`'s Commands, as it
issues any Command. `thread` names the Thread by its `key` or `id`:

- `OpenThread` with `{thread, part}` puts the user on the Thread (`part: "thread"`) or
  in its reply box (`part: "reply"`), or with `{thread, message}` on a specific message
  turn. Leaf opens it where its margin mark would: inline, or in the page's primary
  reader ("Owning the primary conversation presentation"), which is the Leaf panel
  unless a package mounts one.
- `ComposeThread` with `{datum?}` opens Leaf's comment box on the widget itself or on
  the unique projected `datum` under the widget, declining when offline, unaddressed, or
  absent.
- `ThreadAction` takes `{action}`, one of five discriminated mutations:
  - `{kind: "start", text, datum?, anchor?}` starts a Thread, resolving full provenance
    when `datum` is given, using `anchor` when supplied, or anchoring to the whole page.
  - `{kind: "reply", thread, text, attempt?}` replies in the Thread, and reopens it if
    resolved.
  - `{kind: "edit", thread, message, text, base, attempt?}` rewrites a message against
    its captured `content_version` (`base`).
  - `{kind: "resolve", thread, resolved}` resolves the Thread, or reopens it when
    `resolved` is false.
  - `{kind: "react", thread, message, emoji, on}` sets or withdraws the reaction `emoji`
    on `message`.

A headless widget's own Resolve/Reopen and reactions (see
`examples/developer/feature-gallery.page/widgets/lf-thread-inbox.js` for a full worked
example using all five `ThreadAction` verbs):

```js
import { Command } from "/vendor/effect-ui.js";
import { ThreadAction } from "/runtime/threads.js";

update: {
  Settled: ($, { thread, resolved }) =>
    $.run(
      ThreadAction.make({ action: { kind: "resolve", thread, resolved } }).pipe(
        Command.asNoop,
      ),
    ),
  Reacted: ($, { thread, message, emoji, on }) =>
    $.run(
      ThreadAction.make({
        action: { kind: "react", thread, message, emoji, on },
      }).pipe(Command.asNoop),
    ),
},
```

Leaf shows each result at once. `ThreadAction` succeeds with `"admitted"`, `"refused"`,
or `"unrecorded"`, as `RecordAction` does; `"unrecorded"` means Leaf sent nothing, as
for a start or reply without text, a Thread that already stands as asked, or a page
without Leaf. `resolved` and `on` take the desired state, not a toggle, so a control
drawn from a stale reading cannot undo another change.

A package's own reply box keeps its draft as `module-input.md`, "Text entry and drafts",
describes, and its send issues `ThreadAction({action: {kind: "reply", thread, text, attempt}})`
with the `attempt` the draft's `send` hands its `deliver`, so a refusal returns the words
to their draft.

### Owning the primary conversation presentation

A package that provides the page's main conversation reader, such as a shelf of
conversations or a feed of turns, mounts `PrimaryReader` on its container and
`ThreadPart` on each empty keyed outlet it draws
(`examples/developer/feature-gallery.page/widgets/lf-conversation-workspace.js`); a page
has at most one primary reader. Leaf then opens threads there instead of in its floating
panel, and widgets inside the messages it draws live there.

`PrimaryReader` is a streaming Mount taking `{ready, release?}` and emitting tagged
events (mapped into component messages with `Mount.map`):

```js
h.section.onMount(
  PrimaryReader({ ready: model.token, release: model.layout }).pipe(
    Mount.map((event) =>
      event._tag === "Open"
        ? Message.Opened({
            token: event.token,
            thread: event.thread,
            part: event.part,
            message: event.message,
          })
        : Message.ThreadsArrived({
            token: event.token,
            phase: event.phase,
            threads: event.threads,
          }),
    ),
  ),
);
```

- `Threads` events carry `{_tag: "Threads", token, phase, threads}` whenever the held
  thread collection changes (holding back changes that would move what the user sees);
  `readThreads(get)` stays current for counts.
- `Open` events carry `{_tag: "Open", token, thread, part, message}` when Leaf asks the
  reader to reveal a thread or turn.
- `ready` echoes the latest committed `token` once the component's view has drawn the
  corresponding `ThreadPart` outlets; Leaf waits for `ready` to match before placing
  DOM and committing view transitions.
- `release` is an optional counter; incrementing it releases held news for a deliberate
  change of view.

Each empty keyed outlet mounts `ThreadPart({thread, kind: "thread" | "message" | "reply", message?})`.
Leaf fills the outlets and keeps rendering, reactions, read tracking, and reply drafts;
the package keeps layout, order, selection, scroll, and disclosure. Whole-thread
(`kind: "thread"`) and fragment (`kind: "message"` / `"reply"`) claims are mutually
exclusive for one thread. A feed of single turns supplies Resolve and Reopen through
`ThreadAction({action: {kind: "resolve", ...}})`. The user's message editor opens in
place of the message with its frame extending slightly beyond the message's edges, so a
scroller holding message parts keeps about 12px of padding beside them.

### Widget-local Thread placement

A widget seats threads inside itself—beside its own projected data, as `lf-diff` does
beside lines (`packages/diff/widgets/lf-diff.ts`), or about the widget as a whole, as a
task row does at its foot (`examples/command-hub.page/widgets/lf-atlas-task.js`)—by
mounting `ThreadSeat` on an empty outlet element it draws:

```js
import { ThreadSeat } from "/runtime/threads.js";

// Seat threads about the widget itself (with an optional second-send hold label):
h.div.class("threads").onMount(ThreadSeat({ hold: "Send & pause" }));

// Seat threads about one projected datum:
h.div.class("line-threads").onMount(ThreadSeat({ datum: line.key }));
```

No registry key declares seats. Omit `datum` to seat threads about the widget itself;
pass `datum` to seat threads about that projected datum (including exact quotes inside
that datum). Mount at most one `ThreadSeat` per datum and only while that outlet is
shown. A thread on a passage outside a datum or on a visual part of the widget stays in
the margin, as does any thread whose datum currently has no mounted `ThreadSeat`
(filtered out, collapsed, or not yet rendered).

A thread names its widget by `id`, so a widget that seats threads needs an `id` on each
instance and should require it in its schema: Leaf reports an instance without one as a
failure of that widget and registers no seat for it.

The widget creates, lays out, and removes its seat elements, and Leaf fills them, drawing
each thread as a card with its own frame that fills the seat and stands on `--lf-ground`.
`--lf-thread-card-min` is the narrowest a card stands beside the page. Leaf folds a
seat's resolved threads into a disclosure of class `lf-resolved-threads` (with summary
class `lf-resolved-summary`). Unmounting a `ThreadSeat` or tearing down the widget's
root rescues any seated comment box or reply editor synchronously before the node leaves
the document.

To open Leaf's comment box on the widget or on one of its projected datums, check
`readThreads(get, host).commentable` in `options.inputs` and issue `ComposeThread.make({})` or
`ComposeThread.make({ datum })` from `update`. When the box seats on a whole-widget
`ThreadSeat` that sets `hold`, the box offers a second send under that label beside Send;
its comment carries `holds`, holding the widget while that thread stays open (`hold`
applies to whole-widget comments, not datum comments).

On a page whose `body` has `data-annotations="page"`, Leaf suppresses its default
overlay margin while keeping Threads, obligations, widget seats, and primary readers
active.
