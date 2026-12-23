# Extending Leaf

How to write a widget, a theme or a package. Start from
`leaf package init PACKAGE --widget TAG`, which makes a widget that works, and change
it. A widget that only one page uses needs no package: its declaration goes in the
page's `page/registry.json`, its module in `page/widgets/<tag>.js` and its CSS in the
page's own stylesheet. This guide holds what neither the starting widget nor a check
tells you. The rest is in the code under `leaf --root`:

- **What a declaration may hold**: `$keys`, `$verbs` and `$awaits` in
  `browser/registry.json`.
- **Widgets** (`/runtime/effect-widget.js`): `browser/runtime/effect-widget.ts`, and
  `WidgetMeta` in `browser/runtime/state/widget-output.ts` for `defineWidget`'s options.
- **Commands**, such as `RecordAction`, `Navigate` and `Announce`, from
  `effect-widget.js` too: `browser/runtime/host/leaf-services.ts`.
- **Typed words, focus, and readings of the page and its work**
  (`/runtime/widget-api.js`): `browser/runtime/widget-api.ts`.
- **Threads** (`/runtime/threads.js`): `browser/runtime/threads.ts`.
- **Shared web code** (`/runtime/lib/*.js`): the header of each module in
  `browser/runtime/lib/`, such as `controls.ts`, `tooltip.ts`, `icon-paths.ts` and
  `digest.ts`.
- **Tokens**: `$public-styling` in `browser/runtime/kernel-registry.json`, with values
  in `browser/styles/tokens.css`.
- **Widgets to copy from**, in `packages/`: `lf-options.ts` for a choice,
  `lf-options-addition.ts` for typed words, `lf-metric.ts` for live data, `lf-diff.ts`
  for many rows that take comments.

## Interface goals

[SOUL.md](../SOUL.md) holds for widgets too. In a widget it means:

- **Hold still under the pointer.** Redraws, new data and tooltips move nothing the user
  is about to press.
- **Never lose typed words**, and show what a press did at once.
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

A package is a directory of plain browser modules and CSS, with no build step. Every
part is optional:

| File                         | Holds                                                         |
| ---------------------------- | ------------------------------------------------------------- |
| `registry.json`              | the declaration of each tag, and data contracts under `$data` |
| `widgets/<tag>.js`           | the module of a widget that draws                             |
| `theme.css`                  | how the author's own headings, text and tables look           |
| `defaults.css`               | how the package's widgets look                                |
| `overrides.css`              | rules that win over every package's defaults and the Layouts  |
| `chrome.css`                 | how Leaf's own panel, cards and comment box look              |
| `widget-shadow.css`          | rules for widgets that draw in a shadow root too              |
| `instructions/<audience>.md` | what each audience needs to know, with no top heading         |
| `vendor/`, `scripts/`        | libraries it ships, and what `leaf package run` runs          |

`leaf package list` shows the first paragraph of `instructions/author.md`, so say there
when to use the package. Whatever their selectors, `theme.css` ranks below every
package's `defaults.css`, then come the Layouts, `overrides.css` and the page's own CSS.

A page keeps its own copy of a package given by path, so after you edit the package run
`leaf page init` again with the same `--package` options. A later package's declaration
of a tag replaces an earlier one whole. A `$` map, such as `$data`, merges by its
members, and a member set to `null` is deleted.

### Declaring a widget

A declaration needs a `description`. Give it an `example` as well, for the check below
to draw. A widget that only frames what the author wrote needs its declaration and CSS,
and no module.

### Checking before handoff

`leaf package check PACKAGE --render` draws each example and presses its controls, but
it refuses what the presses record. So try whatever appears only after an answer
yourself, on a served copy of a page. Fix its `css-` and `js-` findings too, though they
are only advice.

## Widget components and lifecycle

A widget is an Effect UI component that its module exports as `default` through
`defineWidget`. Keep `init`, `update` and `view` pure over props and Model.

### Connection and Effect lifetimes

