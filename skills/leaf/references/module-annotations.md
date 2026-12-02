# Threads and annotations in a module

Read with [module-authoring.md](module-authoring.md).

## Margin contributions

A widget puts its actions and statuses in the page's margin with `Margin`, from
`/runtime/effect-widget.js`, a Mount on a node its view draws:
`h.div.onMount(Margin({ contribution }))`. Leaf draws the contribution's entries beside
the widget's element, in its margin cluster and in Page Map, where the margin's keyboard
routes and `t` reach them, and inserts nothing into the page's content. The view builds
`contribution` from its Model on each draw, and Leaf draws the entries again whenever it
differs. Pressing an entry sends its `message` to the component, whose `update` does the
work, as a click's message does. A widget states one contribution, and a node takes one
Mount, so where `Keys` stands on a node, `Margin` stands on another. For example, in
`lf-notes`, whose Model holds `editing`, whose `disabled` prop says whether Save can
act, and whose `update` handles each message:

```js
import { Margin } from "/runtime/effect-widget.js";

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
      Margin({
        contribution: {
          subject: "Notes",
          entries: notesEntries(model, h.props.disabled),
        },
      }),
    )
    .children(/* the notes */),
```

`contribution` is data, never controls: the entries available in the widget's current
state, each a plain object. Each entry needs a `key`, a `label`, and one of a `glyph`
(text), an `action` (one of Leaf's actions, whose symbol it shows; `module-reading.md`,
"Icons") or an `icon` (a Leaf icon, for an entry that shows what it holds rather than
what it does). `behavior`, `tone`, `rank` and `state` default to an ordinary primary
action, and each but a status names the `message` its press sends. A key the widget
binds to an entry's effect, such as Save's, is a row of `Keys` that sends the entry's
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
part. `reveal(id)` shows a part when someone follows its thread, even if it is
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

`readThreads()` returns the `{phase, threads}` Leaf's Threads list reads, and a render
that calls it redraws when it changes. `readThreads(region)` returns
`{phase, threads, places}` for the threads whose anchor stands inside `region` (open and
resolved alike, matching `readThreads()`), with `places` a `ReadonlyMap<string, Element>`
mapping each returned thread's `id` to its element inside `region`. A thread the user just started is there at once;
only `phase === "ready"` means every saved thread is. A Thread's `turns` are the
messages a drawing of it shows, in order: its opening message and each later message
but the user's reactions, which a message's `reactions` holds. `nameOf(thread)` returns its name in words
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

`agentName()` returns the page's current agent name, or "the agent" when none is
supplied. Use it when a package attributes agent activity.

A component acts on a Thread by issuing one of Leaf's thread services, as it issues
any Command. `thread` names the Thread by its `key` or `id`:

- `OpenThread` with `{thread, part}` puts the user on the Thread (`part: "thread"`) or
  in its reply box (`part: "reply"`). Leaf opens it where its margin mark would: inline,
  or in the page's primary reader ("Owning the primary conversation presentation"),
  which is the Leaf panel unless a package registers one.
- `StartThread` with `{text, anchor}` starts a Thread, where `anchor` says what it is
  about, as above, and is left out for the whole page. Leaf leaves the user on the new
  Thread, with the page where it stands, as a send from Leaf's own comment box does.
- `ReplyInThread` with `{thread, text, attempt}` replies in the Thread, and reopens it
  if it stands resolved.
- `ResolveThread` with `{thread, resolved}` resolves the Thread, or reopens it where
  `resolved` is false.
- `ReactToMessage` with `{thread, message, emoji, on}` puts the reaction `emoji` on the
  message whose `key` is `message`, or takes it off where `on` is false.

A widget's own Resolve or Reopen, and its reactions:

```js
import { Command } from "/vendor/effect-ui.js";
import { ReactToMessage, ResolveThread } from "/runtime/widget-services.js";

update: {
  Settled: ($, { thread, resolved }) =>
    $.run(ResolveThread.make({ thread, resolved }).pipe(Command.asNoop)),
  Reacted: ($, { thread, message, emoji, on }) =>
    $.run(ReactToMessage.make({ thread, message, emoji, on }).pipe(Command.asNoop)),
},
```

