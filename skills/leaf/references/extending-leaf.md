# Extending Leaf

Read this reference when writing a custom widget, a theme, a reusable package, or a
page script beyond [page-behavior.md](page-behavior.md).

Exact signatures, tokens, schemas, and worked widgets live under `leaf --root`:

- **Widget SDK (`defineWidget`, Commands, Mounts, Atoms)**: `browser/runtime/effect-widget.ts` (`/runtime/effect-widget.js`)
- **Threads (`ThreadCards`, `ComposeThread`, `readThreads`)**: `browser/runtime/threads.ts` (`/runtime/threads.js`)
- **Runtime helpers**: `browser/runtime/widget-api.ts` (`/runtime/widget-api.js`)
- **Shared web code**: `browser/runtime/lib/` (`controls.js`, `effect-helpers.js`, `icon-paths.js`, `shadow-tree.js`, `frame-pass.js`, `keeps.js`, `roving.js`, `rank.js`, `data-body.js`, `markdown.js`, `failure.js`, `widget-events.js`)
- **Contracts & tokens**: `browser/runtime/kernel-registry.json` (`$public-modules`, `$public-styling`, `$marks`, `$events`), `browser/registry.json` (`$keys`, `$verbs`, `$awaits`), `browser/styles/tokens.css`
- **Worked examples**: `leaf package init PACKAGE --widget TAG` and `packages/` (`lf-options.ts`, `lf-tally.ts`, `lf-board.ts`, `lf-diff.ts`, `timeline.ts`)

## Interface goals

Apply [SOUL.md](../SOUL.md) to widgets, package CSS, and page CSS adding controls or
motion:

- **Hold still under aim**, **preserve typed words** until sent or discarded, and
  **show gesture results before paint**.
- **Controls are few and quiet**: show only evidence and actions needed; omit
  unrequested toolbar toggles until asked. Reuse Leaf tokens, shared controls, Leaf's
  thread icon (`icon-paths.js`), canonical threads (`ThreadCards`/`ComposeThread`), and
  key badges.
- **Pointing reads; pressing acts**: a resting pointer and Tab show the same tooltip
  without moving anything. A finger shows none, so put what a task needs on the page.
  Give no element a tooltip and a `title` (an SVG `<title>` included) both.
- **Visual treatment carries meaning**, **motion is brief and orienting**, and **scroll
  regions behave like the document** (pass scroll on at edges and stay keyboard-reachable).

## Packages and declarations

### Layout and commands

Packages are plain browser ES module directories with no build step. Put reusable
widgets, themes, or data contracts in a package; keep one-off page helpers in `page/`:

```bash
leaf package init packages/signoff --widget lf-signoff
leaf package check packages/signoff --render
leaf page init --package reading --package packages/signoff PAGE
leaf package install packages/signoff
leaf package list
```

Every file is optional: `registry.json`, `theme.css`, `defaults.css`,
`widget-shadow.css`, `overrides.css`, `chrome.css`, `instructions/<audience>.md` (no top
heading; `author.md`'s first paragraph is `leaf package list`'s summary), `widgets/`,
`vendor/`, and `scripts/`. `--package` takes a bare name or a relative/`~` path (copied
into `<page>/packages/`). Registries merge in order (kernel, `default`, selected; later
entries replace whole; `$` maps merge one level; `null` deletes).

### Declaring a widget

Non-`$` keys in `registry.json` declare `lf-*` tags with `description`, a valid
`example`, and optional `attributes` (boolean attributes use HTML presence; others are
strings), `owners`, `content` (`"markup"`, `"members"`, `"data"`, `"markdown"`,
`"empty"`), `verbs`, `awaits`, `inputs`, `outputs`, `views`, `bound`, `visual`,
`refers`, or `instructions`. Leaf supplies `"type": "object"`,
`"additionalProperties": false`, standard global attributes, and `id` as a string, and
auto-requires `id` on any tag declaring `verbs`, `awaits`, `views`, `reading-role`, or
`visual`.

- **CSS-only widgets** need only `registry.json` and CSS — omit `widgets/<tag>.js` and
  omit `verbatim` (comments already quote across un-upgraded markup).
