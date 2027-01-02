# Extending Leaf

Start from `leaf package init DIR --widget TAG`, which makes a widget that works, and
change it. For a widget of one page, `DIR` is that page's `page/` folder, and the page
links its CSS as `/page/defaults.css`. `leaf package check` takes that folder too. This
guide holds what neither the starting widget nor a check tells you. The rest is under
`leaf --root`:

- **What a declaration may hold**: `$keys`, `$attributes` and `$verbs` in
  `browser/registry.json`.
- **Runtime API** (`/runtime/leaf.js`): `browser/runtime/leaf.ts`,
  `browser/runtime/host/leaf-services.ts`, `browser/runtime/annotations/thread-widgets.ts`,
  and `WidgetMeta` in `browser/runtime/state/widget-output.ts` for what a module may
  export beside its widget.
- **Effect UI** (`/vendor/effect-ui.js`): the modules that
  `browser/types/public/vendor/effect-ui.d.ts` names, each with its types under
  `browser/types/public/node_modules/effect/dist/`.
- **Public library** (`/runtime/lib/*.js`): the header of each module in
  `browser/runtime/lib/`, or of the `browser/runtime/shared/` module it re-exports, such
  as `controls.ts` and `digest.ts`.
- **Styling names**: `$public-styling` in `browser/runtime/kernel-registry.json`
  (tokens, classes, and `data-lf-*` attributes, alongside `$marks` and
  `browser/registry.json` idioms), with token values in `browser/styles/tokens.css` and
  rules in [`extending-styling.md`](extending-styling.md).
- **Widgets to start from**, in `packages/`: copy `lf-metric.ts` for a self-contained
  example, or read `lf-options.ts` (a choice and typed words) and `lf-diff.ts` (many rows
  that take comments) for larger patterns. A module in your package's `widgets/` or in
  `page/widgets/` may be erasable TypeScript. Import `helper.ts` as `./helper.js`, and use
  `import type` for type-only imports. `leaf package check` type-checks the `.ts` modules.
  Run `leaf package types <package>` after editing `registry.json` to update
  `registry.d.ts` (which `widgetContract<Tag>()` binds to `props` and `RecordAction`).
  It also types each data contract your widgets use, as in
  `import type { DataFileList } from "../registry.js"`. Where another package declares
  the contract, add `--with OTHER`, that package's name or a path such as `./other`. That
  copies the type, so run it again when the other package changes.
  For a library in `vendor/` to be checked too, import it as `../vendor/lib.js` beside a
  `lib.d.ts`.

From a bundled package's widget module, import only the names its instructions tell you
to, such as `motion`'s `MotionClock`. Another can change or go in any Leaf update, and no
check reports the import.

## Interface goals

[SOUL.md](../SOUL.md) holds for widgets too. In a widget it means:

- **Hold still under the pointer.** Redraws, new data and tooltips move nothing the user
  is about to press.
- **Few, quiet controls**, built by role (`ACTION_FACES` in
  `browser/runtime/shared/control-faces.ts`) from `/runtime/lib/controls.js`. Draw none
  that nobody asked for. Put those the user seldom needs behind its `optionsMenu`, a
  quiet ⋯ that opens a box of them in place.
- **Nothing essential in a tooltip**, since a touch screen has none. A `title` shows as
  a Leaf tooltip, so an element whose view draws a tooltip needs none. Give a drawing an
  `aria-label` rather than an SVG `<title>`, which the browser draws in its own look.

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
| `registry.json`              | each tag's declaration, and contracts in `$data.contracts`    |
| `registry.d.ts`              | generated verb and data-contract types (`leaf package types`) |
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

To save a page's widget for the user's later pages, put its declaration, any data
contract it reads, its module and its CSS in a package of their own, kept where it lasts,
and install that. An install replaces the whole package, so where they have one already,
add to its source, or if you can't find that, to a copy of what is installed (`path` in
`leaf package list`).

