# Extending Leaf

Read this reference when writing a custom widget, a theme, a reusable package, or a
page script beyond [page-behavior.md](page-behavior.md).

Exact signatures, tokens, schemas, and worked widgets live under `leaf --root`:

- **Widget SDK (`defineWidget`, Commands, Mounts, Atoms)**: `browser/runtime/effect-widget.ts` (`/runtime/effect-widget.js`)
- **Threads (`ThreadCards`, `ThreadMark`, `ComposeThread`, `readThreads`)**: `browser/runtime/threads.ts` (`/runtime/threads.js`)
- **Runtime helpers**: `browser/runtime/widget-api.ts` (`/runtime/widget-api.js`)
- **Shared web code**: `browser/runtime/lib/` (`controls.js`, `effect-helpers.js`, `icon-paths.js`, `inline.js`, `shadow-tree.js`, `frame-pass.js`, `keeps.js`, `roving.js`, `rank.js`, `data-body.js`, `markdown.js`, `failure.js`, `widget-events.js`)
- **Contracts & tokens**: `browser/runtime/kernel-registry.json` (`$public-modules`, `$public-styling`, `$marks`, `$events`), `browser/registry.json` (`$keys`, `$verbs`, `$awaits`), `browser/styles/tokens.css`
- **Worked examples**: `leaf package init PACKAGE --widget TAG` and `packages/` (`lf-options.ts`, `lf-tally.ts`, `lf-board.ts`, `lf-diff.ts`, `timeline.ts`)

## Interface goals

Apply [SOUL.md](../SOUL.md) to widgets, package CSS, and page CSS adding controls or
motion:

- **Hold still under aim**, **preserve typed words** until sent or discarded, and
  **show gesture results before paint**.
- **Controls are few and quiet**: show only needed evidence and actions; omit unrequested
  toolbar toggles. Reuse Leaf tokens, shared controls, `icon-paths.js`,
  `ThreadCards`/`ComposeThread`, and key badges.
- **Pointing reads; pressing acts**: a resting pointer and Tab show the same tooltip
  without shifting layout. Touch screens have no hover, so keep task-critical information
  on the page. Never give an element both a Leaf tooltip and a `title` (including an SVG
  `<title>`).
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

Run `leaf package check PACKAGE --render` before using a package and
`leaf page check PAGE --render` on pages selecting it. Both validate declarations and
run Leaf's CSS/JS linter (covering copied local packages and `page/widgets/*.js`:
container queries, layout isolation, z-index, `:has()`, focus/scroll/frame APIs,
storage, relative time, and widget conventions); `package check` also flags unset
tokens.

With `--render`, `package check` draws each worked example in a browser, saves column
and workspace screenshots (`browser.screens`), clicks controls, types into fields, and
fails on thrown errors. Leaf refuses events from synthetic clicks, so test controls that
appear only after an accepted action yourself. Errors block shipping; fix `css-` and
`js-` findings and weigh render advice.

## Widget components and lifecycle

Write widgets as Effect UI components exported as `default` from
`defineWidget(tag, component, options)` in `/runtime/effect-widget.js`. A widget module
exports only `default` and any documented Effect UI share keys its children import from
`/widgets/<tag>.js`. Wrap third-party custom elements inside `view` via
`Html.customElement` so pages write only the declared `lf-*` tag.