Leaf shows each result at once. Each service but `OpenThread` succeeds with
`admitted`, `refused` or `unrecorded`, as `RecordAction` does; `unrecorded` means Leaf
sent nothing, as for a start or a reply without text, a Thread that already stands as
asked, or a page without Leaf. `resolved` and `on` take the state the control offers,
not a toggle, so a control drawn from a stale reading can't undo another change.

A package's own reply box keeps its draft as `module-input.md`, "Text entry and
drafts", describes, and its send issues `ReplyInThread` with the `attempt` the draft's
`send` hands its `deliver`, so a refusal returns the words to their draft, as
`lf-options`' box for adding an option does with `RecordAction`.

### Owning the primary conversation presentation

A package that provides the page's main conversation reader, such as a shelf of
conversations or a feed of turns, registers
`registerThreadPresentation(owner, {render, reveal})` in `whileConnected`; a page has at
most one. Leaf then opens threads there instead of in its floating panel, and widgets
inside the messages it draws live there.

`render(shownCollection, parts)` names outlets inside the widget: a whole conversation
with `parts.thread(thread.key, outlet)`, or its parts with
`parts.message(thread.key, message.key, outlet)` for each of its `turns` and
`parts.reply(thread.key, outlet)`. A component's view draws the outlets in its next
flush, so its `render` hands the collection to `update` and returns a promise, which
Leaf waits for. The Mount on the outlets names them from the draw that matches that
collection and then settles the promise, so it goes on hearing draws while the promise
is pending. Where `parts.signal` aborts, as when a newer collection replaces this one,
Leaf stops waiting, and the Mount names nothing more for it
(`examples/developer/feature-gallery.page/widgets/lf-conversation-workspace.js`).
Leaf fills the outlets and keeps the rendering, reactions, read tracking and reply
draft; the package keeps layout, order, selection, scroll and disclosure. The user's message editor opens in place of the message,
with its frame extending slightly beyond the message's edges, so a scroller holding message
parts keeps about 12px of padding beside them (the worked example's `.reader`).

A widget that draws the conversation's head itself, as Leaf's floating panel does,
passes `parts.thread` a third argument, `{head, reply, quote, scroller, landing,
drawn}`, each part optional:

- `head: {news, controls, unread}` names places on the widget's head line. The notice
  of news the thread holds back stands in `news`, and Resolve, or Reopen, in `controls`;
  without them, both stand beside the first message's head. Next unread, offered where
  the thread's opening leaves a reply unread, stands in `unread`, and without that place
  nowhere.
- `reply: {outlet, options}` names where the reply box stands, at the thread's end
  without `outlet`, with the options `parts.reply` takes, except that `hint` is called
  with `{resolved, attention}`: the thread as it is drawn, held news included, so the
  box's words agree with Resolve and the notice. `attention` is whose `turn` the thread
  is (`"user"` or `"agent"`) and its `state`, with the `word` Threads says it in, or
  null where it waits on nothing, as once it is resolved.
- `quote: true` quotes the words the thread is about over its messages, for a widget
  that stands apart from them. Without it, the thread quotes them only once the page
  no longer shows them as quoted, as after a revision rewrote them.
- `scroller: (transcript) => box` names the box that scrolls the thread's messages,
  which may be the thread's own `transcript`. An answer the user waits for that arrives
  past its foot then says New reply there.
- `landing(resolved)` is called as the user presses Resolve or Reopen, with whether
  the thread stood resolved before the press. It returns a step Leaf runs once the
  settlement shows, which returns whether it moved the user, or `null` to leave the
  user to the thread: Reopen then puts the caret in the reply box, wherever it stands.
  With a landing, taking the settlement back opens the thread in this widget again.
- `drawn()` runs once the thread's DOM is placed, before asynchronous widget
  preparation finishes, so layout and scroll can follow the words before the next
  frame. A render abandoned before drawing calls nothing. The handle's `update()` still
  waits for the widgets' preparation.

Each place, as an outlet, stands inside the widget, and may stand in its shadow tree.
A whole thread, as a reply part does, takes the reply being written in it that no
other view holds, so the user goes on writing there.

`parts.reply` takes `{hint, accessibleName, sent}`. A send leaves the user on the
thread, and `sent()` then runs in place of Leaf's landing of the new turn. The reply box
stands in a resolved thread too, and a reply there reopens it. The collection
holds back changes that would move what the user sees behind a notice, which a whole
conversation stands as a card does, or where its `head` names, and message parts at
the end of the first part's head, while `readThreads()` stays current for counts. A
feed of single turns supplies Resolve and Reopen through `ResolveThread`.

Call the handle's `update()` after a local layout change, or `update({release: true})`
to show held news for a deliberate change of view. It settles once that presentation
pass ends, so work that needs a whole thread placed passes `drawn()` to `parts.thread`
instead, and a Mount that names the outlets never awaits it, since the update waits
for that Mount's next draw. If `render` throws or names an outlet
or a place outside the widget, that update rejects, the threads go back to Leaf's floating panel,
and `primary` reads false until the next `update()` takes them back.

`reveal(key, request)` shows the requested part in the package's layout (optionally
returning a promise that settles once the layout is ready), or synchronously returns
`false` to leave the part to the thread's place on the page, such as its margin card.
Where nothing there shows it, Leaf asks again with `request.last` set, and a second
`false` leaves the thread unopened. When the page shows the thread, in a margin card or a widget's seat, Leaf calls `reveal`
with `request.page` set. A reader holding a dismissible view of a thread puts it away so
one thread stands open, and returns `false`; Leaf ignores what it returns. `request` also carries `part`, `message`, `focus`, `signal` and
`current()`; Leaf handles focus, scrolling and arrival.