- **Upgraded widgets** add `widgets/<tag>.js` (auto-loaded). Set `"verbatim": true` only
  on an upgraded wrapper that keeps authored prose in place and puts added UI in
  generated controls without `data-lf-said`.

### Checking before handoff

Run `leaf package check PACKAGE --render` before using a package on a page, and
`leaf page check PAGE --render` on a page selecting it. Both `package check` and
`page check` (on copied local packages and `page/widgets/*.js`) validate declarations
and run Leaf's CSS and JS linter (container queries, layout isolation, z-index bounds,
`:has()` cost, focus/scroll/frame APIs, browser storage, relative time, and widget
conventions); `package check` also flags unset tokens, and `--render` renders the widget
in a real browser and saves a screen of each widget its worked examples draw, in a
reading column and a workspace pane (`browser.screens`). `package check --render` also
presses each control its worked examples draw, typing words into fields, and fails on a
press that throws; Leaf refuses each event a press sends, so a control that appears only
once Leaf records a press is yours to try. Errors block shipping; findings whose code
starts `css-` or `js-` name a concrete fix to apply before shipping; other render advice
is weighed against the widget.

## Widget components and lifecycle

Write widgets as Effect UI components exported as `default` from
`defineWidget(tag, component, options)` in `/runtime/effect-widget.js`. A widget module
exports only `default` and any documented Effect UI share keys its children import from
`/widgets/<tag>.js`. Wrap third-party custom elements inside `view` via
`Html.customElement` so pages write only the declared `lf-*` tag.

Keep `init`, `update`, and `view` pure over `widgetProps` (`id`, `attrs`, `children`,
`state`, `kept`, `activeView`, `exhibit`, `surface`, `scope` in
`/runtime/effect-widget.js`), each declared input's reading on `h.props` (under the
input's `property`, which it needs to reach the component), Model, `h.queries`, and
Effect UI `reads`. Guard interactive handlers and controls on `h.props.exhibit`, which is `true` inside quoted
exhibits and `<lf-sample>`. `h.props.surface` is `"page"` or `"message"`. Use it only where a widget's behavior
depends on standing inside a thread message (for example, omitting a secondary
free-text field when the thread's own reply box sits underneath, or skipping
document-edge sticky headers inside a thread transcript).

```js
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  InputReading,
  Kept,
  WidgetOutput,
  widgetProps,
} from "/runtime/effect-widget.js";

const Msg = UiSchema.TaggedEnum({ Toggled: {} });
const Demo = Html.component({
  name: "lf-demo",
  props: Schema.Struct({ ...widgetProps, data: Schema.optional(InputReading()) }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Msg,
  reads: {
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (model) => ({ open: model.open }),
    },
  },
}).make({
  init: ({ props }) => ({ open: Boolean(props.kept?.open) }),
  update: {
    Toggled: ($) => {
      const open = !$.model.open;
      const key = { id: $.props.id ?? "", name: "open", scope: $.props.scope };
      return $.evolve({ open }).run(Kept.set(key, open));
    },
  },
  view: (h, model) =>
    h.button.on("click", Msg.Toggled()).children(model.open ? "Open" : "Closed"),
});

export default defineWidget("lf-demo", Demo, { kept: ["open"] });
```

