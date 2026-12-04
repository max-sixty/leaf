# Extending Leaf

Read this reference when writing a custom widget, a page script helper beyond
[page-behavior.md](page-behavior.md), a theme, or a reusable package.

Exact signatures, schemas, tokens, and worked examples live under `leaf --root`:

- **Widget model, Commands, Mounts, Atoms**: `browser/runtime/effect-widget.ts` (`/runtime/effect-widget.js`)
- **Runtime helpers**: `browser/runtime/widget-api.ts` (`/runtime/widget-api.js`), portable `portable-api.ts` (`/runtime/portable-api.js`)
- **Thread API (portable-safe)**: `browser/runtime/threads.ts` (`/runtime/threads.js`)
- **Shared web utilities (off-Leaf safe)**: `browser/runtime/lib/` (`controls.js`, `icon-paths.js`, `shadow-tree.js`, `frame-pass.js`, `keeps.js`, `roving.js`, `rank.js`, `data-body.js`, `markdown.js`, `failure.js`, `effect-helpers.js`, `widget-events.js`)
- **Contracts & tokens**: `browser/runtime/kernel-registry.json` (`$public-modules`, `$public-styling`, `$marks`, `$events`), `browser/registry.json` (`$keys`, `$verbs`, `$awaits`, idioms), `browser/styles/tokens.css`, `build/entries/effect-ui/entry.mjs` (`/vendor/effect-ui.js`)
- **Examples**: `leaf package init PACKAGE --widget TAG` and `packages/` (`lf-options.ts`, `lf-tally.ts`, `lf-board.ts`, `lf-diff.ts`, `timeline.ts`).

## Interface goals

Apply [SOUL.md](../SOUL.md) to widgets, package CSS, and page CSS adding controls or motion:

- **Hold still under aim** (non-user changes move nothing read, pointed at, or typed into);
  **typed words survive** until sent or discarded; **show gesture results before paint**.
- **Controls are few and quiet**: show only evidence and actions needed; omit unrequested
  toolbar toggles (wrap, density, theme, bulk actions — even in a collapsed menu) until asked.
  Reuse Leaf tokens, shared controls, Leaf's thread icon from `icon-paths.js` (not `+`),
  canonical composer (`ComposeThread`/`ThreadSeat`, not a custom popup), and key badges.
- **Pointing reads; pressing acts**: pointer, Tab, and long-press show the same preview without
  moving anything; never gate facts behind hover alone or repeat visible text. Avoid `title`
  (including SVG `<title>`) where previews apply; use `aria-label` or `<figcaption>`.
- **Visual treatment carries meaning**; **motion is brief and orienting**; **scroll regions
  behave like the document** (pass scroll on at edges, keyboard-reachable).

## Packages and declarations

### Layout and commands

Packages are plain browser ES module directories (no build step or npm). `default` is always
active; others apply when selected. Keep single-page code in `page/`; put reusable widgets,
themes, or contracts in a package:

```bash
leaf package init packages/signoff --widget lf-signoff
leaf package check packages/signoff --render
leaf page init --package reading --package packages/signoff PAGE
leaf package install packages/signoff
leaf package list
leaf package run NAME SCRIPT [ARGS]...
```

