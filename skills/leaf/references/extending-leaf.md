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
  without shifting layout. Touch screens don't trigger hover tooltips, so put information
  a task needs on the page itself. Never put both a Leaf tooltip and a `title` attribute
  (including an SVG `<title>`) on the same element.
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
`leaf page check PAGE --render` on any page selecting it. Both `package check` and
`page check` (for copied local packages and `page/widgets/*.js`) validate declarations
and run Leaf's CSS and JS linter (container queries, layout isolation, z-index bounds,
`:has()` cost, focus/scroll/frame APIs, browser storage, relative time, and widget
conventions). `package check` also flags unset tokens.

With `--render`, `package check` draws each worked example in a real browser, saves
screenshots in a reading column and a workspace pane (`browser.screens`), clicks each
control in the examples, types into fields, and fails if any interaction throws. Because
Leaf refuses events sent by those synthetic clicks, test controls that appear only after
an accepted action yourself. Errors block shipping; `css-` and `js-` findings name
concrete fixes to apply before shipping; weigh other render advice against the widget.

## Widget components and lifecycle

Write widgets as Effect UI components exported as `default` from
`defineWidget(tag, component, options)` in `/runtime/effect-widget.js`. A widget module
exports only `default` and any documented Effect UI share keys its children import from
`/widgets/<tag>.js`. Wrap third-party custom elements inside `view` via
`Html.customElement` so pages write only the declared `lf-*` tag.

Keep `init`, `update`, and `view` pure over `widgetProps` (`id`, `attrs`, `children`,
`state`, `kept`, `activeView`, `exhibit`, `surface`, `scope`, `root` in
`/runtime/effect-widget.js`), each declared input's reading on `h.props` (under the
input's `property`, which none of those names may be), Model, `h.queries`, and
Effect UI `reads`. Guard interactive handlers and controls on `h.props.exhibit`, which is `true` inside quoted
exhibits and `<lf-sample>`. `h.props.surface` is `"page"` or `"message"`. Use it only where a widget's behavior
depends on standing inside a thread message (as in omitting a secondary
free-text field when the thread's own reply box sits underneath, or skipping
document-edge sticky headers inside a thread transcript).

```js
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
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
    drawRoot(h, (root) =>
      root.children(
        h.button.on("click", Msg.Toggled()).children(model.open ? "Open" : "Closed"),
      ),
    ),
});

export default defineWidget("lf-demo", Demo, { kept: ["open"] });
```

`defineWidget`'s `options` object computes metadata from the widget's `Source`, recorded
state, or input data — never from its Model — so Leaf can read it wherever it names the
widget, drawn or not:

- **`kept`**: Model fields that the tab persists across reloads.
- **`answerWords`** and **`answered`**: how a gesture summarizes its answer and whether
  it satisfies the widget's question.
- **`word`**: the display noun for this widget kind (for example, a suggestion is a
  "rewrite").
- **`says`**: fallback text naming the widget when the author supplied none.
- **`datumLabel`**: label for a projected datum key (for example, naming a diff line that
  isn't currently drawn).
- **`standIn(key, data)`**: given an undrawn key and the widget's props (`id`, `scope`,
  and input readings), returns fallback keys Leaf tries in order for a drawn anchor, `[]`
  to fall back to the widget itself, or `"gone"`.

### Connection and Effect lifetimes

Leaf draws the page as one Effect UI tree in `<body>`, mounting one `Seat` per declared
widget with `widgetProps` and each declared input's reading. Your `view` draws its own
`<tag>` using `drawRoot(h, (root) => root…)`, which attaches Leaf's attributes (authored
attributes, recorded values, and `data-lf-rendered` or `data-lf-failed`). Add your own
attributes, classes, styles, handlers, `Mount`, and children on `root`; authored inline
styles take precedence. While the module loads, Leaf draws an inert `<tag>`. If it fails,
Leaf draws `<tag>` with the authored children and the failure. Either way, the DOM
element is replaced once the module arrives or a failure shows. Emit documented events
from `<tag>` through the widget's own `Command`.