These mistakes pass every check:

- **Draw the tag with `drawRoot`.** Without it the page holds no `<lf-…>` element, so
  its `id` and its CSS are gone.
- **Draw the author's children.** What the author wrote inside the tag is in
  `h.props.children`, and what the view doesn't draw with `drawSource` vanishes from the
  page. A theme's text rules stop at a box marked `data-lf-gen`, so inside one draw them
  with `drawAuthored`, and style headings and tables of your own there yourself.
- **Guard on `h.props.exhibit`**, which is true where a page quotes the widget as an
  example. Its buttons would look live there and record nothing.
- **Give lengths as strings with units** in `.style({ marginTop: "1rem" })`. A bare
  number is dropped.
- **Draw SVG text with `h.svgText`.** `h.text` makes a text node, which SVG doesn't
  show.
- **Name an input's `property` apart from Leaf's own props**, such as `id`, `children`,
  `kept` or `activeView`, which it would replace (`widgetProps` in `effect-widget.ts`).

Put listeners, observers, timers and libraries in a `Mount`, which cleans up after them,
and draw a custom element with `Html.customElement({ tag })`. Draw `Busy` while
something is still loading, which the page then waits for, and `ShowFailure` while the
widget can't draw what it was given: Leaf then shows the reason and tells the agent. For
a failure that leaves the drawing whole, tell the agent with `reportFailure` from
`/runtime/lib/failure.js`, giving it a drawn element and the error.

Draw Markdown that the widget holds as the page would:
`drawSource(h, markdownSource(markdownBodyFragment(words, pageLinks), key))`, as
`lf-draft.ts` does. To keep the user's focus in it as the words change, pass the last
`markdownSource` result in place of `key`. For code that a Mount writes, call
`dressCode(node)` to colour it, and the function it resolves to as the Mount ends.

In a widget sent in a reply, `h.props.surface` is `"message"`. Leave out a text field
there that would stand above the thread's own reply box.

## State, data, and coordination

### Where a widget keeps its state

Record what Undo should reverse, or what the agent or another tab should see. Keep the
rest in the tab.

| State                                    | Keep it in                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------ |
| An answer, a move, an edit               | a verb: `RecordAction` writes it, `TakeBack` undoes it, `h.props.state` holds it     |
| A question that waits on the user        | `awaits`, without which the widget is never on their On Me list                      |
| Words being typed                        | the verb's draft: `WidgetField`, or `draft(id, verb)`                                |
| Fields the page's author writes in it    | a map by `name` in a verb's `detail` (`propertyNames`), so Leaf knows what was sent  |
| An open row, a filter                    | `Kept`, for as long as the browser tab is open                                       |
| Which of the author's views is showing   | `views`, with `viewsOf`, so that the address, Back and links into a hidden view work |
| Data that changes while the page is open | an `inputs` entry, bound to a `data/` source                                         |
| How long ago something happened          | Leaf's `lf-age`: `Html.customElement({ tag: "lf-age" })`, given a `datetime`         |

`Kept` needs four parts, and where one is missing the state is lost on reload, with no
finding: an `id` on the element, the name in `defineWidget`'s `kept` option,
`$.run(Kept.set({ id, name, scope: $.props.scope }, value))` in `update` at each change,
and `init` reading `props.kept?.[name]`. An open `<details>` needs only a
`data-lf-open-key` that names it and an `id` on the widget, and is not kept where it has
a `name`.

A drawing made once goes stale: "12m ago" as plain words never changes, and neither does
an "overdue" worked out from `Date.now()`. For a mark that time turns, read `Clock`
under `reads`.

### Verbs, `state`, questions, and bound data

**What a verb records.** `record: { attr: "choice" }` keeps one value in an attribute,
and `record: { kind: "attribute", attr }` a list of the members that carry it. Words and
a member's place have kinds of their own (`$verbs`). A `detail` schema holds anything
else.

