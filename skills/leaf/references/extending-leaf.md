# Extending Leaf

Start from `leaf package init PACKAGE --widget TAG`, which makes a widget that works, and
change it. A widget that only one page uses needs no package: its declaration goes in
the page's `page/registry.json`, its module in `page/widgets/<tag>.js` (or `.ts`) and its
CSS in the page's own stylesheet. This guide holds what neither the starting widget nor a
check tells you. The rest is in the code under `leaf --root`:

- **What a declaration may hold**: `$keys`, `$attributes` and `$verbs` in
  `browser/registry.json`.
- **Widgets, Commands, and reactive atoms** (`/runtime/effect-widget.js`):
  `browser/runtime/effect-widget.ts`, `browser/runtime/host/leaf-services.ts`, and
  `WidgetMeta` in `browser/runtime/state/widget-output.ts` for optional named metadata
  exports (`says`, `itemLabel`, `standIn`, `select`).
- **Page readings and DOM helpers** (`/runtime/widget-api.js`):
  `browser/runtime/widget-api.ts`.
- **Threads** (`/runtime/threads.js`): `browser/runtime/threads.ts`.
- **Public library** (`/runtime/lib/*.js`): the header of each module in
  `browser/runtime/lib/`, such as `controls.ts` and `digest.ts`.
- **Styling names**: `$public-styling` in `browser/runtime/kernel-registry.json`
  (tokens, classes, and `data-lf-*` attributes, alongside `$marks` and
  `browser/registry.json` idioms), with token values in `browser/styles/tokens.css` and
  rules in [`extending-styling.md`](extending-styling.md).
- **Widgets to start from**, in `packages/`: copy `lf-metric.ts` for a self-contained
  example, or read `lf-options.ts` (a choice and typed words) and `lf-diff.ts` (many rows
  that take comments) for larger patterns. A module in your package's `widgets/` or in
  `page/widgets/` may be erasable TypeScript; Leaf strips its types without checking
  them. Import `helper.ts` as `./helper.js`, and use `import type` for type-only imports.
  To type-check a package with `tsc --noEmit`, point an uncommitted `.leaf` symlink at
  the installed copy (`ln -sfn "$(leaf --root)" .leaf`), add a `tsconfig.json` that
  extends `./.leaf/browser/types/tsconfig.package.json` and includes `widgets/**/*.ts`,
  and import any library in your package's `vendor/` as `../vendor/lib.js` beside a
  `lib.d.ts` so `tsc` resolves it without replacing Leaf's `paths`.

Of Leaf's own files, import only the modules that `$public-modules` in
`browser/runtime/kernel-registry.json` lists. Any other, such as a bundled package's
widget module, can change or go in any Leaf update, and no check reports the import.

## Interface goals

[SOUL.md](../SOUL.md) holds for widgets too. In a widget it means:

- **Hold still under the pointer.** Redraws, new data and tooltips move nothing the user
  is about to press.
- **Few, quiet controls**, built by role from `/runtime/lib/controls.js`. Draw none that
  nobody asked for.
- **Nothing essential in a tooltip**, since a touch screen has none. An element with a
  Leaf tooltip takes no `title` as well, nor an SVG `<title>`, or the user sees two.

## Packages and declarations

### Layout and commands

```bash
leaf package init packages/signoff --widget lf-signoff
leaf package check packages/signoff --render
leaf page init --package reading --package packages/signoff PAGE
leaf package install packages/signoff
```

A package is a directory of JavaScript or erasable TypeScript modules and CSS, with no
build step. Every part is optional:

| File                         | Holds                                                         |
| ---------------------------- | ------------------------------------------------------------- |
| `registry.json`              | the declaration of each tag, and data contracts under `$data` |
| `widgets/<tag>.js` or `.ts`  | the module of a widget that draws                             |
| `theme.css`                  | how the author's own headings, text and tables look           |
| `defaults.css`               | how the package's widgets look                                |
| `overrides.css`              | rules that win over every package's defaults and the Layouts  |
| `chrome.css`                 | how Leaf's own panel, cards and comment box look              |
| `widget-shadow.css`          | rules for widgets that draw in a shadow root too              |
| `instructions/<audience>.md` | what each audience needs to know, with no top heading         |
| `vendor/`, `scripts/`        | libraries; `leaf package run` runs `.ts`, or `.py` with `uv`  |