Keep `init`, `update`, and `view` pure over `widgetProps` (`/runtime/effect-widget.js`),
each declared input's reading on `h.props` (under its `property`, which no `widgetProps`
name may be), Model, `h.queries`, and Effect UI `reads`. A views widget's members in
`children` carry `view: true`.
Guard interactive handlers and controls on `h.props.exhibit` (`true` inside any element
whose `exhibit` declaration quotes its contents, such as a non-interactive `<lf-sample>`).
`h.props.surface` is `"page"` or `"message"`; use it only when
thread-message context changes behavior (such as omitting a secondary text field above
the thread's reply box, or skipping document-edge sticky headers in a transcript).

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

`defineWidget`'s `options` object configures `kept` and metadata that `Source`, recorded
state, or input data settles (read whether the widget is drawn or not):

- **`kept`**: Model fields persisted across reloads.
- **`answerWords`**, **`answered`**: how an action summarizes its answer and whether it
  satisfies the question.
- **`word`**: display noun for this widget kind (such as `"rewrite"` for a suggestion).
- **`says`**: fallback text naming the widget when none is authored.
- **`datumLabel`**: label for a projected datum key (such as an undrawn diff line).
- **`standIn(key, data)`**: given an undrawn key and widget props (`id`, `scope`,
  inputs), returns fallback keys Leaf tries in order, `[]` to fall back to the widget, or
  `"gone"`.

### Connection and Effect lifetimes

Leaf draws the page as one Effect UI tree in `<body>`, mounting a `Seat` per declared
widget with `widgetProps` and input readings. Draw `<tag>` via
`drawRoot(h, (root) => root…)`, which attaches authored attributes, recorded values, and
`data-lf-rendered`/`data-lf-failed`. Add attributes, classes, styles, handlers, `Mount`,
and children on `root` (pass arrays as `.children(rows)` without spreading); authored
inline styles win. Leaf draws `<tag>` itself while loading (inert) or failed (authored
children plus failure), then swaps in the widget once resolved. Emit documented events
from `<tag>` via `Command`.

- **Styles and SVG**: `.style({ marginTop: "1rem", "--accent": "#09f" })` takes camelCase
  CSS or `--custom` properties with string values (skipping
  `false`/`null`/`undefined`/`""`). Draw SVG with named builders such as `h.svg`, `h.g`,
  `h.path`, `h.circle`, `h.rect`, `h.line`, and `h.svgText` (for `<text>`, since
  `h.text` makes a text node), passing case-sensitive string attributes in
  `.attrs({ viewBox: ... })`.
- **Resources**: scope native listeners, observers, third-party libraries, and timers in a
  `Mount` (`Mount.make` or `Mount.makeStream` with `Effect.acquireRelease`). Use
  `frame-pass.js` (`nextRender`, `sizeObserver`), `keeps.js`, `shadowStage` (only when a
  library needs a shadow root), and `lf-hold` during drags or scrubs.
- **Authored children**: place and decorate `Source` children inside `<tag>` with
  `contents` (`runtime/lib/effect-helpers.js`) and `drawSource(h, node, overrides)`. Use
  `drawAuthored(h, children)` only to re-enter document typography inside a generated
  container.
- **Markdown**: draw widget-held Markdown (such as a body record) with
  `drawSource(h, markdownSource(markdownBodyFragment(words, pageLinks), key))`
  (`runtime/lib/markdown.js`), where `key` prefixes element keys; use
  `markdownFileFragment` (`/widgets/markdown-file.js`) for Markdown files containing
  author HTML. To keep focus across updates, pass the previous reading instead of `key`
  so kept elements reuse their keys. When a `Mount` writes code blocks directly, call
  `dressCode(node)` and run its resolved release function when the scope closes.
- **Busy and failure**: include `Busy(h, {})` while async drawing runs (sets `aria-busy`;
  page and data readiness wait for it). When input can't be drawn, include
  `ShowFailure(h, { props: { reason, source } })` while that input is current (shows
  `reason` and `source` in an error box, marks the widget failed, and notifies the agent
  once); pass the starting input value with error messages to `update` so stale failures
  don't clobber a newer draw. Reserve `failSoft` (`failure.js`) for custom elements
  drawing their own internals (it replaces their contents). Dispatch
  `new ErrorEvent("error")` from a drawn element for failures that leave the drawing
  intact; `lf-error` is for refused actions.
- **Announcements**: use `Announce` for screen readers (`keys: true` appends active
  shortcuts at the user's location, such as after a grab) and `quietWord(h, word)` for
  screen-reader prefixes.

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

### Verbs, `state`, questions, and bound data

Declare scalar attribute state with `record: { attr }` (defaults to `kind: "value"`).
Declare child-member id sets on `"markup"` or `"members"` containers with
`record: { kind: "attribute", attr }`.

A widget displaying one nested slice of an input (such as a dashboard metric) sets
`select` in `defineWidget`: per input, a function from element attributes to field path
(for example, `lf-metric` uses `(attrs) => ["metrics", attrs.key]`). The reading then
holds only that slice, so polls leaving it unchanged don't redraw the widget; a page
revision changing the path or rebinding the source draws the element anew (resetting its
Model and focus). Each reading is an `InputReading<T>()` `{ value, origin }`: `value` is
the data (or `null` when absent or failed, in which case Leaf tells the user once why it
failed), and `origin` identifies its source. Leaf freezes shared input values — derive
new objects instead of mutating them.

For bound structured data, key projected rows with `.key(id)` and spread
`datumMarks(key, origin, { label, identity })` into `.attrs()` before any
`aria-description` (which overrides `label`). Pass the reading's `origin` (or `null` for
unbound rows); for a slice of the bound value, pass `{ source, value }` with the
reading's `source` and a `valueDigest` (`/runtime/lib/digest.js`) computed in `update` or
a Model derivation rather than `view`. Set `identity` for subjects persisting across
source replacements. These marks let threads, links, and `ComposeThread({ datum })`
locate the row:

- A comment on a row with `identity` follows that subject across updates; one without
  `identity` is marked as referring to earlier data only when that key's value changes,
  so other-row polls and reloads keep it in place.
- Async widgets keep the full reading until drawn; DOM-managing widgets apply marks when
  committing nodes.
- A projected-data widget without an `id`, or drawing duplicate keys, fails softly
  (naming the duplicate key); unless distinct `identity` values separate copies, Leaf
  attaches comments to neither and detaches existing comments on that key.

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

Each request is `{ id, key }`. Draw the place in `update` and report `{ id, at }`
(`datum` key, `data-lf-address`, or `null` if absent) from Model or drawn state; Leaf
waits for it, then navigates. Set `data-lf-address` to the key on non-datum targets.

A verb recording user-typed text declares `record: { kind: "body" }` or `creates.words`.
Store unsent words in `draft(id, verb)`: a `<textarea>` calls `save(value)` on input and
passes itself as `input` to `watch`, whose callback restores saved text. Record the verb
with `attempt: draft(id, verb).read()?.attempt`; Leaf sends that generation, clears the
field in flight, restores text on refusal or undo, and wires **Resume writing** (`g i`).
A Discard button calls `draft(id, verb).discard()` (undoable with ⌘Z); `clear()` drops
the draft permanently once the widget's subject shows those words.

### Coordination and server commands

Share state within a subtree through Effect UI `shares` / `reads` / `$.send` / `collects`
(page-local widgets may import an ancestor widget's share key from `/widgets/<tag>.js`).
Publish derived state to sibling widgets referenced by `id` via `outputs` in
`registry.json` and `reads: { output: { provider: WidgetOutput, optional: true, report: (model) => ({ [name]: value }) } }`,
read through the consumer's declared input's reading on `h.props`. Trigger sibling
controls with `<button commandfor command="--name">`; each widget records only its own
verbs.

## Reading the page and content helpers

Read page structure, questions and tasks from `Source` via `readPageSource`, `sourceById`,
`readWork(get, regionId)`, `readThreads(get, regionId)`, `readUndo(get, regionId)`
(undo label or null; `TakeBack.make({})` undoes it), `sourceText`, and `sourceInline` in
atoms/queries; use `says`, `named`, `data-body.js`, or `phrasing` in `Mount`s/`Command`s to
exclude `data-lf-gen` chrome. `drawnFrom(element)` gives an element's `Source`.
`nameOf`, `anchorLabel`, `named`, `answerWords`, `sourceInline`, and `work.*.detail` return
`Inline` (see `/runtime/lib/inline.js`). Mark generated page words with `data-lf-said`.
On a generated view holder (`data-lf-gen` on `[data-lf-views]`/`[data-lf-view-members]`),
search reads its active view; quotes without `datum` resolve only in its first view,
while `datum` anchors resolve in any.

For a page-wide work list, read `const { phase, work } = readWork(get)`, waiting
for `phase === "ready"` before showing counts. In `work`:

- `on_user`: On Me's rows in order, each the questions one answer reaches (the
  first leads; count rows to match the panel). `answered`: past decisions, dropped ones
  included.
- `on_agent`: open tasks (running first); `finished`: earlier results. Each carries
  `record` (the task), `status` (Leaf's words), and optional `detail` (current step or
  result).
  An open update's `question` is the question it answers (first, if several), or null.
- `plan`: nullable; nested `steps` give order and goals across both lists (match
  `step.item?.id` to a question's or task's `id`; `step.item.kind` is `question` or
  `task`; not every task belongs to a plan).

Use `Navigate` with `to: { work: id }` for a destination (page-wide tasks have none).

For other live pages on this machine, read `readLivePages(get)` from
`/runtime/widget-api.js`. The list is empty without a reactive subscriber, until its
first answer, or when none are live. Each entry holds `page_key`, `title`, `url`,
`agent`, `session_cwd`, `activity`, `on_user_items` (`id`, `kind`, `title`, `target`,
`thread`), `threads` (`open`, `unread`), and `unread_threads` (`id`, `title`). Append
`#<target>` or `?thread=<id>` to `url`.

## Keyboard commands, focus, and input

### Commands and keyboard routes

Declare shortcuts with `withKeys(h, { title, rows }, (keys) => view)` instead of global
key listeners, and add margin entries with `Contribute({ margin })`:

- **Shortcut rows**: pass `rows` derived from Model — each with `id`, `title`, `keys`,
  and the `message` dispatched on key press (same as the control's click handler). Set
  `when: false` from the same condition disabling the control; omit `message` for
  natively handled shortcuts.
- **Scope**: attach `keys.scope(element)` to the container where shortcuts apply, or pass
  `at: "host"` for widget-wide scope (such as a toolbar). Give multiple shortcut sets in
  one view distinct `title`s.
- **Controls and badges**: `keys.control(element, ...ids)` sets `aria-keyshortcuts`;
  `keys.badge(element, id)` on a `<span>` or `<kbd>` draws the active shortcut badge
  (empty if inactive or hints are hidden; position via CSS).
- **Mount-created elements**: when a `Mount` creates the shortcut target (such as an
  editor or third-party tree), apply `keys.field` attributes to it whenever they change
  to attach the scope (taking priority over typing keys) and set `aria-keyshortcuts`.
- **Save**: bind `Mod+s` to Save in editors modifying existing content; leave `Mod+s` to
  the browser in comment boxes for new comments or replies.

Asking widgets (`awaits`) mark answer rows `decision: true` with `recommended`, `chosen`,
and `commits` from Model: On Me offers them as buttons, and their `contextKeys` (such as
option digits) work across the question, its thread, and its On Me card. Reuse
`controls.js` (`actionPress`, `searchFieldView`, `radioGroup`), `icon-paths.js`, and
`roving.js`.

`actionPress` buttons draw their own tooltip (name when icon-only, shortcuts, `detail`
lines). Elsewhere, wrap a button or link in `tooltip` (`tooltip.js`), or for graphic
parts (such as chart points), track the hovered part in Model and draw `placedTip` while
it is set (`at`: selector or viewport box; `dismissed`: Escape message). Put full text of
truncated labels in `title`. Because Effect UI dispatches clicks to the nearest handler — and tooltipped
controls have their own — attach the press handler to the control itself, not an outer
container.

### Focus, step landings, and popovers

A redraw keeps focus on each node it preserves: a keyed row, or a node moving between
parents via a bound child (`Component.childMany`). For explicit focus moves, use
`HtmlCommand.focus` or `focusDestination(el, cause)` (`"move"`, `"return"`, `"step"`,
`"press"`), using `"step"` when keyboard stepping moves to the next tab or question. For
a widget's own walk (such as stepping to the next diff hunk), attach
`WalkStop({ noun, position, total, step, list })` to the current stop while the reader is
on it, so Leaf's panel shows the position ("Hunk 2 of 5") on arrival: `step` counts steps so re-landing shows it
again, and `list` holds the first and last stop ids (when both are visible, the panel
skips the visible notice). Apply `WalkStop` via `onMount`, a headless component on an
already-mounted element, or `Mount.run` inside a `Mount` wrapping third-party DOM. Use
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
- **Box before drawing**: to reserve height before a module loads without affecting
  print or drawn/failed states, scope it to the inert loading placeholder:
  `@media screen { lf-tag[inert][aria-busy] { box-sizing: border-box; block-size: …; overflow: clip; } }`.

### Reading regions, sticky headers, motion, and notices

Declare `reading-role: pane`, or mark a widget's scroll box as a reading region, so Leaf
keeps the reading place across revisions (by landmark, not scroll offset) and resets
`--lf-top: 0px; --lf-top-covered: 0px`:

- On a view-drawn box, apply `asReadingRegion({ name })` from `/runtime/effect-widget.js`
  (`h.div.pipe(asReadingRegion({ name }))`); if it already has a mount, apply
  `ReadingRegions(h, { view: (regions) => regions.region(h.div, { name }) … })`.
- Keep `name` unique within the nearest ancestor with an `id`;
  `data-lf-scroll-host="NAME"` on an outer box makes it the region's host. Pass `subject`
  when a region displays one of several subjects at a time (such as a tree showing one
  checkpoint).
- On an authored child scrolled by the widget, pass
  `{ attrs: { "data-lf-scroll": "NAME" } }` to `drawSource`.
- For non-region overflow scrollers (such as horizontal columns or long code lines), Leaf
  fades overflowing edges when marked with `asReadingRegion({ name: "" })` (view-drawn)
  or `data-lf-scroll` (third-party).

Offset sticky headers with `top: var(--lf-top)` (stacking via `--top-outer:
var(--lf-top)` and `scroll-margin-top`/`--lf-head-inset` so focus lands below headers),
clip cards with `overflow: clip`, and give scrolled author content passing under sticky
headers `isolation: isolate` so its z-indexes stay below the header. Animate with CSS
transitions or `motion()` from `/runtime/widget-api.js`. Fold content with
`hidden="until-found"` and `beforematch` so find-in-page and anchor travel reach it.

## Threads, visual parts, and margin contributions

Import `ThreadCards`, `ThreadMark`, `ComposeThread`, and `readThreads` from `/runtime/threads.js`.
Draw `ThreadCards(h, { key, props: { datum } })` beside each row whose threads the widget
shows (one per datum): Leaf draws the row's threads there while the widget draws that
row, otherwise Leaf draws them in the margin. Draw `ThreadMark(h, { key, props: { role?,
class? } })` where a widget offers a Comment control that also shows the widget's thread
badge and opens its thread card instead of a separate margin row.
`ComposeThread.make({ datum })` opens Leaf's comment box without needing a registry key.
When the widget draws `ThreadMark` and already has a thread or put-away draft,
`ComposeThread.make({})` toggles that thread card or resumes the draft instead. Style resolved disclosures via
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
(`--lf-block-frame`, `--lf-holds-edge`) where they apply. To delegate a focus ring to
an enclosing frame, set `data-lf-focus-face=""` (outline) or `data-lf-focus-face="over"`
(inset `::after` over positioned or scrolled content) on the frame and
`data-lf-focus-face="control"` on the inner control; core paints and layers the ring so
light-DOM stylesheets omit `outline`. `--lf-block-frame` trims first and last children
(following a bare wrapper or `drawAuthored` outlet); a widget drawing a part beside
authored blocks trims the adjacent top margin itself
(`lf-tag > .part + * { margin-block-start: 0 }`). Disable hover and active styles under
`[data-lf-exhibit]`. When a theme supports both colour schemes, check both in
`page check --render` screenshots
([page-checkpoints.md](page-checkpoints.md#pre-handover-review)).

### Leaf's chrome

Chrome inherits role tokens, colour scheme, and text direction from `:root` or `body`. It
ignores other page rules unless heavier than one class (`body.dark button`) or in a
cascade layer — scope those to page elements. Target a chrome surface by its `part`:

| Part          | Surface                                             |
| ------------- | --------------------------------------------------- |
| `panel`       | the floating panel at the window's foot             |
| `card`        | a thread card                                       |
| `comment-box` | the comment box, and the choices a selection offers |

Set role tokens (`--lf-paper`, `--lf-ink`, `--lf-accent`, `--lf-ok`, `--lf-r`,
`--lf-sans`) on those parts from any sheet; Leaf derives each part's surfaces, neutrals,
tints, focus ring, corners, and fonts locally, so derived tokens like `--lf-card` set
only on `:root` do not reach them (set those on the parts too). Put non-token rules in
`chrome.css` (nested in `.lf-chrome`; use `&` for outer selectors like
`html.dark & [part~="panel"]`). `ThreadCards` sit outside chrome.

## Pages without Leaf

Widgets need Leaf's runtime. For a standalone HTML copy, run `leaf page export`
(`serving-pages.md`, "Exported files"); it preserves what each widget drew.