Path packages copy into the page, so rerun `leaf page init` with the same `--package`
flags after edits. Later tag declarations replace earlier ones whole; `$` maps (such as
`$data`) merge by key, and `null` deletes a key.

### Declaring a widget

Give a declaration an `example`, for the check below to draw, and the schema of each
contract the package declares `examples`, since the check draws each widget that reads it
with the first. A widget that only frames what the author wrote needs only its declaration
and CSS.

### Checking before handoff

`leaf package check PACKAGE --render` draws each example and presses its controls, but
it refuses what the presses record. So try whatever appears only after an answer with
`leaf page try`, on a page that uses the widget. Its script can fetch `/api/events` to
test what wakes the agent: the event of an act that answers the question has
`attention: true`, and that of a mark before it `attention: false`.

## Widget components and lifecycle

A widget is an Effect UI component exported as `default` from `widgets/<tag>.js` (or
`.ts`, where `export default MyWidget satisfies WidgetComponent` checks its service
requirements). Keep `update` and `view(h, model)` pure. Read an
attribute as `h.props.attrs.NAME`, and the text of a tag whose `content` is `data` as
`h.props.value`, a prop the component declares itself.

### Connection and Effect lifetimes

No check reports these mistakes:

- **Draw the author's children.** What the author wrote inside the tag is in
  `h.props.children`, and what the view doesn't draw with `renderSource` vanishes. A
  theme's text rules stop at a box marked `data-lf-gen`, so inside one draw them in a
  `data-lf-authored` element, and style your own headings and tables there.
- **Guard on `h.props.readonly`**, which is true where a page quotes the widget as an
  example, and in an exported page if the widget has `verbs`. Its buttons would look live
  there and record nothing, so draw what stands without them. `h.props.exported` is true in
  any exported page: a widget that starts threads leaves its box out there, and one that also
  works by itself keeps that part (`extending-verbs.md`, "In a copy").
- **Set a field's words with `.value(words)`.** `.attr("value", …)` sets no `textarea`,
  nor a field that the user has typed in.
- **Draw SVG text with `h.svgText`.** `h.text` makes a text node, which SVG doesn't
  show.

Put listeners, observers, timers and libraries in a `Mount` (`lf-worktree.ts`), which
cleans up after them, and work that a message starts in a `Command` (`lf-gloss.ts`). The
Effect of either returns a message or `Component.noop`. Draw a custom element with
`Html.customElement({ tag })`. Place `Tell(h, { key, props: { busy: true } })` while
something is still loading (one keyed `Tell` per independent hold), which the page then
waits for, and `Tell(h, { props: { failure: { reason } } })` (with optional `source` text) while the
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

What a verb records and who hears of a press, typed words, rows of data, and places drawn
on demand are in [`extending-verbs.md`](extending-verbs.md).

### Where a widget keeps its state

Record what Undo should reverse, or what the agent or another tab should see. Keep the
rest in the tab.

| State                                    | Keep it in                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| An answer, a move, an edit               | a verb: `RecordAction` writes it, `UndoAction` undoes it, `h.props.state` holds it  |
| Words being typed, an edit not yet saved | `Draft` (`/runtime/leaf.js`), which `WidgetField` keeps for a verb's words          |
| Fields the page's author writes in it    | a map by `name` in a verb's `detail` (`propertyNames`), so Leaf knows what was sent |
| An open row, a filter                    | `Kept`, for as long as the browser tab is open                                      |
| Which of the author's views is showing   | `views` with `viewsOf` for links, and `data-lf-top-level-views` for Back            |
| What you and the user both change        | a text file bound with `leaf file bind` (below)                                     |
| Data that changes while the page is open | an `inputs` entry, bound to a `data/` source or another widget's output             |
| How far a moment or a day is from now    | Leaf's `lf-age`: `Html.customElement({ tag: "lf-age" })`, given a `datetime`        |

