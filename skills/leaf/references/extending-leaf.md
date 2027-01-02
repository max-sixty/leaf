# Extending Leaf

Start from `leaf package init PACKAGE --widget TAG`, which makes a widget that works, and
change it. A widget that only one page uses needs no package: its declaration goes in
the page's `page/registry.json`, its module in `page/widgets/<tag>.js` (or `.ts`) and its
CSS in the page's own stylesheet. This guide holds what neither the starting widget nor a
check tells you. The rest is under `leaf --root`:

- **What a declaration may hold**: `$keys`, `$attributes` and `$verbs` in
  `browser/registry.json`.
- **Runtime API** (`/runtime/leaf.js`): widgets, Commands, reactive atoms, page readings,
  DOM helpers, and threads (`browser/runtime/leaf.ts`,
  `browser/runtime/host/leaf-services.ts`, `browser/runtime/annotations/thread-widgets.ts`,
  and `WidgetMeta` in `browser/runtime/state/widget-output.ts` for optional named metadata
  exports `says`, `itemLabel`, `standIn`, `select`).
- **Effect UI** (`/vendor/effect-ui.js`): `browser/types/public/deps/effect/dist/ui/`.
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
  `import type` for type-only imports. `leaf package check` type-checks a package's `.ts`
  modules. For `page/widgets`, run
  `bun check --no-script -p "$(leaf --root)/browser/types/tsconfig.package.json" page/widgets`.
  Run `leaf package types <package>` after editing `registry.json` to update
  `registry.d.ts` (which `widgetContract<Tag>()` binds to `props` and `RecordAction`).
  It also types each data contract your widgets use, as in
  `import type { DataFileList } from "../registry.js"`. Where another package declares
  the contract, add `--with OTHER`, that package's name or a path such as `./other`. That
  copies the type, so run it again when the other package changes.
  An import with no types, such as one by URL, is `any`: for a library in your package's
  `vendor/` to be checked too, import it as `../vendor/lib.js` beside a `lib.d.ts`. For
  editor diagnostics and completions, point an uncommitted `.leaf` symlink at
  `leaf --root` (`ln -sfn "$(leaf --root)" .leaf`) and add a `tsconfig.json` that extends
  `./.leaf/browser/types/tsconfig.package.json`.

Of Leaf's own files, import only the modules that `$public-modules` in
`browser/runtime/kernel-registry.json` lists, and the names a bundled package's
instructions tell you to import, such as `motion`'s `MotionClock`. Anything else, such as
another name in a bundled package's widget module, can change or go in any Leaf update,
and a check may not report the import.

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

Path packages copy into the page, so rerun `leaf page init` with the same `--package`
flags after edits. Later tag declarations replace earlier ones whole; `$` maps (such as
`$data`) merge by key, and `null` deletes a key.

### Declaring a widget

A declaration needs a `description`. Give it an `example` as well, for the check below
to draw. Give the schema of each contract it reads `examples`: the check draws it with
the first. A widget that only frames what the author wrote needs only its declaration
and CSS.

### Checking before handoff

`leaf package check PACKAGE --render` draws each example and presses its controls, but
it refuses what the presses record. So try whatever appears only after an answer with
`leaf page try`, on a page that uses the widget. Its script can fetch `/api/events` to
test what wakes the agent: the event of an act that answers the question has
`attention: true`, and that of a mark before it `attention: false`. Fix the check's
`css-` and `js-` warnings too.

## Widget components and lifecycle

A widget is an Effect UI component exported as `default` from `widgets/<tag>.js` (or
`.ts`, where `export default MyWidget satisfies WidgetComponent` checks its service
requirements). Keep `update` and `view(h, model)` pure. Read an
attribute as `h.props.attrs.NAME`, and the text of a tag whose `content` is `data` as
`h.props.value`, a prop the component declares itself.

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
- **Give `children` flat lists**, as `rows.flatMap((row) => [term(row), words(row)])`.
  `renderSource` gives a list for `h.props.children`.
- **Read `$.props` before the first step in `update`.** `$.evolve(…)` and `$.run(…)`
  return the next step, which has no `props`.
- **Read what a handler gets, not a browser event**: `.on("input", ({ value }) => …)`.
  One that throws fails the widget, and loses typed words that no draft holds.

Put listeners, observers, timers and libraries in a `Mount` (`lf-worktree.ts`), which
cleans up after them, and work that a message starts in a `Command` (`lf-gloss.ts`). The
Effect of either returns a message or `Component.noop`: one that returns nothing fails the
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

What a verb records and who hears of a press, typed words, rows of data, and places drawn
on demand are in [`extending-verbs.md`](extending-verbs.md).

### Where a widget keeps its state

Record what Undo should reverse, or what the agent or another tab should see. Keep the
rest in the tab.

| State                                    | Keep it in                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| An answer, a move, an edit               | a verb: `RecordAction` writes it, `UndoAction` undoes it, `h.props.state` holds it  |
| Words being typed                        | the verb's draft: `WidgetField`, or `Draft` (`/runtime/leaf.js`)                    |
| Fields the page's author writes in it    | a map by `name` in a verb's `detail` (`propertyNames`), so Leaf knows what was sent |
| An open row, a filter                    | `Kept`, for as long as the browser tab is open                                      |
| Which of the author's views is showing   | `views` with `viewsOf` for links, and `data-lf-top-level-views` for Back            |
| Data that changes while the page is open | an `inputs` entry, bound to a `data/` source or another widget's output             |
| How far a moment or a day is from now    | Leaf's `lf-age`: `Html.customElement({ tag: "lf-age" })`, given a `datetime`        |