All files are optional: `registry.json`, `theme.css`, `defaults.css`, `widget-shadow.css`,
`overrides.css`, `chrome.css`, `instructions/<audience>.md` (no top heading; `author.md`'s first
paragraph is `leaf package list`'s description), `widgets/`, `vendor/`, `scripts/` (PEP 723).
`--package` takes a bare name (`[a-z0-9-]+`, installed then bundled) or relative/`~` path (copied
into `<page>/packages/`; absolute paths refused). Packages have no dependencies; registries merge
in order (kernel, `default`, selected; later wins; elements replace whole; `$` maps merge one
level, `null` deletes). Inspect via `leaf page vocabulary PAGE | jq '."$keys"'` and `leaf page
instructions PAGE --use TAG`.

### Declaring a widget

Non-`$` keys in `registry.json` declare `lf-*` tags (selector idioms like `.lf-callout` are
kernel-only; document package classes in `instructions/author.md`). Each needs `description` and
a valid `example`; widget notes go in `instructions`, shared guidance in `instructions/author.md`.

- **Attributes**: `boolean` uses HTML presence; others are strings (`pattern` for numbers). Leaf
  injects `"type": "object"`, `"additionalProperties": false` (on `attributes` and verb
  `detail`), optional `id`, `inputs` binding attrs, and identifier patterns on `id`, `source`,
  `contract` — omit them (`"additionalProperties": true` allowed on wrappers). Global attrs
  (`class`, `style`, `title`, `lang`, `dir`, `aria-*`, `data-*`) are always allowed. Owned child
  tags declare `owners: ["lf-holder"]`; holders declare `content: "members"`.
- **CSS-only vs. upgraded widgets and `verbatim`**:
  - A **drawless / CSS-only widget** has only `registry.json` + CSS — **no `widgets/<tag>.js`**
    and **no `verbatim` key** (comments already quote across un-upgraded elements).
  - An **upgraded widget** adds `widgets/<tag>.js` (auto-loaded). Keys needing a module
    (`verbatim: true`, `verbs`, `shadow`, `draws-preview`, object `visual`, `inputs` with
    `property`) fail `leaf package check` with `needs-module` without one. Set `"verbatim": true`
    only on an upgraded wrapper keeping authored prose in place and putting added UI in generated
    controls without `data-lf-said`.

### Checking before handoff

Run `leaf package check PACKAGE --render` before putting a widget on any page (`leaf page check
PAGE --render` on a page selecting it to test bound data/themes). **Errors block shipping**
(validation, draw failures, runtime errors, output contract violations). **Presentation findings
are advice to weigh**, not a bar to shipping: `example` (missing worked example),
`keeps-first-box` (box shifted on upgrade — set `display` + reserve space in `defaults.css`, or
declare `height` + `.lf-rendered` from a Mount; may stand if size depends purely on bound data),
`grows-with-content` (fixed scrolling height in normal flow — declare `--lf-holds-height: 1`),
and `shows-context-keys` (`contextKeys` without `bindingBadge` — pass element/selector or `null`).

## Widget components and lifecycle

Every upgraded widget that draws is an **Effect UI component** defined with
`defineWidget(tag, component, options)` from `/runtime/effect-widget.js` — never `LeafElement`
and never Lit. Wrap third-party custom elements inside `view` via `Html.customElement` so pages
write only the declared `lf-*` tag.

### Component shape and inputs

- **Props in**: `widgetProps` gives `state` and `kept`. List bound data/output properties in
  `options.properties` (updated without re-running `options.inputs`). `options.inputs(element, {
  get, reread, signal })` reads attrs, `authoredChildren`, and Leaf readers (`readObligations`,
  `readHistory`, `readThreads`, `says`, `named`, `elementById`, `boundFile`) via `get`; bind
  non-atom DOM observers to `signal` calling `reread()`. Return data only (no DOM nodes except
  `element`). Shared Atoms (`PageSearch`, `Clock`) go in `reads`.
- **Pure `init`, `update`, `view`**: read only props, Model, messages, and `h.queries` — never
  DOM nodes, caches, or renderers. Draw the complete widget in `view` (one renderer for mounts,
  messages, and updates). Keep transient interaction in Model; never copy `state` or query results
  into Model.
- **Commands, members, declarations, exhibits**: issue Commands (`RecordAction`, `TakeBack`,
  `Navigate`, `OpenThread`, `ComposeThread`, `ThreadAction`, `ReadFile`, `SaveFile`,
  `FetchFromConnection`, `Generate`, `ShowHeld`, `Announce`) from `update`, or `Command.make` +
  `Renderer.Refs`/`Html.ref`. Expose `{ set?, kept? }` in `options.members` via `reads: { members:
  { owner: Members, optional: true, report } }` (+ `MemberSets()` in `subscriptions` if writable).
  Use `Contribute`, `declare(node, { lfParts })`, `.prop("lfPreview", …)`, and `options.statics`
  (`answered`, `answerWords`). In `[data-lf-exhibit]`, `available` is
  `false`; check `element.matches("[data-lf-exhibit] *")` before wiring inputs.

### Connection and Effect lifetimes

Leaf draws the page as one Effect UI tree, and each widget element in it holds a _seat_: the
widget's component as a child in that tree, drawn from the latest `state`, bound
`properties` and `inputs`. A revision that keeps the element keeps its seat and Model; one
that removes it ends them. An element no tree draws, as in an agent's message or one a
script makes, draws a tree of its own a microtask after it connects, keeps it across DOM
moves, and closes it a microtask after it leaves.

- **No manual subscriptions for `state`, bound `properties`, or `inputs`**: read them via
  `widgetProps`, `options.properties`, and `options.inputs` — no watchers, and nothing stopped or
  recreated on reconnect.
- **Scope native resources to connection lifetime**: register `window` listeners (e.g. `resize`),
  observers, or timers in a **Mount's scope** via `Effect.acquireRelease` or a `Stream` — or via
  `whileConnected(element, start)` outside a Mount (also needed for singleton host registrations
  across revisions, since `whileConnected` cleans up synchronously before replacement).
- **Effect primitives**: `Subscription` for DOM-less sources/guards (`beforeunload`,
  `HoldPresentation()`); `Query` for async derived view data (all inputs in `args`; check
  `waiting`); `Mount` for DOM work (find host via `closestAcross` in `shadow-tree.js`; await
  commit via `afterCommit` in `effect-helpers.js` before reading outside the node in `changes`).
- **Paints, words, revisions, events**: coalesce paints via `frameFor`; use `frame-pass.js`
  instead of raw `requestAnimationFrame`/`ResizeObserver`; skip no-op writes (`keeps.js`); use
  `move`, `setChildLists`, `setRenderedChildren` for nodes your own Mount holds. The view draws in
  a `data-lf-gen="1"` box before the authored children, which the tree draws where the author
  wrote them; to place them yourself, spread `authoredProps` into the props and draw them with
  `authored(h, states)` (all of them) or `outlet(h, element, places, states)` (some, in each of
  several elements), where `states` sets attributes or properties on each child by id and `more`
  adds elements of the view's own among them. A widget whose code moves its authored children
  itself declares `arranges: true`, and gets them as served, replaced whole when a revision
  changes them. A library's own shadow root goes through `shadowStage`, never `attachShadow`.
  Mark speaking words `data-lf-said`, echoes `data-lf-echo`, apparatus via
  `controls.js`/`.lf-ui`. A revision redraws a kept widget in place, and its inputs read again.
  Startup fires `lf-presentation` and `lf-page-interface` (`whileInterfaceConnected`);
  defer heavy work via `afterPresentation`/`whenNear` (check `growthIsSeen` + `pending-task`).
  Dispatch element `lf-` events (`{ bubbles: true, composed: true }`; `lf-announce`/`lf-error` on
  `window` without either): `lf-hold` (from a Mount with a `complete` promise during drag/grab/
  scrub, settled on end/cancel/disconnect so Leaf defers revisions/Undo and keeps nodes under the
  user's hand), `lf-connect` (connect-time sets; automatic in `defineWidget`),
  `lf-commands`, `lf-layout`, `lf-walk`, and `widget-events.js`. Report failures
  by throwing from `options.inputs`, `new ErrorEvent("error")`, or `failSoft` (`failure.js`) —
  `lf-error` is for action refusals.

## State, data, and coordination

### Where a widget keeps its state

Leaf owns persistent and shared state. **Never store user decisions or ratings in `localStorage`,
`sessionStorage`, IndexedDB, cookies, `kept`, module globals, or `fetch`/XHR/WebSocket/`FetchFromConnection`**
— none survive tabs, devices, Undo, or revisions. Use Undo as the boundary: record what Undo
reverses or the agent/other tabs see; keep UI view state in tab state.

- **User choices, ratings, moves, edits** (all tabs/devices, Undo, agent): `verbs` + `RecordAction`
  (or `record.property`).
- **Unsent text** (all tabs/devices until sent): `draft(ctx)` + `wireInput`.
- **Tab-local UI view** (fold, filter, tab): `kept: true` member, `data-lf-open-key` on
  `<details>`, or `views` + `viewsOf(holder)`.
- **External/derived data** (`leaf data set`): `$data.contracts` + `inputs` + `options.properties`.
- **Sibling derived state** (this tab): `outputs` (read-only `options.members` emitting `change`).
- **Bound disk file** (no log/Undo): `ReadFile`, `SaveFile`, `boundFile`.

### Verbs, `state`, obligations, and bound data

Declare recorded changes under `verbs` (keyed `[widget, unit, verb]`, latest non-undone wins;
choices persist across revisions unless marked `restated`).

- **Record kinds**: `value` (default `{ "attr": "…" }`, optional `property` + `event` for auto
  recording without `RecordAction`), `attribute` (`{ "kind": "attribute", "attr": "…" }`, member
  id array), `body` (`{value}`), `position` (`{ "kind": "position", "within": "…" }`, `{unit,
  value, rank}`; compute ranks via `rankAt` in `rank.js`). Recordless verbs declare `detail`
  (optional `unit`, optional `contract` to `$data.contracts`). Modifiers: `decides`, `attention`,
  `unsent`, `creates`, `writer: "agent"` (`leaf page report`, `overruled`).
- **Reading & recording**: draw solely from `h.props.state` (`{action, value, detail, available,
  unavailable, undoable}`; per-part `{units: {[id]: …}}`; position `{value, ranks}`). Record via
  `RecordAction.make({ verb, detail, says?, attempt?|draft? })` (verb fields in `detail`; `state`
  updates synchronously, so pipe to `Command.asNoop`). Undo via `TakeBack.make({ verb, unit? })`
  when `undoable`. Only authored elements with `id` receive `state` and record actions.
- **Obligations (`awaits`) & views (`views`)**: `awaits` puts the widget on On Me (wrap in
  `lf-group`; override with `options.statics.answered(state, element)` and `answerWords` — inspect
  user `action`, never authored defaults). Single-active-member views declare `views: { members:
  "selector" }` (+ `flow`) and switch via `viewsOf(holder)` (`members`, `opening`, `show`,
  `reveals` Stream) rather than toggling `hidden`; never call `views.show` inside `reveals`.
- **Bound data & `drawn`**: declare `$data.contracts` (`records` for unique keys, `resources`
  JMESPath for media URLs) and bind via `inputs: { name: { contract, source?, reference?,
  property } }` + `options.properties` (`content: "data"` with unbound `value` gets its `<pre>`).
  For commentable/navigable projected rows: (1) key each row by stable id (`.key(row.id)`) so DOM
  nodes survive replacements; (2) mark `data-lf-datum="<key>"` and `data-lf-identity="<stable-id>"`
  (optional `data-lf-datum-label`, `data-lf-passage`); (3) mount a `drawn` reporter whose `args`
  hold exact `value` (`Schema.Any` or `Schema.overrideToEquivalence(Equivalence.strictEqual)`) AND
  drawn keys (plus parent keys if moved), dispatching `new CustomEvent("drawn", { detail: {
  [inputProperty]: value } })` on the host after every commit changing either.

### Time readings

- **Relative ages (`"12m ago"`, `"3h ago"`)**: **always draw `<lf-age datetime="…">`** (no import;
  works in shadow trees, updates live, full timestamp on hover). **Never** compute or
  format ages via `Date.now()`, `new Date()`, `performance.now()`, `Clock.atom`,
  `Intl.RelativeTimeFormat`, or timers (`setInterval`, `setTimeout`, `requestAnimationFrame`), and
  never define a custom age element.
- **Other time checks** (staleness, day boundaries): read `Clock` Atom (`/runtime/effect-widget.js`)
  via derived `UiAtom.family` / `Atom.make` in `reads` so redraws fire only when the answer changes.

### Coordination and server commands

- **One owner per recorded answer**: never record another widget's verb directly. Read its value
  via `outputs` (`reference: "for"`, emitting a new object reference on `change`, `composed: true`
  from shadow roots), and ask it to act via `<button commandfor="target" command="--name" value="…">`
  or cancelable `CommandEvent` from an off-DOM button (target owns outcome and records its verb).
- **Navigation & server commands**: declare `refers` and issue `Navigate` (`{ datum, reference,
  success, missing, focus }` or `#id:key`; implement `lfRevealDatum`/`lfElementsFor`/`lfDataDatum`
  on lazy targets). Live-page commands: `ReadFile`, `SaveFile`, `FetchFromConnection` (`leaf
  connection bind`, GET relative path, 1 MiB / 15 s, no redirects), `Generate` (object root, all
  `required`, `additionalProperties: false`, nullable optionals; 64 KiB cap; preview via `mountSample`).

## Reading the page and content helpers

Leaf readers take `get` first (`options.inputs`'s `get`, or `readAtom` from `/runtime/widget-api.js`
outside `inputs`). Read page words via `says(get, element)`, `named(get, element)`, `data-body.js`,
or `phrasing(element)` — never raw `textContent`. Resolve ids/`id:key` across messages/shadow trees
with `elementById(get, address, from)`. Test chrome containment via `closestAcross` on
`".lf-chrome"`; find enclosing scope via `node.closest("[data-lf-views] > *, main")`. Act on
`readObligations`, `readHistory`, and `readThreads` only when `phase === "ready"`. See `widget-api.ts`
for naming, Markdown, code, media, and copy helpers, and `icon-paths.js` for `ACTIONS`.

## Keyboard commands, focus, and input

### Commands and keyboard routes

Never install `keydown` listeners for widget shortcuts, calculate focus/hint visibility yourself,
or renumber choices dynamically from enabled actions. Declare a scope (`{ title, rows, when?,
ready?, escape? }`) via `Contribute({ keys })` on a drawn node (outermost covers whole widget;
inner covers that sub-element), or set `element.lfCommands = scope` and dispatch a bubbling,
composed `lf-commands` (a new object when rows or titles change). Predicates (`when`, `ready`,
`at`) and fields written as functions (`keys`, `control`, `title`) take `get`, and Leaf reruns
one when what it read through `get` moves; `Contribute` follows a `control` or `bindingBadge`
selector through each draw.

- **Rows**: `id`, `title`, `keys` (local, e.g. `["ArrowLeft"]`), optional `contextKeys` (at named
  group/margin/thread, stable when disabled; `m`/`Shift+m` reserved), `decision: true` (needs
  `control`), `when`, `bindingBadge` (`Element`, `null` corner badge, or in `Contribute` a
  selector/`Html.ref`), `control` (`Element`, or in `Contribute` a selector/`Html.ref`),
  `description`, `routes`, `repeat`, `native`, `travels`, `keep`, `recommended`, `commits`.
- **Buttons**: views own `<button>` clicks and `aria-disabled`/`disabled`—Leaf never intercepts
  clicks or rewrites disabled state. Name a button as `control` with no `run`/`runKey`/`message`
  (guarded `click` + `aria-disabled`) so keys click it natively; use `run`/`runKey`/`message` only
  without a button. Refresh `Contribute` or re-dispatch `lf-commands` for state read outside `get`.
- **Precedence, walks & controls**: Leaf leaves typing/editing keys to focused inputs, selects,
  and type-ahead ARIA widgets (`menu`, `tree`, `listbox`, `combobox`, `application`), handles
  disclosures (`details > summary`, `aria-expanded`; `.lf-disclosure-marker`), and routes
  `ThreadSeat` keys to the page. Spread `rowWalk(...)` or dispatch `lf-walk`. Build injected UI
  with `controls.js` (`pressAttributes`, `searchFieldView` + `asSearchField`, `radioGroup`),
  `roving.js`, `time-axis.js`, and `$public-styling.classes`.

### Focus, step landings, and popovers

Never call raw `element.focus()`. Use `HtmlCommand.focus` on an `Html.ref` from `update`, or
`focusDestination(element, cause, options?)` (`"move"`, `"return"`, `"step"`, `"press"` — never
label a return `"move"`). Focusing never scrolls.

- **Step landings (land where the next key acts)**:
  - Stepping along a **tab list or stop row** lands on the newly opened tab/stop (not inside its
    panel) so the next arrow steps again.
  - Stepping through a **pile of cards holding questions** lands on the next card's question
    (answered or unanswered) via `Navigate` to `{ obligation: id }` (`readObligations(get, card).all`),
    or `focusDestination` on the question element/button **after** `viewsOf(holder).show` returns
    (never left on the hidden card, `body`, card wrapper, or Prev/Next buttons). Put pile arrows on the outermost node / host so they still act on the question.
- **Automatic focus hold on `defineWidget` redraws**: around every `state`, bound-input, or
  `options.members` draw, `defineWidget` preserves focus by `data-lf-datum` (keeping the node,
  else that datum, else nearest surviving `data-lf-datum`, else host). Mark rows `data-lf-datum`
  and key them (`.key()` under one parent, or `Component.childMany` across sections/parents so
  controls/carets move intact). **Write NO manual focus-restoration code** (`focusDestination`,
  `.focus()`, nearest-row math, or row tracking) for moves or removals leaving rows. Place focus
  explicitly only when no row remains, or on local message-only draws via `HtmlCommand.focus`.
- **Native popovers and dialogs**: use `<dialog>` (`showModal`/`close`) or `[popover]` (`lf-popover`,
  `popovertarget` or `showPopover({ source })` + `aria-expanded="false"`, `hidePopover()`). Leaf's
  layer stack syncs `aria-expanded` and returns focus on Escape or `popovertarget` toggles; call
  `focusDestination(opener, "return")` on choice or scripted closes.
- **Input & preview helpers**: `data-lf-carry`, `--lf-focus-box` + `data-lf-control-focus-visible`
  (no `:has()`), `retainUserIntent`, `aimedAt`, `onCurrentLocation`, `onPress`, `onPressAway`,
  `onUserInput`, `leaf-text` + `wireInput` + `draft`, `leafEditorView`. Customize previews via
  `.prop("lfPreview", (route) => ...)` (`{ name, keys, detail, list, at, about, excerpt, surface }`,
  `null`, or `false`), dispatch `lf-preview` (`detail: { aim: true }` for new sub-target), clear
  highlights on `lf-preview-ended`, set `"draws-preview": true` for self-drawn previews, and use
  `placePreview` for internal links.

## Scrolling, sizing, and motion

### Bounded boxes, definite height, and container width

- **Bounded boxes (`bound`)**: for fixed-height scrolling logs/feeds, **declare `"bound": "end"`**
  (or `"start"`/`"true"`) in `registry.json` (or `data-bound="end"` on occurrences). Leaf opens
  `"end"` at the bottom before first paint, follows new entries while at the bottom, and stops
  when scrolled up. Size with `max-block-size` or `--lf-bound`; to scroll an inner box, set
  `--lf-bound-box: .inner` on the host (non-inheriting) and `--lf-holds-height: 1` on the
  scroller. **Never** write `scrollTop`, call `scrollTo`/`scrollBy`/`scrollIntoView`, or track
  bottom position in the module for a log.
- **Definite height (`--lf-full-height`)**: when a workspace Layout gives a widget a definite
  height, it sets `--lf-full-height: 1` on the parent. Key filling and independent-column scroll
  rules on `@container style(--lf-full-height: 1)` (outside it, columns grow with content).
  Because `--lf-full-height` **does not inherit** and style queries read the parent, forward it
  (`--lf-full-height: inherit` or an inheriting custom property) through every wrapper to the
  scrolling columns (`defineWidget`'s light-DOM wrapper already forwards it), and set
  `--lf-holds-height: 1` on each scrolling column. **Never** detect height via viewport units
  (`vh`/`dvh`/`svh`/`lvh`), `@media`, JS measurements (`ResizeObserver`, `getBoundingClientRect`,
  `innerHeight`, `clientHeight`), or Layout selectors/checks (`.layout-workspace`, `closest()`,
  `:host-context()`).
- **Widget width (`@container`)**: adapt to the widget's own box wherever placed (column, sidebar
  track, split pane, phone) by making the widget (or an inner box) a size container
  (`container-type: inline-size`) and putting conditional rules on descendants in
  `@container (inline-size < 30rem)`. **Never** switch on viewport width (`@media`, `innerWidth`,
  `matchMedia`), `@container lf-shell`, page/Layout tokens (`--lf-track-beside`, `--lf-wide-page`,
  Layout classes), or JS width measurements.

### Reading regions, sticky headers, motion, and notices

Declare `reading-role: pane` or mark scroll boxes `data-lf-scroll="NAME"` (unique per `id`'d
host; optional `data-lf-scroll-host`). Use `scrollerFor`, `showReadingSubject`, `holdPlace`,
`HoldReading` + `ShowHeld`, `scrollIntoView`, and `box.scrollTo({ top, left, behavior: "instant" })`
(`scroll-range.js`). Sideways scrollers: `.lf-text-scroller` + `overflow: auto hidden`. Sticky
headers: `top: var(--lf-top)`, stack via `--top-outer: var(--lf-top)` on a non-scrolling holder,
set `scroll-margin-top`/`--lf-head-inset`, reset `--lf-top: 0px; --lf-top-covered: 0px;` on
scrollers (`overflow: clip` on cards; `data-lf-root-header` on document headers). Fold content
with `hidden="until-found"` + `beforematch`; never call `history.pushState`. Animate via
`motion(element, keyframes, ms)` or CSS transitions (never `element.animate`; `--lf-motion-ease`,
`--lf-motion-fold`, `backgroundFlash`). Announce via `Announce`/`lf-announce`, refusals via
`lf-error`, SR prefixes via `data-lf-quiet`.

## Threads, visual parts, and margin contributions

- **Widget-local Thread seats (`/runtime/threads.js`)**: import `ThreadSeat` and `ComposeThread`
  (plus `OpenThread`, `ThreadAction`, `PrimaryReader`, `ThreadPart`, `readThreads`) from
  `/runtime/threads.js`. Mount `ThreadSeat({ datum })` (or `ThreadSeat({ hold? })` for whole-widget
  threads) on an empty outlet beside each drawn projected row, and issue
  `ComposeThread.make({ datum })` (checking `readThreads(get, host).commentable`) to open Leaf's
  comment box. **No registry key declares seats** (instances still need `id`). Core retains
  thread/composer/draft identities, rescues editors on unmount, and falls back to the margin for
  filtered/unloaded rows — never hand-build thread/editor DOM or enumerate threads to draw cards.
  Resolved disclosures: `.lf-resolved-threads` / `.lf-resolved-summary` (`--lf-thread-card-min`).
- **Primary reader, visual parts & margin**: mount `PrimaryReader({ ready, release? })` (one per
  page; echo `token` in `ready`) and keyed `ThreadPart({ thread, kind, message? })` on empty
  outlets (`data-annotations="page"` on `body` hides Leaf's overlay margin). Declare `visual: {
  prefixes: ["item:"] }` + `data-lf-part="<id>"`, or `declare(node, { lfParts })` (`read`,
  `reveal`, `label`, `find`, `at`, `focus`) + `lf-layout` (paint SVG hit areas). Pass `margin: {
  subject, kind?, entries, readings? }` to `Contribute` (`represents: true` when entries answer
  the reading); use `presentContributionEntry` and `agentName(get)`.

## Themes, styling, and Leaf's chrome

### Cascade layers, sheets, and tokens

- **Layers**: document order is page `reset`, `lf-reset`, `lf-theme` (`theme.css`), page `base`,
  `lf-base` (`defaults.css`, `widget-shadow.css`, `@layer lf-base`), `lf-layouts`, `lf-overrides`
  (`overrides.css`), `lf-state`, page layers/unlayered. Shadow order is `lf-reset`, `lf-base`,
  `lf-layouts`, `lf-shadow` (`widget-shadow.css` + scoped `theme.css`/`defaults.css` for seated
  threads), `lf-overrides`, `lf-state`. Scope rules (`lf-tag .part`, `:host(lf-tag) .part`); avoid
  `!important`/inline styles; inline local sheets via `@import "./styles/part.css";`. For
  `authored(h)`, use `@scope (lf-tag) to ([data-lf-authored])` and separate selectors (not
  `:is()`/`&` lists). Select themes first (`ui` for sans/controls/code + `.reading-prose`;
  `reading` for prose; none for browser defaults); verify dark scheme in browser (`--render` is
  light-only); use local fonts and `wear` for `mountSample` overrides.
- **Tokens & box contracts**: see `browser/styles/tokens.css` and `$public-styling` (`leaf package
  check` warns on unset properties). Set `--lf-paper`, `--lf-ink`, `--lf-accent` (Leaf derives
  `--lf-card`, `--lf-muted`, `--lf-border`). Keep `--lf-ground` on solid surfaces (`background:
  var(--lf-ground)`; `inherit` when transparent). Use `font` shorthands (`--lf-font-ui`,
  `--lf-font-small`, `--lf-font-widget`), `--lf-sp-1`..`--lf-sp-5`, `--lf-r`, `--lf-measure`,
  `min-inline-size: min(24rem, 100%, 100cqi)`. Box declarations: `--lf-block-frame: 1 | trim`,
  `--lf-holds-edge: 1`, `--lf-drawing: 1`, `--lf-ring-at`/`--lf-wears-ring`/`.lf-ring-overlay`/
  `.lf-ring-frame`. Disable interactive styling in `[data-lf-exhibit]`.

### Leaf's chrome

Leaf's chrome inherits root tokens (`--lf-paper`, `--lf-ink`, `--lf-sans`, `--lf-r`). To restyle
one surface alone, target its public `part` (never private chrome classes):

| Part       | Surface                                             |
| ---------- | --------------------------------------------------- |
| `panel`    | the floating panel at the window's foot             |
| `card`     | a thread card                                       |
| `composer` | the comment box, and the choices a selection offers |

Set tokens on `[part~="panel"|"card"|"composer"]` from any theme/page sheet (redeclare derived
tokens like `--lf-card` beside `--lf-paper` and `--lf-focus-ring` beside `--lf-ok`). Put non-token
rules (`letter-spacing`, `display`) in `chrome.css`: Leaf nests them inside `.lf-chrome` above its
own rules (`&` for outer selectors like `html.dark & [part~="panel"]`; `@scope` is refused and
`@layer` loses). `ThreadSeat` threads stand outside chrome.

## Widgets that also run off Leaf

A widget that also runs on a plain HTML host imports **only** `/runtime/portable-api.js`,
`/runtime/effect-widget.js`, `/runtime/threads.js`, `/runtime/lib/*`, and `/vendor/*` (never static
or dynamic imports of `/runtime/widget-api.js`, never Lit). The host serves `/runtime/` and
`/vendor/` (from `leaf --root`) and links `portable.css`.

Because `says()`, `named()`, and `motion()` are not portable, omit them on Leaf too:

- **Never read an authored element's whole `textContent`/`innerText` or clone all its nodes** (on
  Leaf it can hold `data-lf-gen` words Leaf wrote; making an authored paragraph `role="button"`
  fails too). Read words from an attr, `data-body.js`/bound input, or skip `[data-lf-gen]`.
- **Animate in CSS** with `transition`/`animation` under `@media (prefers-reduced-motion: no-preference)`
  — never `element.animate` or `motion()`.
- Off Leaf, `state` is `undefined`, `kept` is empty, Commands/Mounts no-op, and no keys/previews
  bind; wire buttons with `click` + `aria-disabled` (`control`, no `run` in `lfCommands`). Zero-import
  custom elements dispatch bubbling, composed `lf-action` (`{ verb, detail, says?, attempt? }`) and
  `lf-undo` (`{ verb, unit? }`) in place of `RecordAction`/`TakeBack` (plus `lf-connect` on connect);
  off Leaf those events no-op.