**What an answer says.** Give a widget that asks `answerWords` in `defineWidget`'s
options, or the lists say only "Answered".

**Typed words.** Draw the field with `WidgetField`. It is Leaf's comment box on the
verb's draft, so half-typed words survive a reload and its keys, errors and Send are
Leaf's. The widget needs an `id`:

```js
import { Command, Component, Effect, Schema, UiSchema } from "/vendor/effect-ui.js";
import { RecordAction } from "/runtime/effect-widget.js";
import { draft, WidgetField } from "/runtime/widget-api.js";

const Message = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Sent: { text: Schema.String, attempt: Schema.optional(Schema.String) },
});
const SaveWords = Command.make(
  "SaveWords",
  { args: { id: Schema.String, text: Schema.String } },
  ({ id, text }) =>
    Effect.sync(() => {
      draft(id, "answer").save(text);
      return Component.noop;
    }),
);

// in `update`:
Edited: ($, { value }) => $.run(SaveWords.make({ id: $.props.id, text: value })),
Sent: ($, { text, attempt }) =>
  $.run(
    RecordAction.make({ verb: "answer", detail: { value: text }, attempt }).pipe(
      Command.asNoop,
    ),
  ),

// in `view`:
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
    Edited: ({ value }) => Message.Edited({ value }),
    RequestedSend: ({ text }) =>
      Message.Sent({ text, attempt: draft(h.props.id, "answer").read()?.attempt }),
  },
})
```

With `attempt`, Leaf empties the field as it sends, and puts the words back if the
answer is refused. Undo puts them back too where the verb declares
`record: { kind: "body" }`, or `creates.words` for words that make a new element. A verb
that sends words in a `detail` schema of its own, such as a decision with its reason,
loses them on Undo unless the widget saves them to the draft again.

In a field of your own, call `save(value)` on input and pass the field to
`watch(callback, { input: field })`, so that Resume writing (`g i`) finds it. Set it
from `draft(id, verb).read()?.text` as it mounts, since `watch` calls back only with
later changes: otherwise it is empty after a reload, and the next key replaces the words
it had kept. A Discard button calls `discard()`, which Undo reverses. `clear()` can't be
undone.

**Rows of data.** Spread `datumMarks(key, origin, { label, identity })` into each row's
`.attrs()`, and give the row `.key(key)`, so that the user can comment on it. `origin`
comes from the input's reading, or is `null` for data the page didn't bind. The tag must
declare `inputs` even then, or its rows aren't data. Then:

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
  `user-select: all`, with `-webkit-user-select` for Safari, makes a selection take the
  whole part, but then the user can't copy less.
- Put the marks before your own `aria-description`, which their `label` would replace.

An input's reading is `{ value, origin }`, where `value` is `null` until there is data.
Declare its prop as `Schema.optional(InputReading())`, since it is `undefined` where the
page binds nothing. Leaf shows the user why data is missing. Values are frozen, so copy
before you sort. A widget that draws a value late, as after parsing it, draws it with
the `origin` it came with. A widget that shows one part of a large value names it in
`defineWidget`'s `select`, so that other parts changing doesn't redraw it.

**Places drawn on demand.** Where a row or page is drawn only once opened, a link to
`#<widget id>:<key>` or a thread can't reach it until the widget answers Leaf's request
to show it:

```js
reads: {
  reveal: {
    provider: WidgetReveal,
    optional: true,
    onChange: (trip) => (trip ? Msg.Asked(trip) : undefined),
    report: (model) => model.shown, // null until something was asked for
  },
},
// in update:
Asked: ($, { id, key }) => $.evolve({ open: key, shown: () => ({ id, at: key }) }),
```

Report `at: null` for a key that doesn't exist. A place that isn't a row of data carries
its key as `data-lf-address`. Until a row is drawn, its threads stand on the widget, or
on the drawn place that `standIn` in `defineWidget`'s options names for it.

### Coordination and server commands