With no signal, an action waits in the open page until the signal is back. If the tab
closes first, the page's next opening sends it where its verb is quiet, and otherwise
tells the user it wasn't sent. What a failed `SaveFile` would have written isn't kept.

Define tab-scoped state once with `Kept.atom({ key, schema, defaultValue })`. For state
that drives `view` directly, list the atom under `reads` with
`select: (_model, props) => props`, read `h.reads` in `view` and `$.reads` in `update`,
and write it with `$.run(MyAtom.set($.props, next))`. When `Model` owns live state (such
as playback position or an edit buffer) and writes back to `Kept` only on commit, read its
initial value once, in `init: ({ props }) => …`, with `MyAtom.read(props)` instead of
subscribing in `reads`.
Widgets with an `id` persist across reloads for as long as the browser tab is open;
unnamed widgets keep the value in memory without sharing it. An open `<details>` needs
only a `data-lf-open-key` that names it and an `id` on the widget, and is not kept where
it has a `name`.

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

Report a declared output on `Leaf` (`report: (model, props) => ({ outputs: { ... } })`), or
from `view` with `Tell(h, { props: { outputs } })` when a value depends on `h.reads`. Give an
input `"reference": "for"`, and `"source": "source"` too where the agent's data could supply
the same value, as `lf-metric` does.

Where the contract says how to set it, as `choice` and `values` do, a reader asks the holder
on a press or a drag with
`Invoke.make({ to, command: "--set", value, label })`, where `to` is the holder's id, and a
button asks with `commandfor`, `command="--set"` and `value`. The contract says how `value`
is written. The holder does what the user's own press there would do, recording it where
that records, with `label` or the button's words to name it in Undo:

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
untyped, and `package check` refuses a `.ts` component that reads it so, so give it its type
first, as in `const Filter: Component.SharedKey<"Filter", readonly string[] | null> = FilterShare;`,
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
- **Other live pages**: `LivePages` is a `UiAtom` whose value is
  `null` until read, and subscribing to it under `reads` (or via `get(LivePages.atom)`)
  asks the page's stream for the list. `ServedLivePage` in `browser/types/contract.ts` lists
  what each page holds. To link to an item, set the URL's fragment to its `target`, or
  to `thread=<id>`. Keep its query, which holds the key that opens the
  page. A question whose `offer` isn't `null` can be answered from here:
  `AnswerQuestion.make({ page, question, choice, reading })`
  takes the page's `page_key`, the question's `id`, the `id` of one of the offer's
  `choices` (or `null` to take the answer back) and the offer's `reading`. That page
  records it as a press there. If it refuses, the Command fails with words to show.

When incoming updates to a live reading or bound input would shift what the user is
reading, mount `HoldReading` from `/runtime/leaf.js`, as `lf-activity.ts` does. It emits
`{ shown, pending }` and holds updates until drawing them would move nothing in view or `release` advances.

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
`keys.control(button, id)` on the button. A text field keeps every character typed in
it, so a ready-made answer's digit works before the field opens: where `b` puts the user
in a reason's field to type, `1` gives the first ready reason in place of `b`. A field
also keeps Enter, editing keys and `Mod+s` from the scopes around it, so for those put
the scope on the field.
`keys.badge(element, id)` shows the key. For a field a library makes in a Mount, set
`keys.field`'s attributes on it. In an editor of existing content, `Mod+s` saves.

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
descendant `selector`, and `HtmlCommand.scrollIntoView(ref, () => Component.noop, options)`
to reveal a ref through Leaf's inset-aware landing scroll; inside a `Mount` or DOM
callback holding a live node, call `Focus.to(element, cause)` or
`scrollIntoView(element, options)` from `/runtime/leaf.js`. When a press removes the
control that had focus, or
a script closes a popover, send focus somewhere the user expects, such as the opener
with `"return"`. Popovers are native `<dialog>` or `[popover]` with the `lf-popover`
class. A widget that steps through stops, such as a diff's hunks, keeps `WalkStop` on
the current one, with `step` raised at each landing.

## Threads and visual parts

From `/runtime/leaf.js`: `ThreadCards(h, { key, props: { item } })` draws a row's
threads beside it rather than in the margin, once per row, where `item` is the key you
gave `itemMarks`. `ThreadMark` draws the button that starts and opens a thread.
`ComposeThread.make({ item })` opens the comment box on that row, or on the part with that
id of a drawing that declares its parts in `visual` (`picture-parts.md`).
`ThreadCards` folds resolved threads under one `<details>` inside
`[data-lf-thread-surface]`, which you style by `> details > summary`.

To draw whole conversations in a layout of your own, mount
`PrimaryThreadView({ ready, release })` on an element of the widget's view, and draw a
`ThreadPart` for each part shown now: `"thread"`, `"message"` for one turn by its id,
or `"reply"`. Leaf draws each part there, where the page's CSS styles it. It emits
a `Threads` event with the threads to lay out, and `Open` with one to show. Once you have drawn
what one asks for, pass its `token` in `ready`. Until then the page, or the link that led
there, waits. Raise `release` to show news it held back. When the widget stops drawing
this view, the thread open in it closes, and Back to the view asks for it again. A widget
that only hides its conversations, as behind a switch, passes `hidden: true` while it
does. For a chat, pass `keeps: true`: a send then leaves the user in its box, the last text
field it draws, and `c` puts them there from anywhere that isn't something to comment on.
The widget needs an `id`. To open a thread in place of a list, follow `readThreads(get)`: `open` is the
id of the thread that stands open, and goes to null when Back closes it, so the list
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
what each widget drew ([serving-pages.md](serving-pages.md), "Copies").