- **Resources**: scope native listeners, observers, third-party libraries, and timers in
  a `Mount` (`Mount.make` or `Mount.makeStream` with `Effect.acquireRelease`). Use
  `frame-pass.js` (`nextRender`, `sizeObserver`), `keeps.js`, `shadowStage` (only when a
  third-party library needs a shadow root), and `lf-hold` during drags or scrubs.
- **Authored children**: place and decorate authored `Source` children directly inside
  `<tag>` with `contents` (`runtime/lib/effect-helpers.js`) and
  `drawSource(h, node, overrides)`. Use `drawAuthored(h, children)` only to re-enter
  document typography inside a generated container.
- **Markdown**: draw Markdown held by the widget (such as a body record's text) the same
  way Leaf draws a `"markdown"` body:
  `drawSource(h, markdownSource(markdownBodyFragment(words, pageLinks), key))`
  (`runtime/lib/markdown.js`), where `key` prefixes its elements' keys. For a Markdown
  file containing author HTML, use `markdownFileFragment` (`/widgets/markdown-file.js`)
  instead of `markdownBodyFragment`. To keep focus across text updates, pass the previous
  reading in place of `key` so each element kept in the new reading reuses its key. When
  a `Mount` writes code blocks directly, `dressCode(node)` resolves to a release
  function; call it when the scope closes.

- **Busy**: while async drawing work is in flight, include `Busy(h, {})` in the view;
  Leaf marks `<tag>` `aria-busy` and page/data readiness waits for it.
- **Failure**: when the widget can't draw its input, include
  `ShowFailure(h, { props: { reason, source } })` while that input is current. Leaf shows
  `reason` in an error box after what the view draws, with `source` underneath, marks the
  widget failed, and notifies the agent once. Include the starting input value with any
  error message sent to `update`, and show the failure only if that value is still
  current so stale failures don't clobber a newer draw. Reserve `failSoft` (`failure.js`)
  for custom elements that draw their own internals, because it replaces their contents.
  Dispatch `new ErrorEvent("error")` from a drawn element for a failure that leaves the
  drawing intact; `lf-error` is for actions refused by Leaf.
- **Announcements**: announce to screen readers with `Announce` (`keys: true` appends the
  shortcuts active at the user's location, such as after a grab), and add screen-reader
  prefixes with `quietWord(h, word)`.

## State, data, and coordination

### Where a widget keeps its state

Use Undo as the boundary: record anything Undo reverses or other tabs and agents see in
Leaf's event log, and keep view-only UI state tab-local.

| Kind of state                         | Canonical Leaf mechanism                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| User choices, ratings, moves, edits   | `verbs` in `registry.json` + `RecordAction` / `TakeBack`; draw from `h.props.state`                                                                          |
| Questions waiting on the user         | `awaits` in `registry.json` (puts the question on On Me)                                                                                                     |
| Unsent text                           | `draft(id, verb)` holding a field's words; `RecordAction` with the draft's `attempt` sends them ("Verbs", below)                                             |
| Tab-local UI view (fold, filter, tab) | `defineWidget`'s `kept: ["name"]` + `Kept.set({ id, name, scope }, value)`, `data-lf-open-key` on `<details>`, or `views` (`h.props.activeView` + `viewsOf`) |
| Bound structured data                 | `$data.contracts` + `inputs` in `registry.json` -> the input's reading on `h.props` (under the input's `property`)                                           |
| Relative ages (`"12m ago"`)           | Draw `<lf-age datetime="…">` directly; derive other time checks from `Clock` (`UiAtom.Shared` via `reads`)                                                   |

### Verbs, `state`, obligations, and bound data

Declare scalar attribute state with `record: { attr }` (defaults to `kind: "value"`).
Declare child-member id sets on `"markup"` or `"members"` containers with
`record: { kind: "attribute", attr }`.

A widget that displays one nested slice of an input's value (such as one dashboard
metric) specifies its path in `defineWidget`'s `select`: for each input, a function from
the element's attributes to the field path (for example, `lf-metric` uses
`(attrs) => ["metrics", attrs.key]`). The input reading then holds only that slice, so a
poll that leaves that slice unchanged doesn't redraw the widget; a page revision that
changes the path or rebinds the source redraws the element. Each input reading is an
`InputReading<T>()` object `{ value, origin }`: `value` is the input's value (or `null`
when the source has no value or failed, in which case Leaf tells the user once why it
failed), and `origin` identifies where the value came from. Leaf freezes shared input
values, so derive new objects instead of mutating them.