`defineWidget`'s options say what the widget's authored Source or data settles, which
Leaf reads wherever it names the widget, drawn or not, and follows as a revision changes
the Source: `kept` (the Model fields the tab keeps), `answerWords` and `answered` (what
a gesture answers), `word` (the word for its kind, from its Source, as a suggestion is
a rewrite), `says` (the words that name it where its author gave it none, as a
suggestion says the change it suggests) and `datumLabel` (what it calls the item of
its data a key names, as a diff names a line it hasn't drawn).

### Connection and Effect lifetimes

Leaf renders the page as one Effect UI tree in `<body>`, with one `Seat` per declared
widget rendering `<tag>` and passing `widgetProps` plus each declared input's reading
whenever revisions, state, or producer outputs change. `Seat` sets `data-lf-rendered` or `data-lf-failed` (plus any scalar `value`-record
attributes) on `<tag>` and mounts the widget's view directly inside `<tag>` with no
intermediate wrapper. To set widget-owned `data-<tag>-*` attributes or `--<tag>-*` custom
properties on `<tag>` without wrapping authored children, place one `MarkHost(h, { props:
{ attrs, style } })` in `view` (authored inline styles take precedence, and marks outside
the widget's tag prefix are refused); keep other state on drawn elements. Scope native
listeners, observers, third-party libraries, and timers in a `Mount` (`Mount.make` /
`Mount.makeStream` with `Effect.acquireRelease`). Place and decorate authored `Source`
children directly inside `<tag>` with `contents` (`runtime/lib/effect-helpers.js`) and
`drawSource(h, node, overrides)` (using `drawAuthored(h, children)` only to re-enter
the reading face inside a generated box). Draw Markdown the widget holds, such as a body
record's words, as the page draws a `"markdown"` body:
`drawSource(h, markdownSource(markdownBodyFragment(words, pageLinks), key))`
(`runtime/lib/markdown.js`), where `key` prefixes its elements' keys. A Markdown file
with its author's HTML reads as a file's preview reads it with `markdownFileFragment`
(`/widgets/markdown-file.js`) in place of `markdownBodyFragment`. To keep the reader's
focus where it was as the words change, pass the reading the widget last drew in place
of `key`: each element the new reading keeps takes its key.
Use
`frame-pass.js` (`nextRender`, `sizeObserver`), `keeps.js`, `shadowStage` (only when a
third-party library needs a shadow root), and `lf-hold` during drags or scrubs.

While work a view started is still drawing, place `Busy(h, {})` in the view: Leaf marks
`<tag>` `aria-busy`, and the page and its bound data wait for it. Where the widget can't draw what it was given, place
`MarkHost(h, { props: { failure: { reason, source } } })` for as long as that is so, in
the widget's one `MarkHost` where it sets marks too: Leaf shows `reason`, the error or
words, in an error box beside what the view draws, with `source`, the text it failed on,
beneath it, marks the widget failed and tells the agent once. Work that can fail sends
`update` its error with the value it began on, and the view shows the failure only while
that is the value it has to draw, so a late failure leaves a newer drawing alone. Use
`failSoft` (`failure.js`) only in a custom element that draws its own insides, since it
replaces them. A failure that leaves the drawing right is a `new ErrorEvent("error")`
dispatched from a drawn element, and `lf-error` is for an action Leaf refused. Announce
to screen readers with `Announce`, and set screen-reader prefixes with `data-lf-quiet`.

## State, data, and coordination

### Where a widget keeps its state

Use Undo as the boundary: record anything Undo reverses or other tabs and agents see in
Leaf's event log, and keep view-only UI state tab-local.

| Kind of state                         | Canonical Leaf mechanism                                                                                                                                              |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User choices, ratings, moves, edits   | `verbs` in `registry.json` + `RecordAction` / `TakeBack`; draw from `h.props.state`                                                                                   |
| Questions waiting on the user         | `awaits` in `registry.json` (puts the question on On Me)                                                                                                              |
| Unsent text                           | `draft(id, verb)` holding a field's words; `RecordAction` with the draft's `attempt` sends them ("Verbs", below)                                                      |
| Tab-local UI view (fold, filter, tab) | `kept: ["name"]` in `defineWidget` options + `Kept.set({ id, name, scope }, value)`, `data-lf-open-key` on `<details>`, or `views` (`h.props.activeView` + `viewsOf`) |
| Bound structured data                 | `$data.contracts` + `inputs` in `registry.json` -> the input's reading on `h.props` (under the input's `property`)                                                    |
| Relative ages (`"12m ago"`)           | Draw `<lf-age datetime="…">` directly; derive other time checks from `Clock` (`UiAtom.Shared` via `reads`)                                                            |

### Verbs, `state`, obligations, and bound data

Declare scalar attribute state with `record: { attr }` (defaults to `kind: "value"`).
Declare child-member id sets on `"markup"` or `"members"` containers with
`record: { kind: "attribute", attr }`.

A widget that draws one place in an input's value, such as one reading on a dashboard,
names it in `defineWidget`'s `select`: for each input, a function from the element's
attributes to the field names that lead there, as `lf-metric` gives
`(attrs) => ["metrics", attrs.key]`. The input's reading then holds the value at that
place, and a poll that leaves it as it was redraws nothing; a page revision that changes
the place draws the element anew, as one that rebinds its source does. Each reading is
one object, `{ value, origin }`, typed `InputReading<T>()` in the props: `value` is the
input's value, `null` while its source holds none or has failed (Leaf tells the user
once why it failed), and `origin` is where the value came from. Every widget bound to a
value shares it, so Leaf freezes it: derive from it rather than change it.