### Widget-local Thread placement

A widget whose element has a `threadOutlets` method, which a component declares
(`module-widgets.md`), shows threads inside itself: beside
its own projected data, as `lf-diff` does beside lines, or about the widget as a whole,
as a task in `examples/command-hub.page/` does at its foot. The method is the
declaration, and the registry says nothing. Leaf calls
`threadOutlets(targets, {signal, collection, onCommit})` whenever placement changes,
with the threads anchored exactly to the widget or to its data, and the open comment
box. Return, in the same order, an outlet for each target or `null`, or a promise of
that array; an asynchronous `threadOutlets` checks `signal` before changing the DOM. A
target is `{anchor, placement, thread}`, where `thread` is the Thread, or `null` for the
comment box. A target on a datum names it in `anchor.datum`, with its element at
`placement.datumElement`; a passage running across several data names the last there and
the first in `anchor.from`. A target with no `anchor.datum` is the widget itself: a
thread anchored to its element and nothing inside it. A thread on a passage or a visual
part of the widget is never a target, and stays in the margin.

The view draws each outlet as an element it gives no children, and the Mount that
declares the method answers with the outlets, as a task's one outlet answers every
target:

```js
const Seat = Mount.make("Seat", {}, (/** @type {HTMLElement} */ outlet) =>
  Effect.sync(() => {
    declare(outlet, { threadOutlets: (targets) => targets.map(() => outlet) });
    return Component.noop;
  }),
);
// In the view: h.div.class("threads").onMount(Seat())
```

Return `null` for data that is filtered out, collapsed or not loaded, and its thread
stays in the margin; a widget that seats only its data returns `null` for itself too.
After a change that only shows or hides data, as a fold or a filter does, say an
`lf-layout` event on the widget (`module-widgets.md`, "`lf-layout`"), and Leaf
calls `threadOutlets` again. A change that also resizes the
widget still needs the event: after a resize alone, Leaf measures the widget again and
does not call `threadOutlets`.

Leaf asks for the method on each placement pass, and registers or retires the widget
when `declare` says `lf-layout`, so outlets that arrive with a later draw are used.

A thread names its widget by `id`, so a widget that shows threads needs an `id` on
each instance and should require it in its schema: Leaf reports an instance without
one as a failure of that widget and registers no surface for it.