Widgets on one page pass values by `outputs` and `inputs`, bound by `id`. An output
whose name isn't declared is published to nobody, without a finding. A button works
another widget with `commandfor` and `command="--name"`, and nothing checks that the
widget handles that name. A widget and those inside it share state by Effect UI's
`shares` and `reads`: the inner one imports the key from the outer one's
`/widgets/<tag>.js`. Each widget records only its own verbs.

## Reading the page and content helpers

Call a function here that takes `get` in a `UiAtom` that the component names under
`reads`, as `lf-tally.ts` does, so that the widget redraws as what it read changes.
Outside a component, pass `readAtom` from `widget-api.js` instead, which reads once.

- **Structure and words**: `readPageSource` and `sourceById` from `widget-api.js`;
  `sourceText(node)` and `sourceInline(node)` from `effect-widget.js`, which take no
  `get`.
- **Work on the page**: `readWork(get)` gives `{ phase, work }`. Until `phase` is
  `"ready"` its lists are empty, so a count would say 0. In `work`, `on_user` holds what
  waits on the user: a row for each answer, which lists the questions it settles.
  `answered` holds the questions that ended, the dropped ones too. `on_agent` holds open
  tasks and `finished` those that ended, each as `{ record, question, status, detail }`:
  the task, the question it answers or `null`, where it stands in Leaf's words
  (`status.text`), and its current step or result. `plan`, or `null`, nests `steps` that
  put questions and tasks in order under goals: `step.item?.id` is the `id` of one, and
  not every one is in the plan. `Navigate.make({ to: { work: id } })` goes to one,
  though a task about the whole page has no place to go to.
- **Threads**: `readThreads(get)` from `threads.js`.
- **One part of the page**: pass its id second to `readWork` or `readThreads`.
  `readWork` then returns other fields, which `browser/runtime/records/work/place.ts`
  lists.
- **Other live pages**: `readLivePages(get)` is `null` until read, and only a
  component's `get` asks for it. `ServedLivePage` in `browser/types/contract.d.ts` lists
  what each page holds. To link to an item, set the URL's fragment to its `target`, or
  to `thread=<id>`. Leave the URL's query as it is, since it holds the key that opens
  the page.

`sourceInline` and `detail` give words that can hold markup, such as `<code>`. Draw them
with `drawInline` from `/runtime/lib/inline.js`.

Words drawn inside a control are left out of comments and search unless the element has
`data-lf-said`.

## Keyboard commands, focus, and input

### Commands and keyboard routes

Declare keys with `withKeys(h, { title, rows }, (keys) => view)`, so that Leaf lists
them and resolves clashes. Each row has `id`, `title`, `keys` and the `message` the
matching button sends, and `when: false` while that button is disabled. Put
`keys.scope(element)` on the part where they work, or `at: "host"` for the whole widget,
and `keys.control(button, id)` on the button. `keys.badge(element, id)` shows the key on
it. For a field that a library makes in a Mount, set `keys.field`'s attributes on it. In
an editor of existing content, `Mod+s` saves.

In a widget that asks, mark each answer's row `decision: true`, with `recommended`,
`chosen` and `commits` from the Model. Leaf then offers the answers on On Me and in the
question's thread, where the row's `contextKeys` work too.

Leaf gives a click to the innermost handler, and a control with a tooltip has one of its
own. So put a press on the control itself, not on a box around it. For a part of a
drawing, such as a chart's point, draw `placedTip` from `/runtime/lib/tooltip.js` while
the pointer is on it.

### Focus, step landings, and popovers

Focus stays on a node that a redraw keeps, so key every row. A row that moves from one
parent to another, such as a card between columns, keeps it only as a bound child
(`Component.childMany`, as `lf-board.ts` does). Move it with `HtmlCommand.focus` or
`focusDestination(element, cause)`. When a press removes the control that had focus, or
a script closes a popover, send focus somewhere the user expects, such as the opener
with `"return"`. Popovers are native `<dialog>` or `[popover]` with the `lf-popover`
class. A widget that steps through stops, such as a diff's changes, keeps `WalkStop` on
the current one, with `step` raised at each landing.