For bound structured data, key projected rows with `.key(id)` and spread
`datumMarks(key, origin, { label, identity })` into the same `.attrs()`, before any
`aria-description` of the row's own, which takes precedence over the label. `origin` is
the reading's, or `null` for rows no bound value supplied; where a row shows less than
the whole value, it is `{ source, value }`, with the reading's `source` and the digest of
the part the row shows as `value` (`valueDigest`, `/runtime/lib/digest.js`), taken as the
value arrives, in `update` or a derivation the Model keeps, rather than in `view`.
`identity` is a subject that lasts across new values. The marks make the row data a thread, a link or
`ComposeThread({ datum })` finds. A comment on a row with an identity follows the
subject; a comment on any other row says it is about earlier data only once the row at
its key shows another value, so a poll that changes other rows, or a reload, leaves it
placed. A widget that holds a value or draws it later keeps the whole reading until it
draws, and one that writes its own nodes applies the marks as it commits them. A comment names the row
by the widget's `id`, so a widget that draws data with no `id` fails softly. A key drawn
twice fails the widget softly, naming the key, and names neither copy unless the rows'
identities tell them apart: a comment on it then detaches.

A widget that draws some of its places only in some states, such as a folded file,
a later page of a list or one item at a time, reads Leaf's trips to them, so a link to
`#<id>:<key>`, a thread on one of its data and another widget's `Navigate` reach them:

```js
reads: {
  reveal: {
    provider: WidgetReveal,
    optional: true,
    onChange: (trip) => (trip ? Msg.Asked(trip) : undefined),
    report: (model) => model.shown,
  },
},
// in update, once the place stands drawn:
Asked: ($, { id, key }) => $.evolve({ open: key, shown: () => ({ id, at: key }) }),
```

A trip is `{ id, key }`. `update` draws the place the key names and reports `{ id, at }`
once it stands drawn, where `at` is the key of the datum that shows the place, or the
`data-lf-address` of the element that does, or null where the widget has no such
place; Leaf waits for that answer, then lands there. The report may follow from what
the widget draws now, as whether a diff draws the line a trip names, or from its Model,
as `shown` above. A place that isn't a datum, such as a heading of a rendered file,
wears its key as `data-lf-address`.

A verb whose action records words the user types declares them, as `record:
{ kind: "body" }` or `creates.words`. The widget keeps those words in
`draft(id, verb)` while the user writes: a plain `<textarea>` saves each input with
`save(value)` and passes itself as `input` to `watch`, whose callback writes the
draft's words back into it. Record the verb with
`attempt: draft(id, verb).read()?.attempt`. Leaf sends that generation, empties the
box while it travels, gives the words back on a refusal and when the user takes the
action back, and Resume writing (`g i`) returns to the box, with no code of the
widget's own. A Discard control calls `draft(id, verb).discard()`, which ⌘Z takes back;
`clear()` drops the words for good, for words the widget's subject already says.

### Coordination and server commands