`leaf package list` shows the first paragraph of `instructions/author.md`, so say there
when to use the package. Whatever their selectors, `theme.css` ranks below every
package's `defaults.css`, then come the Layouts, `overrides.css` and the page's own CSS.

Path packages copy into the page, so rerun `leaf page init` with the same `--package`
flags after edits. Later tag declarations replace earlier ones whole; `$` maps (such as
`$data`) merge by key, and `null` deletes a key.

### Declaring a widget

A declaration needs a `description`. Give it an `example` as well, for the check below
to draw. A widget that only frames what the author wrote needs only its declaration
and CSS.

### Checking before handoff

`leaf package check PACKAGE --render` draws each example and presses its controls, but
it refuses what the presses record. So try whatever appears only after an answer with
`leaf page try`, on a page that uses the widget. Fix its `css-` and `js-` warnings too.

## Widget components and lifecycle

A widget is an Effect UI component exported as `default` from `widgets/<tag>.js` (or
`.ts`, where `export default MyWidget satisfies WidgetComponent` checks its service
requirements at typecheck time). Keep `update` and `view(h, model)` pure. Read an
attribute as `h.props.attrs.NAME`.

### Connection and Effect lifetimes

Checks can miss these mistakes:

- **Draw the author's children.** What the author wrote inside the tag is in
  `h.props.children`, and what the view doesn't draw with `renderSource` vanishes. A
  theme's text rules stop at a box marked `data-lf-gen`, so inside one draw them in a
  `data-lf-authored` element, and style your own headings and tables there.
- **Guard on `h.props.readonly`**, which is true where a page quotes the widget as an
  example. Its buttons would look live there and record nothing.
- **Give lengths as strings with units** in `.style({ marginTop: "1rem" })`. A bare
  number is dropped.
- **Draw SVG text with `h.svgText`.** `h.text` makes a text node, which SVG doesn't
  show.
- **Give `children` a flat list**, as `rows.flatMap((row) => [term(row), words(row)])`.
  An array inside another, such as `renderSource` gives for `h.props.children`, fails the
  widget.
- **Read `$.props` before the first step in `update`.** `$.evolve(…)` and `$.run(…)`
  return the next step, which has no `props`.
- **Read what a handler gets, not a browser event**: `.on("input", ({ value }) => …)`.
  One that throws fails the widget, and loses typed words that no draft holds.

Put listeners, observers, timers and libraries in a `Mount`, which cleans up after them.
Its Effect returns a message or `Component.noop`: one that returns nothing fails the
widget. Draw a custom element with `Html.customElement({ tag })`. Place `Tell(h, { key, props: { busy: true } })` while something is still loading (one
keyed `Tell` per independent hold), which the page then waits for, and
`Tell(h, { props: { failure: { reason } } })` (with optional `source` text) while the
widget can't draw what it was given: Leaf then shows the reason beside the drawing and
tells the agent. For a failure that leaves the drawing whole, tell the agent with
`reportFailure` from `/runtime/lib/failure.js`, giving it a drawn element and the error.

Draw Markdown that the widget holds as the page would:
`renderSource(h, markdownSource(words, key))`, as `lf-draft.ts` does (or pass a
`DocumentFragment` from `/widgets/markdown-file.js`'s `markdownFileFragment` for a
Markdown file with HTML). To keep the user's focus in it as the words change, pass the
last `markdownSource` result in place of `key`. For code that a Mount writes, call
`highlightCode(node)` to color it, and the function it resolves to as the Mount ends.

In a widget sent in a reply, `h.props.surface` is `"message"`. Leave out a text field
there that would stand above the thread's own reply box.

## State, data, and coordination

### Where a widget keeps its state

Record what Undo should reverse, or what the agent or another tab should see. Keep the
rest in the tab.

| State                                    | Keep it in                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| An answer, a move, an edit               | a verb: `RecordAction` writes it, `UndoAction` undoes it, `h.props.state` holds it  |
| Words being typed                        | the verb's draft: `WidgetField`, or `Draft` (`effect-widget.js`)                    |
| Fields the page's author writes in it    | a map by `name` in a verb's `detail` (`propertyNames`), so Leaf knows what was sent |
| An open row, a filter                    | `Kept`, for as long as the browser tab is open                                      |
| Which of the author's views is showing   | `views` with `viewsOf` for links, and `data-lf-top-level-views` for Back            |
| Data that changes while the page is open | an `inputs` entry, bound to a `data/` source                                        |
| How long ago something happened          | Leaf's `lf-age`: `Html.customElement({ tag: "lf-age" })`, given a `datetime`        |

