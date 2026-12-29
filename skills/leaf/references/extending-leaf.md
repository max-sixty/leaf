# Extending Leaf

Start from `leaf package init PACKAGE --widget TAG`, which makes a widget that works, and
change it. A widget that only one page uses needs no package: its declaration goes in
the page's `page/registry.json`, its module in `page/widgets/<tag>.js` and its CSS in
the page's own stylesheet. This guide holds what neither the starting widget nor a check
tells you. The rest is in the code under `leaf --root`:

- **What a declaration may hold**: `$keys`, `$attributes` and `$verbs` in
  `browser/registry.json`.
- **Widgets** (`/runtime/effect-widget.js`): `browser/runtime/effect-widget.ts`, and
  `WidgetMeta` in `browser/runtime/state/widget-output.ts` for `defineWidget`'s options.
- **Commands**, such as `RecordAction`, `Navigate` and `Announce`, from
  `effect-widget.js` too: `browser/runtime/host/leaf-services.ts`.
- **Typed words, focus, and readings of the page and its work**
  (`/runtime/widget-api.js`): `browser/runtime/widget-api.ts`.
- **Threads** (`/runtime/threads.js`): `browser/runtime/threads.ts`.
- **Shared web code** (`/runtime/lib/*.js`): the header of each module in
  `browser/runtime/lib/`, such as `controls.ts` and `digest.ts`.
- **Tokens**: `$public-styling` in `browser/runtime/kernel-registry.json`, with values
  in `browser/styles/tokens.css`.
- **Widgets to copy from**, in `packages/`: `lf-options.ts` for a choice and typed
  words, `lf-metric.ts` for live data, `lf-diff.ts` for many rows that take comments.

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
| `vendor/`, `scripts/`        | libraries; `leaf package run` runs `.ts`, or `.py` with `uv`  |

`leaf package list` shows the first paragraph of `instructions/author.md`, so say there
when to use the package. Whatever their selectors, `theme.css` ranks below every
package's `defaults.css`, then come the Layouts, `overrides.css` and the page's own CSS.

A page keeps its own copy of a package given by path, so after you edit the package run
`leaf page init` again with the same `--package` options. A later package's declaration
of a tag replaces an earlier one whole. A `$` map, such as `$data`, merges by its
members, and a member set to `null` is deleted.

### Declaring a widget

A declaration needs a `description`. Give it an `example` as well, for the check below
to draw. A widget that only frames what the author wrote needs only its declaration
and CSS.

### Checking before handoff

`leaf package check PACKAGE --render` draws each example and presses its controls, but
it refuses what the presses record. So try whatever appears only after an answer with
`leaf page try`, on a page that uses the widget. Fix its `css-` and `js-` advice too.

## Widget components and lifecycle

A widget is an Effect UI component that its module exports as `default` through
`defineWidget`. Keep `init({ props })`, `update` and `view(h, model)` pure. Read an
attribute as `h.props.attrs.NAME`.

### Connection and Effect lifetimes

Checks can miss these mistakes:

- **Draw the tag with `drawRoot`.** Without it the page holds no `<lf-…>` element, so
  its `id` and its CSS are gone.
- **Draw the author's children.** What the author wrote inside the tag is in
  `h.props.children`, and what the view doesn't draw with `drawSource` vanishes. A
  theme's text rules stop at a box marked `data-lf-gen`, so inside one draw them in a
  `data-lf-authored` element, and style your own headings and tables there.
- **Guard on `h.props.exhibit`**, which is true where a page quotes the widget as an
  example. Its buttons would look live there and record nothing.
- **Give lengths as strings with units** in `.style({ marginTop: "1rem" })`. A bare
  number is dropped.
- **Draw SVG text with `h.svgText`.** `h.text` makes a text node, which SVG doesn't
  show.
- **Give `children` a flat list**, as `rows.flatMap((row) => [term(row), words(row)])`.
  An array inside another, such as `drawSource` gives for `h.props.children`, fails the
  widget.