The widget creates, lays out and removes its outlets, and Leaf fills them, drawing each
thread as a card with its own frame that fills the outlet and stands on the ground the
widget declares where it paints one (`--lf-ground`). So an outlet's box is the cards'
shape, and the outlet draws no frame of its own. A card fills its outlet at any width.
`--lf-thread-card-min` is the narrowest a card stands beside the page, and an outlet
that insets its cards reads it to leave them that room. Leaf folds an outlet's resolved
threads into a disclosure of class `lf-resolved-threads`, and the widget may size the
disclosure's summary, of class `lf-resolved-summary`, as it sizes its own rows. An
outlet you stop returning may still hold the comment box the user is typing in, so
remove outlets only in `onCommit`, which runs once this pass's placement takes effect,
and keep returned ones in the document while redrawing around them. A widget that must
remove a node holding outlets at another time, such as when its data goes, first calls
`threadSurface(element).release(node)`, and the comment box
leaves the widget's outlets under `node` with the user still writing in it. If
`threadOutlets` throws, Leaf returns the widget's threads to the margin until the next
pass.

`threadSurface(element).open` is the reactive opener for the comment box on the widget
or one of its data items, or `null` while no surface is registered, as in an export,
which holds no thread and can send none. A component reads it in `options.inputs`, which
follows its registration, and offers comment controls only while it exists. A Command
of the component's own calls it with the datum, or with the widget itself, to open the
box in the outlet `threadOutlets` returns for it. Leaf keeps the draft and the sending.
Registration can follow the widget's first drawing, and departure retires the opener
until the widget returns.

The comment box standing in an outlet the widget returns for itself can offer a second
send. Set the outlet's `lfHold` to its words, such as `"Send & pause"` (`declare` sets
it where the widget's own element is the outlet, and the view's `.prop("lfHold", …)` on
an outlet it draws), and the box
shows a button under those words beside Send, which Tab reaches after Send. Its comment
carries `holds`, naming the widget, so the widget is held while that thread is open,
and resolving the thread releases it.

`threadSurface` also loads through `portable-api.js`. Without a registered Leaf
surface, there is nothing to release, and `open` is `null`.

### Page annotation presentation

On a page whose `body` has `data-annotations="page"`, one element may supply the outlets
for the page's threads with `placePageThreads(owner, render)`. Its `render` takes the
same arguments and returns the same array as `threadOutlets`, for passages and visual
parts as well as data; a widget's own outlet still wins. Outlets stay inside the
element, and if `render` fails, presentation fails.

The targets are the open comment box and the threads whose subject Leaf finds on the
page, resolved ones among them. A thread Leaf has nowhere to place, such as a comment on
the whole page, is not a target, and neither is one whose subject Leaf can't find on
the page. A target's `anchor` says what it is about, as a Thread's does ("Reading and
acting on Threads from a widget"), and its `placement` says where it stands.
`placement.place` is the element it stands by, such as the block that holds a passage.
Only a target on a passage has `placement.ranges`, an array of live `Range`s in reading
order, one over its words in each text node they run through, to measure where the
words are drawn.

The registration throws on other pages, and returns a handle with `read()`, `update()`,
`unregister()`, `open(node)` and `reveal(key)`; register it in `whileConnected`.
`read()` returns what `readThreads()` returns. `update()` asks for `render` again and
returns nothing to await, so do what must follow a placement in the `onCommit` its
`render` is handed, which runs once Leaf has filled the outlets. `open(node)` opens the
comment box on the visual part or datum that holds `node`, or else on the nearest
element with an `id`, `node` itself included, and throws where there is none.
`reveal(key)` takes the user to that Thread, in the outlet that holds it or else in
Leaf's panel.

Keep outlets keyed by thread, and hold size changes back with `HeldReading`
(`module-scroll-and-motion.md`, "Holding the reader's place"). An owner that scrolls
inside its own box registers it as a reading region. Whatever the owner doesn't show
stays in Threads and the On lists of Leaf's panel.