With no signal, an action waits in the open page until the signal is back. If the tab
closes first, the page's next opening sends it where its verb is quiet, and otherwise
tells the user it wasn't sent. What a failed `SaveFile` would have written isn't kept.

Define tab-scoped state once with `Kept.atom({ key, schema, defaultValue })`. For state
that drives `view` directly, list the atom under `reads` with
`select: (_model, props) => props`, read `h.reads` in `view` and `$.reads` in `update`,
and write it with `$.run(MyAtom.set($.props, next))`. When `Model` owns live state (such
as playback position or an edit buffer) and writes back to `Kept` only on commit, read its
initial value once in `init` with `MyAtom.read(props)` instead of subscribing in `reads`.
Widgets with an `id` persist across reloads for as long as the browser tab is open;
unnamed widgets keep the value in memory without sharing it. An open `<details>` needs
only a `data-lf-open-key` that names it and an `id` on the widget, and is not kept where
it has a `name`.

For other words that time changes, read `Clock` under `reads`.

### Verbs, `state`, questions, and bound data

**What a verb records.** `record: { attr: "choice" }` keeps one value in an attribute,
and `record: { kind: "attribute", attr }` a list of the members that carry it. Words and
a member's place have kinds of their own (`$verbs`). A `detail` schema holds the rest.
`h.props.state.<verb>` gives `available`, and `value` (with a `detail` schema, only the
verb's name), `detail` and `undoable`, which a verb with a `unit` gives for each unit in
`units[id]`. The tag's `question` verb also gives `delivered`, true once the agent has
the answer; because the margin omits _Queued_ and _Delivered_ for answers, draw `delivered`
or `check` on the picked answer with `symbolSvg` from `/runtime/lib/symbols.js` and
`.lf-picked`.

**Who hears of a press.** `"question": "<verb>"` on the tag: the widget asks, and a press
of that verb answers it. `"task": true` on a verb: a press gives you work. Both open a
task on you. `"runs": "start.ts"` on a verb: the page's server runs that script of the
package at once, with the page's directory and the event's id, and you hear only if it
fails (`$verbs`). Use it for what code can do without you, and have the script show the
result, such as with `leaf data set`. Leaf saves any other press and gives you the last
with your next delivery.
An answer must carry all it rests on, such as a slider's value: you never hear of earlier
presses. To clear one, record `{ value: null }`, also before a pick after Done. Where the
verb has an `attribute` record, another page, such as Fleet, can offer each member by its
name, and a press there records it without running your code. An element whose answer can
be several takes `multiple`, which stops that.

**What a press says.** Give `RecordAction` a `summary`, such as `"asked the school about
lunch"`, by which Undo names it. For an answer, give its words, as the picked
names, which Questions shows after "Answered:".

To react when Leaf refuses an action, issue it with `.withAdmission(…)` in place of
`.make(…)`, and map the `"admitted"`, `"refused"` or `"unrecorded"` it ends with
(`Command.map`). `UndoAction` and `ThreadAction` have it too.

**Typed words.** Draw the field with `WidgetField`. It is Leaf's comment box on the
verb's `Draft`, so half-typed words save automatically, survive a reload, and carry
their `attempt` on `RequestedSend`, while its keys, errors, Send, border and ring are
Leaf's. `framed: false` leaves the last two to a box round it. The widget needs an `id`:

```js
import { Schema, UiSchema } from "/vendor/effect-ui.js";
import { RecordAction } from "/runtime/effect-widget.js";
import { WidgetField } from "/runtime/widget-api.js";

const Message = UiSchema.TaggedEnum({
  Sent: { text: Schema.String, attempt: Schema.optional(Schema.String) },
});

const update = {
  Sent: ($, { text, attempt }) =>
    $.run(RecordAction.make({ verb: "answer", detail: { value: text }, attempt })),
};

const view = (h) =>
  WidgetField(h, {
    key: "answer",
    props: {
      widget: h.props.id,
      verb: "answer",
      name: "answer",
      label: "Answer",
      hint: "What should change?",
      sends: "send answer",
    },
    onEmit: {
      RequestedSend: ({ text, attempt }) => Message.Sent({ text, attempt }),
    },
  });
```

To read a verb's draft reactively in a component, add `Draft` from `effect-widget.js`
under `reads` with `select: (_model, props) => ({ id: props.id ?? "", verb: "answer" })`.
`Draft.set({ id, verb, unit }, value)` saves words (or `{ text, payload }`, or `null` to
clear), and `Draft.discard({ id, verb, unit })` discards them so Undo reverses it. A
field behind a button starts open when its draft holds words: read `Draft` in a wrapper
component and pass it as a prop to `init` (as `DraftHost` in
`packages/default/widgets/lf-draft.ts` does), or read `readAtom(Draft.family(key))` once
in `init`.

Where the verb has a `unit`, such as a letter for each row, each unit has a draft of its
own: pass `unit`, the value the action's `detail` names, in `WidgetField`'s props and on
each `Draft` key, or every row shows the same words. Omit it only where a field's words
start a new unit.

With `attempt`, Leaf empties the field as it sends, and puts the words back if the
answer is refused. After an undo, a verb with `record: { kind: "body" }` keeps the words
for Resume writing (`g i`). Any other verb puts them back in the field, but in a tab that
didn't send them only if it declares `words: true` for words beside what it records.

In a field of your own inside a `Mount`, yield `AtomRegistry.AtomRegistry` to read and
write `Draft.family(key)` (and `registry.subscribe` for changes from other tabs or
undo), and `yield* Draft.register(key, { input: field })` so Resume writing finds it.
Seed `field.value` from `registry.get(Draft.family(key))?.text ?? ""` as it mounts, or
the next key there replaces the words kept. A Discard button runs `Draft.discard(key)`
from `update` (or `registry.set(Draft.family(key), { discard: true })` inside a `Mount`),
which Undo reverses, unlike writing `null`.

**Rows of data.** Spread `itemMarks(key, origin, { label, identity })` into each row's
`.attrs()`, and give the row `.key(key)`, so that the user can comment on it, and Undo of
an answer whose `unit` is the key goes to the row. `label` is the row's name. `origin`
comes from the input's reading, or is `null` for data the page didn't bind. Then:

- With `identity`, a comment follows that subject wherever it moves and whatever its
  numbers become. Give one where a row is a lasting thing, such as a server or a room.
- Without `identity`, a comment is marked as about earlier data once the row's value
  changes. For `origin`, pass `{ source, value }`: the `source` of the reading's
  `origin`, and the row's `valueDigest` from `/runtime/lib/digest.js`, worked out as the
  data arrives rather than in `view`. With the whole `origin`, a change to any row marks
  the comments on every row.
- Each part of a row whose words change, such as its count or its note, needs marks of
  its own, with a key such as `room-3/count`. A comment on a few words of a row loses
  its place once new data rewrites those words, while one on a whole part keeps it.
- Put the marks before your own `aria-description`, which their `label` would replace.
- Give a row that isn't a control `tabindex: "-1"`. Otherwise `c`, after a press on the
  row, comments on whatever holds it, or on the whole page.

An input's reading is `{ value, origin }`, where `value` is `null` until there is data.
Have the view say so, since Leaf shows the user only why a source fails. Declare its
prop as `Schema.optional(InputReading())`, since it is `undefined` where the page binds
nothing. Values are frozen, so copy before you sort. A widget that draws a value late,
as after parsing it, draws it with the `origin` it came with. A widget that shows one
part of a large value exports `select` (`WidgetMeta["select"]`), so that other parts
changing doesn't redraw it.

**Places drawn on demand.** Where a row, page, or visual part is drawn only in another
state, a link to `#<widget id>:<key>` or a thread can't reach it until the widget answers
Leaf's request to show it through the `Leaf` share:

```js
reads: {
  leaf: {
    provider: Leaf,
    optional: true,
    onChange: (ask) =>
      ask?._tag === "Show" ? Msg.Asked({ id: ask.id, key: ask.key }) : undefined,
    report: (model) => ({ shown: model.shown }), // null until something was asked for
  },
},
// in update:
Asked: ($, { id, key }) => $.evolve({ open: key, shown: () => ({ id, at: key }) }),
```

Report `at: null` for a key that doesn't exist. A place that isn't a row of data carries
its key as `data-lf-address`. Until a row is drawn, its threads stand on the widget, or
on the drawn place that a named `standIn` export (`WidgetMeta["standIn"]`) names for it.

### Coordination and server commands

Widgets on one page pass values by `outputs` and `inputs`, bound by `id`. Report declared
outputs on `Leaf` (`report: (model, props) => ({ outputs: { ... } })`), or from `view`
with `Tell(h, { props: { outputs } })` when a value depends on `h.reads`. An output whose
name isn't declared is published to nobody, without a finding.

A button works another widget with `commandfor` and `command="--name"`, and nothing
checks that the widget handles that name. Leaf catches the invoker command on the widget's
element and delivers `{ _tag: "Invoke", id, command, value, label }` through `Leaf`:

```js
reads: {
  leaf: {
    provider: Leaf,
    optional: true,
    onChange: (ask) =>
      ask?._tag === "Invoke"
        ? Msg.Invoked({ command: ask.command, value: ask.value, label: ask.label })
        : undefined,
  },
},
```

A widget and those inside it share state by Effect UI's `shares` and `reads`: the inner
one imports the key from the outer one's `/widgets/<tag>.js`. Each widget records only
its own verbs.

## Reading the page and content helpers

Call a function here that takes `get` in a `UiAtom` that the component names under
`reads`, as `lf-tally.ts` does, so that the widget redraws as what it read changes.
Outside a component, pass `readAtom` from `widget-api.js` instead, which reads once.

The first draw already holds the user's recorded answers, and `onChange` tells only of
later changes. A widget that compares a change with what stood before takes its first
reading through a message from a `Mount` on its root, since `init`'s Commands can run
before the widget's `reads` are bound.

- **Structure and words**: `readPageSource` and `sourceById` from `widget-api.js`;
  `sourceText(node)` and `sourceInline(node)` from `effect-widget.js`, which take no
  `get`.
- **Work on the page**: subscribe to `Work` (`widget-api.js`) under `reads` (or read
  `get(Work.atom)` in a derived atom) for `{ phase, all, unanswered, user, byId, work }`.
  Until `phase` is `"ready"` its lists are empty, so a count would say 0. In `work`,
  `questions` holds open questions (one row per answer), `answered` ended or dropped ones,
  `tasks` open tasks, `finished` ended ones, and `plan` top-level goals (row shapes:
  `listsAtom` in `browser/runtime/records/work/place.ts` and `PlanStep` in
  `browser/runtime/state/work-list-api.ts`). `Navigate.make({ to: { work: id } })` goes
  to one.
- **Threads**: subscribe to `Threads` (`threads.js`) under `reads` (or `get(Threads.atom)`)
  for `{ phase, threads }`. Use `readThreads(get)` for its lazy fields (`drafted`, `open`,
  `composing`, `commentable`).
- **One part of the page**: pass its id second to `readWork` or `readThreads`.
  `readWork` then returns other fields, which `place.ts` lists too.
- **Other live pages**: `LivePages` (`effect-widget.js`) is a `UiAtom` whose value is
  `null` until read, and subscribing to it under `reads` (or via `get(LivePages.atom)`)
  asks the page's stream for the list. `ServedLivePage` in `browser/types/contract.ts` lists
  what each page holds. To link to an item, set the URL's fragment to its `target`, or
  to `thread=<id>`. Keep its query, which holds the key that opens the
  page. A question whose `offer` isn't `null` can be answered from here:
  `AnswerQuestion.make({ page, question, choice, reading })` from `effect-widget.js`
  takes the page's `page_key`, the question's `id`, the `id` of one of the offer's
  `choices` (or `null` to take the answer back) and the offer's `reading`. That page
  records it as a press there. If it refuses, the Command fails with words to show.

When incoming updates to a live reading or bound input would shift what the user is
reading, mount `HoldReading(args, { current, shown?, release?, regions?, moves? })` from
`effect-widget.js` (`lf-activity.ts` shows the pattern). It emits `{ shown, pending }` and
holds updates until drawing them would move nothing in view or `release` advances.

`sourceInline` and a task row's `detail` give words that can hold markup, such as `<code>`.
Draw them with `renderInline` from `/runtime/lib/inline.js`.

Words drawn inside a control are left out of comments and search unless the element has
`data-lf-said`.

## Keyboard commands, focus, and input

### Commands and keyboard routes

Declare keys with `withKeys(h, { title, rows }, (keys) => view)`, so Leaf lists them and
resolves clashes. Each row has an `id` such as `signoff.next`, `title`, `keys` in
`KeyboardEvent.key`'s names (`"ArrowLeft"`, `" "`), the `message` the matching button
sends, and `when: false` while that button is disabled. Put `keys.scope(element)`
on the part where they work, or `at: "host"` beside `rows` for the whole widget, and
`keys.control(button, id)` on the button. A text field keeps Enter, editing keys and
every character, `Mod+s` included, from the scopes around it, so for such a key put the
scope on the field.
`keys.badge(element, id)` shows the key. For a field a library makes in a Mount, set
`keys.field`'s attributes on it. In an editor of existing content, `Mod+s` saves.

Those keys work while the user's last focus or click was in that part. Where the widget
is the page's one tool, use `at: "host"` and write `<lf-name autofocus tabindex="-1">`,
so that they work as the page opens and after a press on the widget's own words.

In a widget that asks, mark each answer's row `answer: true`. Its digit, 1 to 9,
works anywhere in the question. Draw it with `keys.badge`. Class a recommended
answer's name `lf-recommended`.

A click reaches only the innermost handler, a tooltip's included, so put a press on the
control itself. For a part of a drawing, such as a chart's point, draw `placedTip` from
`/runtime/lib/tooltip.js` while the pointer is on it.

### Focus, step landings, and popovers

Focus stays on a node that a redraw keeps, so key every row. A row that moves from one
parent to another, such as a card between columns, keeps it only as a bound child
(`Component.childMany`, as `lf-board.ts` does). In `update`, use `HtmlCommand.focus` for
a plain `"move"` to a ref, `Focus.make` when you need `"return"` / `"press"` or a
descendant `selector`, and `HtmlCommand.scrollIntoView(ref, () => Component.noop, options)`
to reveal a ref through Leaf's inset-aware landing scroll; inside a `Mount` or DOM
callback holding a live node, call `Focus.to(element, cause)` or
`scrollIntoView(element, options)` from `effect-widget.js`. When a press removes the
control that had focus, or
a script closes a popover, send focus somewhere the user expects, such as the opener
with `"return"`. Popovers are native `<dialog>` or `[popover]` with the `lf-popover`
class. A widget that steps through stops, such as a diff's hunks, keeps `WalkStop` on
the current one, with `step` raised at each landing.

## Threads and visual parts

From `/runtime/threads.js`: `ThreadCards(h, { key, props: { item } })` draws a row's
threads beside it rather than in the margin, once per row, where `item` is the key you
gave `itemMarks`. `ThreadMark` draws the button that starts and opens a thread.
`ComposeThread.make({ item })` opens the comment box on that row, or on the part with that
id of a drawing that declares its parts in `visual` (`picture-parts.md`).
`ThreadCards` folds resolved threads under one `<details>` inside
`[data-lf-thread-surface]`, which you style by `> details > summary`.

To draw whole conversations in a layout of your own, mount
`PrimaryThreadView({ ready, release })` on an element of the widget's view, and draw a
`ThreadPart` for each part shown now: `"thread"`, `"message"` for one turn by its key,
or `"reply"`. Leaf draws each part there, where the page's CSS styles it. It emits
a `Threads` event with the threads to lay out, and `Open` with one to show. Once you have drawn
what one asks for, pass its `token` in `ready`. Until then the page, or the link that led
there, waits. Raise `release` to show news it held back. When the widget stops drawing
this view, the thread open in it closes, and Back to the view asks for it again. A widget
that only hides its conversations, as behind a switch, passes `hidden: true` while it
does. For a chat, pass `keeps: true`: a send then leaves the user in its box, the last text
field it draws, and `c` puts them there from anywhere that isn't something to comment on.
The widget needs an `id`. To open a thread in place of a list, follow `readThreads(get)`: `open` is the
key of the thread that stands open, and goes to null when Back closes it, so the list
returns then. `drafted` holds the reply the user hasn't sent in each thread, by its id. A
whole thread draws its own Resolve on its first message, which `resolves: false` leaves to
the view's own head. `hint` is what an empty `"reply"` part says.
`examples/developer/lunch-chat.page` under `leaf --root` is one to copy.

## Framing other Leaf pages (`?focus=` and `leaf-embed`)

A workspace package that embeds other served Leaf pages on the same host shows one
question or thread of a page with `?focus=<target>` in its URL
(`browser/runtime/features/focus-mode.ts`). It takes its frames from
`createEmbedStagePool` in `/runtime/lib/embed-stage.js`, whose header says how the two
pages talk, as `lf-inbox.ts` does.

## Pages without Leaf

Widgets need Leaf's runtime. `leaf page export` writes a page to one file that keeps
what each widget drew ([serving-pages.md](serving-pages.md), "Exported files").