For bound structured data, key projected rows with `.key(id)` and spread
`datumMarks(key, origin, { label, identity })` into `.attrs()` before any
`aria-description` of the row's own (which takes precedence over `label`). Pass the
reading's `origin` (or `null` for rows not from a bound value); when a row shows only
part of the bound value, pass `{ source, value }` with the reading's `source` and a
digest of the row's slice (`valueDigest` from `/runtime/lib/digest.js`), computed when
the value arrives in `update` or a Model derivation rather than in `view`. Set `identity`
when the row represents a subject that persists across source replacements. These marks
let threads, links, and `ComposeThread({ datum })` locate the row:

- A comment on a row with an `identity` follows that subject across updates.
- A comment on a row without an `identity` is marked as referring to earlier data only
  when the row at its key shows a different value, so polls changing other rows and
  reloads keep it in place.
- A widget that draws asynchronously keeps the full reading until it draws; a widget that
  manages its own DOM applies the marks when committing nodes.
- Because comments address rows through the widget's `id`, a widget drawing projected
  data without an `id` fails softly. Drawing the same key twice fails the widget softly
  and names the key. Unless distinct `identity` values tell the copies apart, Leaf
  attaches comments to neither copy and detaches existing comments on that key.

A widget that draws some places only on demand (such as a collapsed diff file, a later
page of a list, or one item at a time) reads Leaf's reveal requests so links to
`#<id>:<key>`, threads on its data, and `Navigate` calls can reach them:

```js
reads: {
  reveal: {
    provider: WidgetReveal,
    optional: true,
    onChange: (trip) => (trip ? Msg.Asked(trip) : undefined),
    report: (model) => model.shown,
  },
},
// in update, once the place is drawn:
Asked: ($, { id, key }) => $.evolve({ open: key, shown: () => ({ id, at: key }) }),
```

Each reveal request is `{ id, key }`. In `update`, draw the requested place and report
`{ id, at }` once it is drawn, where `at` is the datum key showing that place, the
element's `data-lf-address`, or `null` if the widget has no such place; Leaf waits for
that report and then goes there. The report may be derived from what is currently drawn
(such as whether a diff shows the requested line) or stored in the Model (like `shown`
above). Give a non-datum destination, such as a heading in a drawn file,
`data-lf-address` set to its key.

A verb that records user-typed text declares it with `record: { kind: "body" }` or
`creates.words`. Keep the unsent words in `draft(id, verb)` while the user types: a plain
`<textarea>` saves each input with `save(value)` and passes itself as `input` to `watch`,
whose callback restores saved words into the field. Record the verb with
`attempt: draft(id, verb).read()?.attempt`. Without extra widget code, Leaf sends that
generation, clears the field while in flight, restores the text on refusal or undo, and
wires **Resume writing** (`g i`) back to the field. A Discard button calls
`draft(id, verb).discard()` (undoable with ⌘Z). Call `clear()` to drop the draft
permanently once the widget's subject already shows those words.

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
and `Command`s so generated `data-lf-gen` chrome is excluded; `drawnFrom(element)` gives
the `Source` an element was drawn from. Mark generated words that speak as page content
with `data-lf-said`. When a widget renders a generated view holder
(`data-lf-gen` on a `[data-lf-views]` or `[data-lf-view-members]` element), page search
reads only its active view. Quotes that name no datum resolve only in its first view,
while explicit `datum` anchors still resolve in any view.