## Scrolling, sizing, and motion

- **A log or feed** declares `"bound": "end"` and takes its height from `--lf-bound`. To
  keep a heading outside the part that scrolls, put `data-lf-bound-box` on that part.
- **Width**: set `container-type: inline-size` on the widget, so that its `@container`
  rules ask about its own box, which may be a narrow column of a wide window.
- **Height**: fill it only inside `@container style(--lf-full-height: 1)`. The property
  isn't inherited, so set `--lf-full-height: inherit` on the widget and on each wrapper
  down to the part that fills, and `--lf-holds-height: 1` on a column that scrolls.
- **Room before the module loads**: size `lf-tag[inert][aria-busy]`, which matches only
  the placeholder, inside `@media screen`.
- **Dragging or scrubbing**: call `hold` from `/runtime/lib/widget-events.js` on the
  element as it starts, and what that returns as it ends, so that no revision replaces
  what the user is holding.

### Reading regions, sticky headers, motion, and notices

- **A box that scrolls** is `h.div.pipe(asReadingRegion({ name }))`, so that Leaf keeps
  the user's place in it across revisions. `name` is unique within the nearest `id`. A
  box that only scrolls sideways takes `name: ""`, which fades its cut edges. For an
  authored child, pass `{ attrs: { "data-lf-scroll": name } }` to `drawSource`. Where
  the box has a mount already, use `ReadingRegions`. Leave `overscroll-behavior` alone,
  so that the page scrolls on from the box's edge.
- **A sticky header** stands at `top: var(--lf-top)`, below what already sticks there.
  Raise `--lf-top` by its height for the content under it, or links and focus land
  beneath it:

  ```css
  lf-x {
    display: block;
    --top-outer: var(--lf-top);
  }
  lf-x > .head {
    position: sticky;
    top: var(--lf-top);
    --lf-head-inset: 0px;
    z-index: 1;
    block-size: 2.5rem;
    background: var(--lf-ground);
  }
  lf-x > .body {
    --lf-top: calc(var(--top-outer) + 2.5rem);
    isolation: isolate;
  }
  ```

  The header's `z-index` keeps it above the body, whose `isolation` holds the author's
  own `z-index` below it. `--lf-head-inset` stops the page from creeping at each Tab
  within the header. To clip a box that holds a sticky header, use `overflow: clip`,
  since `hidden` stops the header from sticking.

- **Folded content** that find-in-page should reach is `hidden="until-found"`, opened on
  `beforematch`.
- **Motion** is a CSS transition or `motion()` from `widget-api.js`, which stops for a
  user who asked for less.
- **A change the user didn't make** is said with `Announce`, to a screen reader, and in
  the panel too with `shown: true`.

## Threads, visual parts, and margin contributions

From `/runtime/threads.js`: `ThreadCards(h, { key, props: { datum } })` draws a row's
threads beside it rather than in the margin, once per row, where `datum` is the key you
gave `datumMarks`. `ThreadMark` draws the button that starts and opens a thread.
`ComposeThread.make({ datum })` opens the comment box. From `effect-widget.js`,
`.onMount(Contribute({ margin }))` puts an entry in the margin. `ThreadCards` folds
resolved threads under one line, which you style by `.lf-resolved-threads` and
`.lf-resolved-summary`.

To draw whole conversations in a layout of your own, mount
`PrimaryReader({ ready, release })` on an element of the widget's view, and draw a
`ThreadPart` for each part shown now: `"thread"`, `"message"` for one turn by its key,
or `"reply"`. Leaf draws each part there, in the page's tree with the rest of the view,
where the page's CSS styles it. It emits `Threads` with the threads to lay out, and
`Open` with one to show. Once you have drawn what one asks for, pass its `token` in
`ready`. Until then the page, or the link that led there, waits. Raise `release` to
show news it held back. The widget needs an `id`.