Share state within a subtree through Effect UI `shares` / `reads` / `$.send` / `collects`
(page-local widgets may import an ancestor widget's share key from `/widgets/<tag>.js`).
Publish derived state to sibling widgets referenced by `id` via `outputs` in
`registry.json` and `reads: { output: { provider: WidgetOutput, optional: true, report: (model) => ({ [name]: value }) } }`,
read through the consumer's declared input's reading on `h.props`. Trigger sibling
controls with `<button commandfor command="--name">`; each widget records only its own
verbs.

## Reading the page and content helpers

Read page structure and obligations from `Source` via `readPageSource`, `sourceById`,
`readObligations(get, regionId)`, `readThreads(get, regionId)`, and `sourceText` inside
atoms/queries, and use `says`, `named`, `data-body.js`, or `phrasing` inside `Mount`s
and `Command`s so generated `data-lf-gen` chrome is excluded. Mark generated words that
speak as page content with `data-lf-said`. When a widget renders a generated view holder
(`data-lf-gen` on a `[data-lf-views]` or `[data-lf-view-members]` element), page search
reads only its active view. Quotes that name no datum resolve only in its first view,
while explicit `datum` anchors still resolve in any view.

## Keyboard commands, focus, and input

### Commands and keyboard routes

Declare shortcuts with `withKeys(h, { title, rows }, (keys) => view)` rather than
global key listeners, and margin entries with `Contribute({ margin })`. Each row is what
the view knows now: its `id`, `title`, `keys`, and the `message` a press sends, the one
its control's click sends, with `when: false` from the same Model that disables the
control. A row with no `message` names keys the browser or the focused control answers
itself. The keys work where the view marks with `keys.scope(element)`; pass `at: "host"`
for keys that stand anywhere in the widget, as a toolbar's do. `keys.control(element,
...ids)` puts the keys that run those rows on a control as `aria-keyshortcuts`, and
`keys.badge(element, id)`, on a `<span>` or `<kbd>`, draws the key that runs a row now
in Leaf's key face, empty where none does or where the page shows no keys; the widget's
stylesheet seats it, as on its control's corner. When the widget's mount creates the
element its keys work in, such as an editor or a library's tree, it gives that element the attributes in `keys.field` each time they change, so the
keys stand on it, ahead of any keys typing there claims, and it says them. A view that draws two sets of keys gives each its
own title. An editor that saves changes to existing content binds `Mod+s` to its Save; a
box that writes a new comment or reply leaves `Mod+s` to the browser.

A widget that asks a question (`awaits`) marks its answers `decision: true`, with
`recommended`, `chosen` and `commits` from its Model: On Me offers them as answer
buttons, and the answer's `contextKeys`, such as an option's digit, answer it wherever
the user is in the question, the widget's thread and its On Me card included. Reuse
`controls.js` (`actionPress`, `searchFieldView`, `radioGroup`), `icon-paths.js`, and `roving.js`.

A button built with `actionPress` shows its tooltip itself: its name where it shows only
a symbol, the keys that press it, and its `detail` lines. `tooltip.js` draws the same face
elsewhere. Wrap another button or link in `tooltip`. For a part of a drawing, such as a
chart's point, keep the part under the pointer in your Model and draw `placedTip` while
it is set: `at` is a selector or a box in the window, and `dismissed` is the message an
Escape sends. Name a shortened label's whole words in its `title`. A box round a control
with a tooltip doesn't hear a click on the control, since Effect UI hands a press to the
nearest handler and the tooltip's control has one, so give the press to the control.

### Focus, step landings, and popovers

`Seat` preserves focus across `state`, bound-input, and output redraws by `data-lf-datum`
(keyed rows move intact, including across parents via `Component.childMany`). For
explicit focus moves, use `HtmlCommand.focus` or `focusDestination(el, cause)`
(`"move"`, `"return"`, `"step"`, `"press"`), placing keyboard step focus onto the next
active tab or question with `"step"`. A walk of the widget's own, such as a diff's step
to its next hunk, applies `WalkStop({ noun, position, total, step, list })` to the stop a
step landed on for as long as the reader stands there, and Leaf's panel says the place,
"Hunk 2 of 5", for the step's moment. `step` counts the steps, so a step onto the same
place says it again; `list` holds the ids of the list's first and last stops, and while
both stand in view the panel leaves the place to the screen. Apply it with `onMount`, from
a part of a headless component of your own on a box that carries a mount already, or
with `Mount.run` from the Mount that holds a library's drawing for a stop the library
drew. Use native `<dialog>` or `[popover]`
(`lf-popover`), returning focus via `focusDestination(opener, "return")` on scripted
close.

## Scrolling, sizing, and motion

- **Bounded logs and feeds**: declare `"bound": "end"` or `"start"` in `registry.json`
  and size with `--lf-bound` (or `max-block-size` when the host itself scrolls). To
  scroll an inner element instead of the host, keeping a header or toggle outside the
  scroller, put `data-lf-bound-box` on that element; Leaf moves the bound and
  `--lf-holds-height: 1` onto it. With `"bound": "end"`, Leaf opens at the bottom and
  follows new entries automatically. A box the widget draws that holds a bound of its
  own, as each reading of a document does, states it with `asReadingRegion`
  (`h.div.pipe(asReadingRegion({ name: "", bound: "end" }))`).
- **Definite height**: gate filling and internal column scroll on
  `@container style(--lf-full-height: 1)` rather than `100vh`, `innerHeight`, or
  `getBoundingClientRect()`. Inside that query, set `--lf-full-height: inherit` on the
  widget, which claims the height its question's group has left, and on each wrapper
  around a part that fills, since the property does not inherit. Set
  `--lf-holds-height: 1` on scrolling columns.
- **Widget width**: set `container-type: inline-size` on the widget and adapt with
  `@container (inline-size < 30rem)` rather than viewport width queries or Layout classes.
- **Box before drawing**: a widget that needs a box before its drawing arrives holds it
  from its own stylesheet, on screen and only while its module is yet to draw, so the
  box comes free once it draws or fails and paper lays it out as it stands:
  `@media screen { html[data-lf-interactive] lf-tag:not([data-lf-rendered], [data-lf-failed], :has(> .lf-error)) { box-sizing: border-box; block-size: …; overflow: clip; } }`.

### Reading regions, sticky headers, motion, and notices

Declare `reading-role: pane`, or make a box the widget scrolls a reading region, so
Leaf keeps the reading position across revisions and resets `--lf-top: 0px;
--lf-top-covered: 0px`. On a box the widget draws, apply `asReadingRegion` from
`/runtime/effect-widget.js` (`h.div.pipe(asReadingRegion({ name }))`); on one that
carries a mount of its own, apply the `region` part of `ReadingRegions` instead
(`ReadingRegions(h, { view: (regions) => regions.region(h.div, { name }) … })`). The
name is unique within the nearest element with an `id`, and
`data-lf-scroll-host="NAME"` on a box around the scroller makes that box the region's
host. A region that shows one subject of several in turn, as a tree showing one
checkpoint at a time, names it as `subject`. An authored child the widget scrolls takes
the region's mark from `drawSource`'s overrides:
`drawSource(h, child, { attrs: { "data-lf-scroll": "NAME" } })`. Leaf fades each
edge of a box that scrolls without being a region, as a row of columns or a long line
does sideways, where it holds more: a box your view draws applies
`asReadingRegion({ name: "" })`, and one a dependency creates, which no view of yours
draws, wears `data-lf-scroll`.

Offset sticky headers with `top: var(--lf-top)` (stacking via `--top-outer:
var(--lf-top)` and `scroll-margin-top`/`--lf-head-inset` so focus lands below headers),
clip cards with `overflow: clip`, and give scrolled author content passing under sticky
headers `isolation: isolate` so its z-indexes stay below the header. Animate with CSS
transitions or `motion()` from `/runtime/widget-api.js`. Fold content with
`hidden="until-found"` and `beforematch` so find-in-page and anchor travel reach it.

## Threads, visual parts, and margin contributions

Import `ThreadCards`, `ComposeThread`, and `readThreads` from `/runtime/threads.js`.
Render `ThreadCards(h, { key, props: { datum } })` beside each projected row whose
threads the widget shows now, one for each datum, and issue `ComposeThread.make({ datum
})` to open Leaf's comment box (no registry key is needed; Leaf manages drafts, editor
rescue, and margin fallback). Drawing the outlet offers it: Leaf draws a thread there
while the widget draws it, and lists the thread in the margin while it doesn't, as for
a line of a file the reader closed. Style resolved disclosures via
`.lf-resolved-threads` and `.lf-resolved-summary`. Pass `margin` to `Contribute` for
margin entries, and declare `visual` parts for movable elements.

For a thread surface of your own, mount `PrimaryReader({ ready, release? })` on your
view's root and draw a `ThreadPart(h, { key, props: { kind, thread, message?, class? }
})` where the view shows each part; Leaf draws the part inside it. `kind` is `"thread"`
for the whole thread, `"message"` for one turn, or `"reply"` for its reply box;
`thread` is the thread's `key`, and `message` the turn's `key`, both from the
`Threads` event. The reader emits `Threads` with the threads it holds and `Open` when
Leaf asks it to show one; each carries a `token`, and echoing the latest in `ready`
once your view has drawn what the event asked tells Leaf the parts stand. Advancing
`release` shows the news the reader holds back. A widget that draws `ThreadCards` or
`ThreadPart` needs an `id`, which Leaf files its outlets under.

## Themes, styling, and Leaf's chrome

### Cascade layers, sheets, and tokens

Stylesheets apply in cascade layers (`lf-theme` for `theme.css`, `lf-base` for
`defaults.css` and `widget-shadow.css`, `lf-layouts`, `lf-overrides`, `lf-state`;
shadow trees add `lf-shadow`). Scope package rules to their tags (`lf-tag .part`,
`@scope (lf-tag) to ([data-lf-authored])`, and `:host(lf-tag)`/`lf-*` in
`widget-shadow.css`), wrap hover paints in `@media (hover: hover)`, and keep page-layer
`z-index` in `-1..5`. Theme typography stops at `.lf-chrome` and `[data-lf-gen]`
(resuming inside `drawAuthored(h, ...)`), so style generated headings and tables explicitly.

Read public tokens from `browser/styles/tokens.css` and `$public-styling`: set
`--lf-paper`, `--lf-ink`, and `--lf-accent` (Leaf derives `--lf-card`, `--lf-muted`, and
`--lf-border`; a theme also colours `body` with the first two, as `reading` does), keep
`--lf-ground` on solid surfaces, use `--lf-font-ui`, `--lf-font-small`,
`--lf-sp-1`..`--lf-sp-5`, `--lf-r`, `--lf-measure`, and declare box contracts
(`--lf-block-frame`, `--lf-holds-edge`, `--lf-focus-box`) where they apply.
`--lf-block-frame` trims the box's first and last children and follows a bare wrapper or
a `drawAuthored(h, ...)` outlet there. A widget that draws a part beside authored blocks
in that box trims the block next to the part in its own stylesheet, as
`lf-tag > .part + * { margin-block-start: 0 }`.
Disable interactive hover/active styling under `[data-lf-exhibit]`. Check both schemes
on a page whose theme declares both, such as `reading`, in the screens
`page check --render` saves ([page-checkpoints.md](page-checkpoints.md#pre-handover-review)).

### Leaf's chrome

Chrome takes the tokens (`--lf-paper`, `--lf-ink`, `--lf-sans`, `--lf-r`), colour scheme
and text direction the page sets on `:root` or `body`. It ignores the page's other rules,
except one heavier than a single class (`body.dark button`) or in a cascade layer, which
dresses chrome too unless its selector names the page's own elements. To restyle one
surface, target its public `part`:

| Part       | Surface                                             |
| ---------- | --------------------------------------------------- |
| `panel`    | the floating panel at the window's foot             |
| `card`     | a thread card                                       |
| `composer` | the comment box, and the choices a selection offers |

Set tokens on `[part~="panel"|"card"|"composer"]` from any sheet (redeclare `--lf-card`
beside `--lf-paper`, `--lf-focus-ring` beside `--lf-ok`). Put non-token rules in
`chrome.css`: Leaf nests them inside `.lf-chrome` above its own rules (`&` for outer
selectors such as `html.dark & [part~="panel"]`). `ThreadCards` threads stand outside
chrome.

## Pages without Leaf

A widget's module runs only with Leaf's runtime: on a page Leaf serves, or in a copy
exported with the runtime. For a copy of a page that opens without Leaf, such as a file
to attach or put on another site, export it without the runtime (`leaf page export`;
`serving-pages.md`, "Exported files"); it keeps what each widget drew.