## Keyboard commands, focus, and input

### Commands and keyboard routes

Declare keyboard shortcuts with `withKeys(h, { title, rows }, (keys) => view)` instead of
global key listeners, and add margin entries with `Contribute({ margin })`:

- **Shortcut rows**: pass the current `rows` derived from the Model — each with `id`,
  `title`, `keys`, and the `message` dispatched on key press (the same message the
  control's click handler sends). Set `when: false` using the same Model condition that
  disables the control. Omit `message` to document shortcuts handled natively by the
  browser or focused control.
- **Scope**: attach `keys.scope(element)` to the container where those shortcuts are
  active, or pass `at: "host"` to make them active anywhere inside the widget (as a
  toolbar's shortcuts are). If a view declares more than one shortcut set, give each set
  a distinct `title`.
- **Controls and key badges**: use `keys.control(element, ...ids)` to set
  `aria-keyshortcuts` on a control for those rows. Use `keys.badge(element, id)` on a
  `<span>` or `<kbd>` to draw the active shortcut in Leaf's key-badge style (it draws
  empty if no shortcut is active or key hints are hidden; position it in the widget's
  stylesheet, for example in a control's corner).
- **Mount-created elements**: when a `Mount` creates the element that receives shortcuts
  (such as an editor or third-party tree widget), apply the attributes from `keys.field`
  to that element whenever they change. Those attributes attach the shortcut scope
  directly to the element — giving its shortcuts priority over typing keys — and set its
  `aria-keyshortcuts`.
- **Save shortcut**: bind `Mod+s` to Save in an editor that saves changes to existing
  content; leave `Mod+s` to the browser in a composer for a new comment or reply.

A widget that asks a question (`awaits`) marks its answer rows `decision: true`, passing
`recommended`, `chosen`, and `commits` from its Model: On Me offers them as answer
buttons, and each answer's `contextKeys` (such as an option's digit) work anywhere inside
the question, including its thread and its On Me card. Reuse `controls.js`
(`actionPress`, `searchFieldView`, `radioGroup`), `icon-paths.js`, and `roving.js`.

A button built with `actionPress` draws its own tooltip automatically: its name when
icon-only, its shortcuts, and its `detail` lines. `tooltip.js` draws the same tooltip
style elsewhere: wrap another button or link in `tooltip`. For a graphic part such as a
chart point, track the hovered part in your Model and draw `placedTip` while it is set
(`at` is a selector or viewport box, and `dismissed` is the message Escape sends). Put
the full text of a truncated label in its `title`. Because Effect UI dispatches clicks to
the nearest handler — and a tooltipped control has its own handler — an outer container
won't receive clicks on that control, so attach the press handler to the control itself.

### Focus, step landings, and popovers

A redraw keeps focus on each node it preserves: a keyed row, or a node moving between
parents via a bound child (`Component.childMany`). For explicit focus moves, use
`HtmlCommand.focus` or `focusDestination(el, cause)` (`"move"`, `"return"`, `"step"`,
`"press"`), using `"step"` when keyboard stepping moves to the next tab or question. For
a widget's own walk (such as stepping to the next diff hunk), attach
`WalkStop({ noun, position, total, step, list })` to the current stop while the reader is
on it, so Leaf's panel announces the position ("Hunk 2 of 5") on arrival: `step` counts
steps so re-landing on the same stop announces again, and `list` holds the ids of the
first and last stops (when both are visible on screen, the panel omits the announcement).
Apply `WalkStop` via `onMount`, via a headless component on an element that already has a
mount, or via `Mount.run` inside a `Mount` wrapping a third-party library's DOM. Use
native `<dialog>` or `[popover]` (`lf-popover`), returning focus via
`focusDestination(opener, "return")` on scripted close.

## Scrolling, sizing, and motion

- **Bounded logs and feeds**: declare `"bound": "end"` or `"start"` in `registry.json`
  and size with `--lf-bound` (or `max-block-size` when the host itself scrolls). To
  scroll an inner element instead of the host while keeping a header or toggle outside
  the scroller, put `data-lf-bound-box` on that inner element; Leaf moves the bound and
  `--lf-holds-height: 1` onto it. With `"bound": "end"`, Leaf opens at the bottom and
  follows new entries automatically. A widget-drawn box with its own bound (such as each
  reading of a document) declares it with `asReadingRegion`
  (`h.div.pipe(asReadingRegion({ name: "", bound: "end" }))`).
- **Definite height**: gate filling and internal column scroll on
  `@container style(--lf-full-height: 1)` rather than `100vh`, `innerHeight`, or
  `getBoundingClientRect()`. Inside that query, set `--lf-full-height: inherit` on the
  widget (so it takes the remaining height in its question's group) and on each wrapper
  around a filling part, because the property doesn't inherit automatically. Set
  `--lf-holds-height: 1` on scrolling columns.
- **Widget width**: set `container-type: inline-size` on the widget and adapt with
  `@container (inline-size < 30rem)` rather than viewport width queries or Layout classes.
- **Box before drawing**: if a widget needs reserved height before its module loads,
  define it in its stylesheet under `@media screen` only on the inert loading placeholder
  (`[inert][aria-busy]`), so the fixed height releases once the widget draws or fails and
  print layout isn't affected:
  `@media screen { lf-tag[inert][aria-busy] { box-sizing: border-box; block-size: …; overflow: clip; } }`.

### Reading regions, sticky headers, motion, and notices

Declare `reading-role: pane`, or mark a widget's scroll box as a reading region, so Leaf
preserves scroll position across revisions and resets `--lf-top: 0px; --lf-top-covered:
0px`:

- On a box your view draws, apply `asReadingRegion` from `/runtime/effect-widget.js`
  (`h.div.pipe(asReadingRegion({ name }))`).
- On a box that already carries its own mount, apply the `region` part of
  `ReadingRegions` instead
  (`ReadingRegions(h, { view: (regions) => regions.region(h.div, { name }) … })`).
- Each region's `name` must be unique within the nearest ancestor with an `id`; putting
  `data-lf-scroll-host="NAME"` on an outer box makes that box the region's host. If a
  region displays one of several subjects at a time (such as a tree showing one
  checkpoint at a time), pass `subject`.
- On an authored child scrolled by the widget, set the region through `drawSource`
  overrides: `drawSource(h, child, { attrs: { "data-lf-scroll": "NAME" } })`.
- For overflow scroll boxes that aren't reading regions (such as a horizontal row of
  columns or a long code line), Leaf fades overflowing edges: apply
  `asReadingRegion({ name: "" })` on boxes your view draws, or add `data-lf-scroll` to
  boxes created by a third-party dependency.

Offset sticky headers with `top: var(--lf-top)` (stacking via `--top-outer:
var(--lf-top)` and `scroll-margin-top`/`--lf-head-inset` so focus lands below headers),
clip cards with `overflow: clip`, and give scrolled author content passing under sticky
headers `isolation: isolate` so its z-indexes stay below the header. Animate with CSS
transitions or `motion()` from `/runtime/widget-api.js`. Fold content with
`hidden="until-found"` and `beforematch` so find-in-page and anchor travel reach it.

## Threads, visual parts, and margin contributions

Import `ThreadCards`, `ComposeThread`, and `readThreads` from `/runtime/threads.js`.
Draw `ThreadCards(h, { key, props: { datum } })` beside each row whose threads the widget
shows (one per datum): Leaf draws the row's threads there while the widget draws that
row, otherwise Leaf draws them in the margin. `ComposeThread.make({ datum })` opens
Leaf's comment box without needing a registry key. Style resolved disclosures via
`.lf-resolved-threads` and `.lf-resolved-summary`. Pass `margin` to `Contribute` for
margin entries, and declare `visual` parts for movable elements.

For a custom thread surface, mount `PrimaryReader({ ready, release? })` on the view's
root and draw `ThreadPart(h, { key, props: { kind, thread, message? } })` per part
(`kind` is `"thread"`, `"message"`, or `"reply"`, using the keys from its `Threads`
event). Echo each event's `token` in `ready` once drawn, and advance `release` to show
held thread news. A widget drawing either thread outlet requires an `id`.

## Themes, styling, and Leaf's chrome

### Cascade layers, sheets, and tokens

Stylesheets apply in cascade layers (`lf-theme` for `theme.css`, `lf-base` for
`defaults.css` and `widget-shadow.css`, `lf-layouts`, `lf-overrides`, `lf-state`; shadow
trees add `lf-shadow`). Scope package rules to their tags (`lf-tag .part`,
`@scope (lf-tag) to ([data-lf-authored])`, and `:host(lf-tag)`/`lf-*` in
`widget-shadow.css`), wrap hover paints in `@media (hover: hover)`, and keep page-layer
`z-index` in `-1..5`. Theme typography stops at `.lf-chrome` and `[data-lf-gen]`
(resuming inside `drawAuthored(h, ...)`), so style generated headings and tables
explicitly.

Read public tokens from `browser/styles/tokens.css` and `$public-styling`: set
`--lf-paper`, `--lf-ink`, and `--lf-accent` (Leaf derives `--lf-card`, `--lf-muted`, and
`--lf-border`; a theme also colours `body` with the first two, as `reading` does), keep
`--lf-ground` on solid surfaces, use `--lf-font-ui`, `--lf-font-small`,
`--lf-sp-1`..`--lf-sp-5`, `--lf-r`, `--lf-measure`, and declare box contracts
(`--lf-block-frame`, `--lf-holds-edge`, `--lf-focus-box`) where they apply. A focus-ring
rule on a `--lf-focus-box` face also sets `clip-path: none; --lf-band-ink: initial`, so
marks keep its ring. `--lf-block-frame` trims the box's first and last children and follows a
bare wrapper or a `drawAuthored(h, ...)` outlet there. A widget drawing a part beside
authored blocks trims the adjacent block's top margin in its own sheet (for example,
`lf-tag > .part + * { margin-block-start: 0 }`). Disable hover and active styling under
`[data-lf-exhibit]`. When a theme supports both colour schemes (such as `reading`), check
both in the screenshots `page check --render` saves
([page-checkpoints.md](page-checkpoints.md#pre-handover-review)).

### Leaf's chrome

Chrome inherits the tokens (`--lf-paper`, `--lf-ink`, `--lf-sans`, `--lf-r`), colour
scheme, and text direction set on `:root` or `body`. It ignores other page rules, except
rules heavier than a single class (`body.dark button`) or inside a cascade layer — which
also style chrome unless their selectors target the page's own elements. To restyle one
chrome surface, target its public `part`:

| Part       | Surface                                             |
| ---------- | --------------------------------------------------- |
| `panel`    | the floating panel at the window's foot             |
| `card`     | a thread card                                       |
| `composer` | the comment box, and the choices a selection offers |

Set tokens on `[part~="panel"|"card"|"composer"]` from any sheet (redeclare `--lf-card`
beside `--lf-paper`, and `--lf-focus-ring` beside `--lf-ok`). Put non-token rules in
`chrome.css`: Leaf nests them inside `.lf-chrome` above its own rules (use `&` for outer
selectors such as `html.dark & [part~="panel"]`). `ThreadCards` threads sit outside
chrome.

## Pages without Leaf

A widget's module runs only with Leaf's runtime: on a page Leaf serves, or in a copy
exported with the runtime. For a copy of a page that opens without Leaf, such as a file
to attach or put on another site, export it without the runtime (`leaf page export`;
`serving-pages.md`, "Exported files"); it keeps what each widget drew.