A press that a verb recorded goes on covering what you later write in the markup, so keep
what you both change, such as a map's tiles, in a bound file.
`boundFile(get, binding).run`, read in a `UiAtom`, changes each time the file is written.
Then issue `ReadFile.make({ binding })`, which gives `{ text, revision }`.
`SaveFile.make({ binding, revision, text })` gives the same, or writes nothing and gives
`{ refused, current }`. Where the file has changed since that `revision`, `current` is the
newer one: make the user's change again in its `text` and save that. Otherwise `current`
is `null`, so show `refused` and keep the draft.

Until a save succeeds, keep the user's change in
`Draft.family({ id, verb: "file", unit: binding })`: `Kept` would lose it as the tab
closes. Leaf joins two tabs' drafts field by field, so a draft that holds one change is
overwritten, or comes back after it was saved. Copy how `lf-file-editor.ts` does it:
each tab writes a field of its own (`KeepWords`), takes up what other tabs left
(`keptWords`), and clears those along with its own. Leaf neither records a save nor
tells you of it, so give the widget its own Undo. Keep that Undo's `Mod+z` row when it
has nothing to take back, or the press takes back the user's last comment or answer.

Define tab-scoped state once with `Kept.atom({ key, schema, defaultValue })`, where
`defaultValue` is a function that returns it. For state
that drives `view` directly, list the atom under `reads` with
`select: (_model, props) => props`, read `h.reads` in `view` and `$.reads` in `update`,
and write it with `$.run(MyAtom.set($.props, next))`. Where `Model` owns the live value and
writes it to `Kept` only on commit, read it once in `init` with `MyAtom.read(props)`. An
open `<details>` needs only a `data-lf-open-key` that names it, and no `name`. Neither
outlasts a reload unless the widget has an `id`.

For other words that time changes, read `Clock` under `reads`.

### Sharing data between widgets

Any widget can read a `data/` source for itself. So share what only the page knows: what
the user picked, typed or set, or where they are. Share it as it stands, whether or not
they have sent it.

**Widgets that show one thing together**, such as four drawings of one walk, share a
`UiAtom`, which a module they all import exports:

```js
export const Place = UiAtom.share(Atom.make(0).pipe(Atom.keepAlive), {
  name: "hike/Place",
});
```

Each reads it under `reads`, as `{ place: Place }`, and sets it with
`$.run(Place.set(6.9))`. None of them owns it, so any can be taken off the page. There is
one value for the whole page. `Atom.make(stream)` runs its stream once in a tab, however
many widgets read it, as Leaf's `Work` does.

**Where one widget holds the value**, share it through a data contract, bound by id. That is
so where the widget records it, where a page could hold two of them, and where the widgets
were written apart, as yours and Leaf's were. The holder declares an output, and the reader
names the holder in `for`. Use the contract that says what the value means to the user, so
that the page's author can put another holder in its place:

| What the user does                     | Contract        | Its value                      |
| -------------------------------------- | --------------- | ------------------------------ |
| picks one of several, or stands at one | `choice`        | which one, and all of them     |
| sets several things                    | `values`        | each one's value, by its name  |
| narrows a list                         | `rows`          | the ids of the rows that match |
| writes                                 | `text-document` | the words                      |

Declare one of your own only for a value that none of these fits.

Report an output as `$keys` says, with `Tell` in `view` when its value depends on `h.reads`.
Give an input `"reference": "for"`, and `"source": "source"` too where the agent's data could supply
the same value, as `lf-metric` does.

Where the contract says how to set it, as `choice` and `values` do, a reader asks the holder
on a press or a drag with
`Invoke.make({ to, command: "--set", value, label })`, where `to` is the holder's id, and a
button asks with `commandfor`, `command="--set"` and `value`. The contract says how `value`
is written. The holder does what the user's own press there would do. Where that records, pass
`label`, which for a button is its words, as the `summary` of the `RecordAction`, and Undo
names the change by it:

```js
reads: {
  leaf: {
    provider: Leaf,
    optional: true,
    onChange: (ask) =>
      ask?._tag === "Invoke" && ask.command === "--set"
        ? Msg.Asked({ value: ask.value, label: ask.label })
        : undefined,
  },
},
```

A command that sets no value, such as `--reset`, has a name of its own. Nothing checks that
the holder handles it.

**A widget and those inside it** share state by Effect UI's `shares` and `reads`.

To read another package's `UiAtom` or share, import it from `/widgets/<tag>.js`. It comes
untyped, which the check refuses, so give it its type first, as in `const Filter: Component.SharedKey<"Filter", readonly string[] | null> = FilterShare;`,
or `UiAtom.Shared<name, value>` for a `UiAtom`. Each widget records only its own verbs.

## Reading the page and content helpers

Call a function here that takes `get` in a `UiAtom` that the component names under
`reads`, as `lf-tally.ts` does, so that the widget redraws as what it read changes.
Outside a component, pass `readAtom` from `/runtime/leaf.js` instead, which reads once.

The first draw already holds the user's recorded answers, and `onChange` tells only of
later changes. A widget that compares a change with what stood before takes its first
reading through a message from a `Mount` on its root, since `init`'s Commands can run
before the widget's `reads` are bound.

- **Structure and words**: `readPageSource` and `sourceById`, plus `sourceText(node)` and
  `sourceInline(node)` (which take no `get`), all from `/runtime/leaf.js`.
- **Work on the page**: subscribe to `Work` under `reads` (or read
  `get(Work.atom)` in a derived atom) for `{ phase, all, unanswered, user, byId, work }`.
  Until `phase` is `"ready"` its lists are empty, so a count would say 0. In `work`,
  `questions` holds open questions (one row per answer), `answered` ended or dropped ones,
  `tasks` open tasks, `finished` ended ones, and `plan` top-level goals (row shapes:
  `listsAtom` in `browser/runtime/records/work/place.ts` and `PlanStep` in
  `browser/runtime/state/work-list-api.ts`). `Navigate.make({ to: { work: id } })` goes
  to one.
- **Threads**: subscribe to `Threads` under `reads` (or `get(Threads.atom)`)
  for `{ phase, threads }`. Use `readThreads(get)` for its lazy fields (`drafted`, `open`,
  `composing`, `commentable`).
- **One part of the page**: pass its id second to `readWork` or `readThreads`.
  `readWork` then returns other fields, which `place.ts` lists too.
- **Other live pages**: `LivePages`, a `UiAtom` that is `null` until the list arrives
  (`ServedLivePage` in `browser/types/contract.ts`). To link to an item, set the URL's
  fragment to its `target`, or to `thread=<id>`, and keep its query, which holds the key
  that opens the page. `AnswerQuestion` answers a question whose `offer` isn't `null`;
  its `page` is the page's `page_key`.

When incoming updates to a live reading or bound input would shift what the user is
reading, mount `HoldReading` from `/runtime/leaf.js`, as `lf-activity.ts` does. It emits
`{ shown, pending }` and holds updates until drawing them would move nothing in view or `release` advances.

`sourceInline` and a task row's `detail` give words that can hold markup, such as `<code>`.
Draw them with `renderInline` from `/runtime/lib/inline.js`.

Words drawn inside a control are left out of comments and search unless the element has
`data-lf-said`. A printed page leaves out a control, and a default export grays it. Where a
button's words are the name of something the widget shows, as in a list of tables whose
names open them, give the button `data-lf-echo`, which prints the name and keeps it dark in
a copy. `data-lf-said` does that too.

## Keyboard commands, focus, and input

### Commands and keyboard routes