### Parts of a picture

In SVG, an `id` on each shape is enough. Round a canvas or a photo, put an `lf-` element
under a name no package has, and have the page's script name the part that the pointer
or the arrow keys are on. For a cell of a 120 × 80 board, declare the element in
`page/registry.json`:

```json
{ "lf-cells": { "description": "A board.", "visual": { "prefixes": ["cell:"] } } }
```

Then, in the page:

```html
<style>
  #board:focus #here {
    outline: 2px solid var(--lf-ok);
  }
</style>
<lf-cells id="board" tabindex="0" style="display: inline-grid; position: relative">
  <canvas width="960" height="640"></canvas>
  <div id="marks"></div>
</lf-cells>
<script>
  let here = { id: "cell:0-0" }; // the cell the arrow keys are on
  let pointer;
  for (const type of ["pointermove", "pointerdown"])
    addEventListener(type, (event) => (pointer = event), true);

  function cell(id, boxId = id) {
    const [, x, y] = id.match(/^cell:(\d+)-(\d+)$/) ?? [];
    if (!(x < 120 && y < 80)) return null;
    const box = document.getElementById(boxId) ?? document.createElement("i");
    if (!box.id) {
      box.id = boxId;
      box.style = `position: absolute; pointer-events: none;
        width: calc(100% / 120); height: calc(100% / 80)`;
      document.getElementById("marks").append(box);
    }
    box.style.left = `calc(${x} * 100% / 120)`;
    box.style.top = `calc(${y} * 100% / 80)`;
    return { id, element: box, label: `Cell ${x}, ${y}` };
  }

  document.addEventListener("lf-page-interface", () => {
    const board = document.getElementById("board");
    const pointed = () => {
      const box = board.getBoundingClientRect();
      const x = Math.floor(((pointer.clientX - box.x) / box.width) * 120);
      const y = Math.floor(((pointer.clientY - box.y) / box.height) * 80);
      return `cell:${x}-${y}`;
    };
    const moveTo = (id) => {
      here = cell(id, "here") ?? here;
      document.getElementById("marks").replaceChildren(here.element);
      board.dispatchEvent(new Event("lf-layout", { bubbles: true }));
    };
    board.onpointerdown = () => moveTo(pointed());
    board.onkeydown = (event) => {
      const [x, y] = here.id.match(/\d+/g).map(Number);
      const right = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
      const down = { ArrowUp: -1, ArrowDown: 1 }[event.key] ?? 0;
      if ((!right && !down) || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      moveTo(`cell:${x + right}-${y + down}`);
      here.element.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    const at = (node) => (node === board ? here : pointer && cell(pointed(), "aim"));
    board.lfParts = { at, find: cell, focus: moveTo };
    moveTo(here.id);
  });
</script>
```

Leaf calls `at` as the user aims a comment, with the board itself when it has focus. It
calls `find` for each comment it shows and each part the keys rest on, and `focus` to put
the keys on a comment's part. `at` and `find` may return null:

- **`id`** is all you are told, so have it say which part, without spaces: `cell:12-40`,
  or a place such as `at:-0.7436,0.1318` where the user can zoom. Leaf ignores one whose
  prefix `visual` doesn't list.
- **`element`** is the empty box the brackets close on. Leaf asks again after a box
  changes, so change one only when it moves. Boxes pile up unless you clear them before
  sending `lf-layout`, as `moveTo` does. Do both after a zoom too. Leaf scrolls to a
  comment's box, so pan by real scrolling, or pan to the part in `reveal(id)`.
- **`label`** names the part to the user.

A widget's view states `lfParts` with `declare(node, { lfParts })` from `effect-widget.js`.

## Themes, styling, and Leaf's chrome

### Cascade layers, sheets, and tokens