- **Read `$.props` before the first step in `update`.** `$.evolve(…)` and `$.run(…)`
  return the next step, which has no `props`.
- **Read what a handler gets, not a browser event**: `.on("input", ({ value }) => …)`.
  One that throws fails the widget, and loses typed words that no draft holds.
- **Name an input's `property` apart from Leaf's own props**, such as `id`, `children`,
  `kept` or `activeView`, which it would replace.

Put listeners, observers, timers and libraries in a `Mount`, which cleans up after them.
Its Effect returns a message or `Component.noop`: one that returns nothing fails the
widget. Draw a custom element with `Html.customElement({ tag })`. Draw
`Busy` while something is still loading, which the page then waits for, and `ShowFailure`
while the widget can't draw what it was given: Leaf then shows the reason and tells the
agent. For a failure that leaves the drawing whole, tell the agent with `reportFailure`
from `/runtime/lib/failure.js`, giving it a drawn element and the error.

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

| State                                    | Keep it in                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| An answer, a move, an edit               | a verb: `RecordAction` writes it, `TakeBack` undoes it, `h.props.state` holds it    |
| Words being typed                        | the verb's draft: `WidgetField`, or `draft(id, verb, unit)`                         |
| Fields the page's author writes in it    | a map by `name` in a verb's `detail` (`propertyNames`), so Leaf knows what was sent |
| An open row, a filter                    | `Kept`, for as long as the browser tab is open                                      |
| Which of the author's views is showing   | `views` with `viewsOf` for links, and `data-lf-page-views` for Back                 |
| Data that changes while the page is open | an `inputs` entry, bound to a `data/` source                                        |
| How long ago something happened          | Leaf's `lf-age`: `Html.customElement({ tag: "lf-age" })`, given a `datetime`        |

With no signal, an action waits in the open page until the signal is back. If the tab
closes first, the page's next opening sends it where its verb is quiet, and otherwise
tells the user it wasn't sent. What a failed `SaveFile` would have written isn't kept.

`Kept` needs four parts, and where one is missing the state is lost on reload, with no
finding: an `id` on the element, the name in `defineWidget`'s `kept` option,
`$.run(Kept.set({ id, name, scope: $.props.scope }, value))` in `update` at each change,
and `init({ props })` reading `props.kept?.[name]`. An open `<details>` needs only a
`data-lf-open-key` that names it and an `id` on the widget, and is not kept where it has
a `name`.

For other words that time changes, read `Clock` under `reads`.

### Verbs, `state`, questions, and bound data