Declare keys with `withKeys(h, { title, rows }, (keys) => view)`, so Leaf lists them and
resolves clashes. Each row has an `id` such as `signoff.next`, a `title`, `keys` in
`KeyboardEvent.key`'s names (`"ArrowLeft"`, `" "`), the `message` the matching button
sends, and `when: false` while that button is disabled. Put `keys.scope(element)`
on the part where they work, or `at: "host"` beside `rows` for the whole widget, and
`keys.control(button, id)` on the button. A text field keeps every character typed in
it, so a ready-made answer's digit works before the field opens: where `b` puts the user
in a reason's field to type, `1` gives the first ready reason in place of `b`. A field
also keeps Enter, editing keys and `Mod+s` from the scopes around it, so for those put
the scope on the field.
`keys.badge(element, id)` shows the key. For a field a library makes in a Mount, set
`keys.field`'s attributes on it. In an editor of existing content, `Mod+s` saves.

A drawing with many parts to press is one Tab stop: give the part the user is on
`tabindex` 0 and the rest -1, and move between them with rows for the arrow keys.

Those keys work while the user's last focus or click was in that part. Where the widget
is the page's one tool, use `at: "host"` and write `<lf-name autofocus tabindex="-1">`,
so that they work as the page opens and after a press on the widget's own words.

In a widget that asks, mark each answer's row `answer: true`. Its digit works anywhere in
the question. An answer whose title is a digit has that one, and one in words the next,
unless its `keys` hold a digit, as `["3"]` for "3 out of 10". Draw it with `keys.badge`.
Class a recommended answer's name `lf-recommended`.

A click reaches only the innermost handler, a tooltip's included, so put a press on the
control itself. For a part of a drawing, such as a chart's point, draw `placedTip` from
`/runtime/lib/tooltip.js` while the pointer is on it.

### Focus, step landings, and popovers

Focus stays on a node that a redraw keeps, so key every row. A row that moves from one
parent to another, such as a card between columns, keeps it only as a bound child
(`Component.childMany`, as `lf-board.ts` does). In `update`, use `HtmlCommand.focus` for
a plain `"move"` to a ref, `Focus.make` when you need `"return"` / `"press"` or a
descendant `selector`, and `HtmlCommand.scrollIntoView(ref, () => Component.noop,
options)` to reveal a ref through Leaf's inset-aware landing scroll; inside a `Mount` or
DOM callback holding a live node, call `Focus.to(element, cause)` or
`scrollIntoView(element, options)` from `/runtime/leaf.js`, in `reveal(element, go)`'s
`go` where a closed fold or tab may hold it. When a press removes the control that had
focus, or a script closes a popover, send focus somewhere the user expects, such as the
opener with `"return"`. Popovers are native `<dialog>` or `[popover]` with the
`lf-popover` class. A widget that steps through stops, such as a diff's hunks, keeps
`WalkStop` on the current one, with `step` raised at each landing.

## Threads and visual parts

From `/runtime/leaf.js`: `ThreadCards(h, { key, props: { item } })` draws a row's
threads beside it rather than in the margin, once per row, where `item` is the key you
gave `itemMarks`. `ThreadMark` draws the button that starts and opens a thread.
`ComposeThread.make({ item })` opens the comment box on that row, or on the part with that
id of a drawing that declares its parts in `visual` (`picture-parts.md`).
`ThreadCards` folds resolved threads under one `<details>` inside
`[data-lf-thread-surface]`, which you style by `> details > summary`.

To draw whole conversations in a layout of your own, such as a chat, mount
`PrimaryThreadView` on an element of the view and draw a `ThreadPart` for each part shown,
as `examples/developer/lunch-chat.page` under `leaf --root` does. Their comments in
`thread-widgets.ts` say what each passes. To open a thread in place of a list, follow
`readThreads(get)`: `open` is the id of the open thread, and goes to null when Back closes
it, so the list returns then. `drafted` holds each thread's unsent reply by the thread's
id. `resolves: false` leaves a whole thread's Resolve to the view's own head.

## Framing other Leaf pages (`?focus=`)

A page that embeds other served Leaf pages takes its frames from `createEmbedStagePool` in
`/runtime/lib/embed-stage.js`, as `lf-inbox.ts` does. `?focus=<target>` in a page's URL
shows one question or thread of it.