A theme sets role tokens on `:root`, and Leaf derives others from them, such as
`--lf-card` and `--lf-muted`. The roles are `color-scheme`, `--lf-paper` and `--lf-ink`,
with `--lf-accent` for links and what is current, and `--lf-ok` for what is the user's:
what they picked, what waits on them, and the focus ring. Write each colour as
`light-dark(…)` where the theme has a dark version. `body` needs
`background: var(--lf-ground)`, `color: var(--lf-ink)` and a font. `--lf-sans`,
`--lf-serif`, `--lf-mono` and `--lf-r` set faces and corners. Where a page lists no
other theme, yours must also style code, tables and quotations. Where it lists `reading`
or `ui` first, yours states only what differs. `packages/reading/theme.css` is one to
copy from.

Four things keep Leaf's own colours until a theme sets them, so look at each in both of
the schemes that `leaf page check --render` draws:

- **Words the user commented on** are violet. Their colours are the mark tokens in
  `browser/styles/tokens.css`, which aren't public yet, so a Leaf update may rename
  them.
- **A picked option** takes `--lf-ok` for its mark and `--lf-ok-wash` for its ground.
  Raise the wash where the pick is hard to see.
- **Charts** take `--lf-series-1` to `--lf-series-5`. Each needs to stand out from the
  paper.
- **Code** takes `--lf-pre-bg` and the public tokens that name `code` or `syn`.
  `--lf-code-scheme: dark` keeps it dark on a light page.

Otherwise use only tokens that `$public-styling` lists. Others change without notice,
and no check names them.

A package's rule reaches everything on the page that its selector matches. So put a
theme's rules for bare elements, such as `h2`, `button` or `table`, in the scope that
`reading` uses, `@scope (:root, [data-lf-authored]:not(.lf-markdown-body)) to
(.lf-chrome, [data-lf-gen], .lf-markdown-body)`, which keeps them off Leaf's own
controls and messages, and on what the author wrote inside a widget. In a widget's rule,
name the widget's tag and its own parts, or it restyles what the author wrote there.

- A box with a ground of its own sets `--lf-ground` to that colour, so that Leaf's
  controls in it match.
- `--lf-block-frame: 1` on a box with a border or a ground drops the outer margins of
  the first and last blocks in it. The author's first block keeps its top margin where a
  part of yours stands above it, so drop that one yourself.
- Leaf draws focus rings. To put one round a frame instead of the field in it, set
  `data-lf-focus-face=""` on the frame, or `"over"` where its content would cover the
  ring, and `data-lf-focus-face="control"` on the field.
- Turn hover and pressed looks off under `[data-lf-exhibit]`.

### Leaf's chrome

Leaf's own surfaces take the role tokens, the colour scheme and the text direction from
`:root` or `body`. To make one differ, set tokens on its `part`, from any sheet:

| Part          | Surface                                             |
| ------------- | --------------------------------------------------- |
| `panel`       | the floating panel at the window's foot             |
| `card`        | a thread card                                       |
| `comment-box` | the comment box, and the choices a selection offers |

Leaf derives the other colours, corners and fonts again on each part. So a derived
token, such as `--lf-card` or `--lf-ok-tint`, changes the parts only where you set it on
them as well as on `:root`.

Any other rule for them goes in `chrome.css`, which Leaf nests in `.lf-chrome`. Reach
the page around it as `html.dark & [part~="panel"]`. Pills, dots and round marks don't
follow `--lf-r`, so a theme with square corners everywhere sets `border-radius: 0` there
and in `overrides.css`.

The cards that `ThreadCards` draws stand in the page, so neither `part` nor `chrome.css`
reaches them.

Which of a page's own rules reach these surfaces and the controls that widgets build is
in [page-authoring.md](page-authoring.md), "Style the page", and for a rule in a cascade
layer in [page-margins-and-layers.md](page-margins-and-layers.md), "Page CSS and Leaf's
controls".

## Pages without Leaf

Widgets need Leaf's runtime. `leaf page export` writes a page to one file that keeps
what each widget drew ([serving-pages.md](serving-pages.md), "Exported files").