**What a verb records.** `record: { attr: "choice" }` keeps one value in an attribute,
and `record: { kind: "attribute", attr }` a list of the members that carry it. Words and
a member's place have kinds of their own (`$verbs`). A `detail` schema holds the rest.
`h.props.state.<verb>` gives `available`, and `value` (with a `detail` schema, only the
verb's name), `detail` and `undoable`, which a verb with a `unit` gives for each unit in
`units[id]`.

**Who hears of a press.** `"question": "<verb>"` on the tag: the widget asks, and a press
of that verb answers it. `"task": true` on a verb: a press gives you work. Both open a
task on you. Leaf saves any other press and gives you the last with your next delivery.
An answer must carry all it rests on, such as a slider's value: you never hear of earlier
presses. To clear one, record `{ value: null }`, also before a pick after Done. Where the
verb has an `attribute` record, another page, such as Fleet, can offer each member by its
name, and a press there records it without running your code. An element whose answer can
be several takes `multiple`, which stops that.

**What a press says.** Give `RecordAction` a `says`, such as `"asked the school about
lunch"`, by which Undo names it. For an answer, give its words, as the picked
names, which Questions shows after "Answered:".

**Typed words.** Draw the field with `WidgetField`. It is Leaf's comment box on the
verb's draft, so half-typed words survive a reload and its keys, errors, Send, border
and ring are Leaf's. `framed: false` leaves the last two to a box round it. The widget
needs an `id`:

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

Where a press opens the field, start it open on kept words:
`open: Boolean(draft(id, "answer").read()?.text)` in `init`.

Where the verb has a `unit`, such as a letter for each row, each unit has a draft of its
own: pass `unit`, the value the action's `detail` names, in `WidgetField`'s props and as
the third argument of each `draft`, or every row shows the same words. Omit it only
where a field's words start a new unit.

With `attempt`, Leaf empties the field as it sends, and puts the words back if the
answer is refused. After an undo, a verb with `record: { kind: "body" }` keeps the words
for Resume writing (`g i`). Any other verb puts them back in the field, but in a tab that
didn't send them only if it declares `words: true` for words beside what it records.

In a field of your own, call `save(value)` on input and pass the field to
`watch(callback, { input: field })`, so Resume writing finds it. Set it from
`draft(id, verb).read()?.text` as it mounts, or the next key there replaces the words
kept: `watch` calls back only with later changes. A Discard button calls `discard()`,
which Undo reverses, unlike `clear()`.

**Rows of data.** Spread `datumMarks(key, origin, { label, identity })` into each row's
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
part of a large value names it in `defineWidget`'s `select`, so that other parts
changing doesn't redraw it.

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

The first draw already holds the user's recorded answers, and `onChange` tells only of
later changes. A widget that compares a change with what stood before takes its first
reading through a message from a `Mount` on its root, since `init`'s Commands can run
before the widget's `reads` are bound.

- **Structure and words**: `readPageSource` and `sourceById` from `widget-api.js`;
  `sourceText(node)` and `sourceInline(node)` from `effect-widget.js`, which take no
  `get`.
- **Work on the page**: `readWork(get)` gives `{ phase, work }`. Until `phase` is
  `"ready"` its lists are empty, so a count would say 0. In `work`, `questions` holds what
  waits on the user, a row for each answer, and `answered` the questions that ended, the
  dropped ones too. `tasks` holds open tasks and `finished` those that ended. `plan`
  holds the agent's goals, the tasks that other questions and tasks were opened under.
  `listsAtom` in `browser/runtime/records/work/place.ts` shows what each row holds, and
  `PlanStep` in `browser/runtime/state/work-list-api.ts` a goal.
  `Navigate.make({ to: { work: id } })` goes to one.
- **Threads**: `readThreads(get)` from `threads.js`.
- **One part of the page**: pass its id second to `readWork` or `readThreads`.
  `readWork` then returns other fields, which `place.ts` lists too.
- **Other live pages**: `readLivePages(get)` is `null` until read, and only a
  component's `get` asks for it. `ServedLivePage` in `browser/types/contract.ts` lists
  what each page holds. To link to an item, set the URL's fragment to its `target`, or
  to `thread=<id>`. Keep its query, which holds the key that opens the
  page. A question whose `offer` isn't `null` can be answered from here:
  `AnswerQuestion.make({ page, question, choice, reading })` from `effect-widget.js`
  takes the page's `page_key`, the question's `id`, the `id` of one of the offer's
  `choices` (or `null` to take the answer back) and the offer's `reading`. That page
  records it as a press there. If it refuses, the Command fails with words to show.

`sourceInline` and a task row's `detail` give words that can hold markup, such as `<code>`.
Draw them with `drawInline` from `/runtime/lib/inline.js`.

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
(`Component.childMany`, as `lf-board.ts` does). Move it with `HtmlCommand.focus` or
`focusDestination(element, cause)`. When a press removes the control that had focus, or
a script closes a popover, send focus somewhere the user expects, such as the opener
with `"return"`. Popovers are native `<dialog>` or `[popover]` with the `lf-popover`
class. A widget that steps through stops, such as a diff's hunks, keeps `WalkStop` on
the current one, with `step` raised at each landing.

## Scrolling, sizing, and motion

- **A log or feed** declares `"bound": "end"`. Leaf caps its height at `--lf-bound`, or
  `28rem` where that is unset, so give it none in your CSS. To keep a heading outside the
  part that scrolls, put `data-lf-bound-box` on that part.
- **Width**: set `container-type: inline-size` on the widget, so that its `@container`
  rules measure its own box rather than the window.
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

  The body's `isolation` holds the author's own `z-index` below the header.
  `--lf-head-inset` stops the page from creeping at each Tab within the header. To clip
  a box that holds a sticky header, use `overflow: clip`, since `hidden` stops the
  header from sticking.

  Where a box sticks at the foot, set two properties on the content above it:
  `--lf-bottom`, at the box's height, keeps comment marks from drawing over the box, and
  `scroll-margin-block-end: var(--lf-bottom)` keeps focus from landing under it.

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
`ComposeThread.make({ datum })` opens the comment box on that row, or on the part with that
id of a drawing that declares its parts in `visual` (`picture-parts.md`). From
`effect-widget.js`, `.onMount(Contribute({ margin }))` puts an entry in the margin.
`ThreadCards` folds resolved threads under one line, which you style by
`.lf-resolved-threads` and `.lf-resolved-summary`.

To draw whole conversations in a layout of your own, mount
`PrimaryReader({ ready, release })` on an element of the widget's view, and draw a
`ThreadPart` for each part shown now: `"thread"`, `"message"` for one turn by its key,
or `"reply"`. Leaf draws each part there, where the page's CSS styles it. It emits
`Threads` with the threads to lay out, and `Open` with one to show. Once you have drawn
what one asks for, pass its `token` in `ready`. Until then the page, or the link that led
there, waits. Raise `release` to show news it held back. For a chat, pass `keeps: true`:
a send then leaves the user in the box. The widget needs an `id`.
`examples/developer/lunch-chat.page` under `leaf --root` is one to copy.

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

- **Words the user commented on** are violet, from the mark tokens in
  `browser/styles/tokens.css`, which a Leaf update may rename.
- **A picked option** takes `--lf-ok` for its mark and `--lf-ok-wash` for its ground.
  Raise the wash where the pick is hard to see.
- **Charts** take `--lf-series-1` to `--lf-series-5`. Each needs to stand out from the
  paper.
- **Code** takes `--lf-pre-bg` and the public tokens that name `code` or `syn`.
  `--lf-code-scheme: dark` keeps it dark on a light page.

Otherwise use only tokens that `$public-styling` lists, since no check names the others.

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
- Give a box its `anchor-name` in a rule that always matches. To place a comment by a
  box, Leaf sets the box's names in its `style`, so one that comes later, as under
  `:hover`, is lost. Let `anchor-scope` come and go instead.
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

Leaf derives other tokens, such as `--lf-card` or `--lf-ok-tint`, again on each part, so
set one there as well as on `:root`.

Any other rule for them goes in `chrome.css`, which Leaf nests in `.lf-chrome`. Reach
the page around it as `html.dark & [part~="panel"]`. Pills, dots and round marks don't
follow `--lf-r`, so a theme with square corners everywhere sets `border-radius: 0` there
and in `overrides.css`.

The cards that `ThreadCards` draws stand in the page, so neither `part` nor `chrome.css`
reaches them.

## Framing other Leaf pages (`?focus=` and `leaf-embed`)

A workspace package that embeds other served Leaf pages on the same host shows one
question or thread of a page with `?focus=<target>` in its URL
(`browser/runtime/features/focus-mode.ts`). It takes its frames from
`createEmbedStagePool` in `/runtime/lib/embed-stage.js`, whose header says how the two
pages talk, as `lf-inbox.ts` does.

## Pages without Leaf

Widgets need Leaf's runtime. `leaf page export` writes a page to one file that keeps
what each widget drew ([serving-pages.md](serving-pages.md), "Exported files").
