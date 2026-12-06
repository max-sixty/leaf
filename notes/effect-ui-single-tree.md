# Single-tree Effect UI architecture

Status: Approved specification (2026-12-05; not yet built). Target runtime: Effect 4.2.0 (`package.json`, currently bundled unpatched in `build/vendor.mjs`).

Goal: ordinary widget and feature code in Leaf's browser runtime reads like a normal Effect UI application. Every departure sits in a boundary Section B lists, or is an upstream fix Section A tracks.

Today, Leaf mounts each widget as a separate Effect UI root inside a browser-parsed custom element, bridged to the authored document by `browser/runtime/host/element-integration.ts`, `browser/runtime/effect-widget.ts`, `browser/runtime/prepaint.ts`, and `browser/runtime/features/version-patch.ts`. That bridge exists to keep two guarantees Leaf makes today: painting authored HTML before JavaScript loads, and allowing page `<script>` tags to mutate any DOM node or drive widgets through element properties and `CustomEvent`s.

This specification replaces that bridge with one Effect UI tree mounted inside `<body>` that owns both authored markup and widgets, while keeping arbitrary author HTML, author CSS, and widgets that wrap author HTML. It trades away those two guarantees:

- Authored body content renders after the runtime boots rather than from server-streamed `<body>` HTML.
- Page scripts outside undeclared custom elements read, listen, and act as a user can, without mutating authored or drawn DOM. Scripts that draw either define a declared widget module via `defineWidget` or define an undeclared custom element via `customElements.define`.

## Scope and deferrals

- **Server and static HTML for live URLs.** Python stays the local server. Moving to a JavaScript backend, or generating build-time static HTML / SSR for `leaf.page` and `docs/` in `dev/leaf_dev/commands/site/_build.py`, is deferred to a later decision.
- **Chrome and legacy runtime owners.** Consolidating the `mountChrome` roots (`browser/runtime/panel/floating-panel.ts`, `browser/runtime/records/thread/thread-card.ts`, `browser/runtime/records/thread/transcript.ts`, `browser/runtime/panel/page-map-dialog.ts`, `browser/runtime/panel/page-keys/command-reference.ts`, `browser/runtime/panel/page-inspection.ts`, `browser/runtime/annotations/preview.ts`, `browser/runtime/annotations/composing/input.ts`) and retiring legacy runtime adapters (`AtomRead`, `browser/runtime/state/kept.ts`, `regionPresenter`, `browser/runtime/dom/focus.ts`, `browser/runtime/dom/keyboard/`) are tracked as a separate Phase 4 follow-up. Thread messages still move onto `AuthoredTree` inside `transcript.ts`'s existing root in Phase 2 so Phase 3 can delete the custom-element bridge cleanly.
- **Relationship to PR #8463.** This plan stands whether or not [PR #8463](https://github.com/max-sixty/leaf/pull/8463) merges. If `#8463` is used as reference, its data-to-data source matcher and light-DOM CSS for `lf-diff` are worth reusing, while its boot handoff, script interception, custom-element seats, outlets, and `Members` protocol are deleted.

## Delivery, parsing, and root mount

### Delivery via `<template id="lf-source">` and `setHTMLUnsafe`

Authored HTML stays the stored page format, and `src/leaf/serving/revision_delivery.py` keeps splicing authored bytes rather than adding a Python AST serializer.

- **Initial delivery:** the server emits a literal `<head>` (title, canonical URL, description, Open Graph / Twitter metadata, stylesheets, fonts, import map) and the delivered `<body>` (carrying authored `<body>` attributes) whose single child is `<template id="lf-source">...</template>` wrapping the authored body markup. Delivery moves every authored `<script>` (from both `<head>` and `<body>`) into `<template id="lf-source">` so no page script runs before the body mounts. Delivery keeps its existing `compose_document(runtime=None)` path intact for `--runtime` offline export's painted outer HTML fallback (`src/leaf/pages/exporting.py`).
- **Browser parsing:** boot walks `<template id="lf-source">.content` into `Source` and removes the `<template>` node before mounting. Live revisions, agent thread messages, user messages, and `lf-draft` parse HTML fragments with `Element.setHTMLUnsafe` on a detached element. (In pre-spec probes across Chromium 159, Firefox 159, and WebKit 27.2, `<template>` parsing and detached `Element.setHTMLUnsafe` both preserve `<noscript>` contents as text, attach declarative shadow roots, preserve MathML namespaces, and execute no scripts, whereas `DOMParser` and `Document.parseHTMLUnsafe` parse `<noscript>` as live elements and leave declarative shadow markup inert.)
- **Widget preload and link discovery:** `widgetImports` (`browser/runtime/state/widget-imports.ts`) ignores inert `<template>` contents on a document, so both Worker preload discovery (`worker/bundle-runtime.mjs`) and browser loading (`browser/runtime/records/widget-loader.ts`) pass `template#lf-source.content` (a `DocumentFragment`, already an accepted `Scope`) to `widgetImports`. `check_links` (`dev/leaf_dev/commands/site/_build.py`) uses Python's `HTMLParser`, which already reads inside `<template>`.
- **Registry marks:** `AuthoredTree` computes and applies declared registry marks (`data-lf-flow`, `data-lf-reach`, `data-lf-panes`, `data-lf-space`, `data-lf-reading-role`, `role`, `aria-label`) from `Source` and the composed registry for both page content and agent messages, retiring `browser/runtime/records/declared-words.ts`. Server-side `mark_declared` (`revision_delivery.py`) stays for `compose_document(runtime=None)`'s no-JS offline fallback; both painters share a cross-runtime test-case file (`browser/runtime/AGENTS.md`, "Facts both runtimes know") so they cannot drift.
- **Logical resource identity:** `DeliveryAddress` rewrites relative URLs as `root + quote(unquote(path))` (`revision_delivery.py:495–516`). The `Source` walker recovers each logical path by stripping the revision's `asset_root` (or `page_root` for media), exposed by delivery to the runtime, and unquoting.
- **Head, body-attribute, and script changes on revision:** script, registry, or `<body>`-attribute changes reload the document (`src/leaf/source/revision_artifact.py`). Changes to head `<style>`, `<link>`, `<title>`, and `<meta>` continue updating in place via `activateHead` (moved from `version-patch.ts` into `browser/runtime/features/version.ts`) so agent restyles do not blank the page or drop module state.

### Single root mounted into `<body>`

Boot mounts one Effect UI tree directly into the delivered `<body>` once `<template id="lf-source">` is removed. `browser/leaf.ts` keeps appending `<div class="lf-chrome">` after `<body>` (`browser/runtime/base/chrome.ts`), preserving `HEAD, BODY, DIV`, `body` element identity, `body > :last-child` selectors, Leaf's stacking ladder, and annotation-before-foreground CSS anchor order without needing `head: false` or a shell-body swap. Phase 0 verifies that mounting directly into `<body>` introduces no wrapper node around `<body>`'s direct children.

```text
Delivery -> literal <head>, <body> holding <template id="lf-source"> (body + all authored <script>s)
                               |
                               v  walked into Source (Equal.byReference)
Root mounted in <body>
  `- AuthoredTree(source)
       |- plain HTML / SVG / MathML elements
       |- declared tag with widget module -> Seat(tag, node)
       |    |- cached Component.lazy(tag, () => import(widgetUrl(tag)).then((m) => m.default))
       |    |    `- fallback: authored children + registry marks (Initial), or Leaf failure box (Failure)
       |    |- collects widget output -> writes Output(id)
       |    |- renders Component(props) -> drawSource(h, child, overrides)
       |    `- ThreadCards(datum) inline inside widget views
       |- declared tag with no module -> ordinary element + registry marks
       |- <lf-age> -> built-in shadow formatting element (unchanged)
       |- undeclared hyphenated tag -> opaque atomic subtree (Mount calls setHTMLUnsafe once, never diffed)
       `- authored <script> -> not drawn; runner inserts fresh scripts into <head> after first commit (async = false)

<div class="lf-chrome"> sibling after <body> (consolidated in Phase 4)
```

`Source` nodes are marked with `Equal.byReference` (`effect/src/Equal.ts:516`) so Effect UI's `Equal.equals` compares unchanged subtrees in `O(1)` rather than deep-walking props.

Element dispatch in `AuthoredTree`:

- **Declared tag with a widget module:** rendered through `Seat`, which keeps one cached `Component.lazy(tag, () => import(widgetUrl(tag)).then((module) => module.default))` per tag (`effect/src/ui/Component.ts:6722`). Its child `fallback` (`Component.ts:1626–1627, 6537–6541`) draws the authored children with their registry marks while the module loads (`Initial`), and draws Leaf's failure box beside those authored children if the load or component fails (`Failure`), preserving today's visible failure behavior (`effect-widget.ts:393–401`).
- **Declared tag with no module** (module-less structural tags such as `lf-group`, `lf-tab`, `lf-pane`, `lf-note`, `lf-column`, `lf-old`, `lf-new`, `lf-lane`, `lf-run`, `lf-event`, `lf-num`): rendered as an ordinary element with its registry marks and `AuthoredTree` children.
- **`lf-age` (`browser/runtime/age.ts`):** remains a self-contained shadow custom element subscribing to `clockAtom`, so authored prose and widget views (`h.el("lf-age")`) render it without imports and keep the authored timestamp in the light DOM for passage quoting.
- **Undeclared hyphenated tag** (any custom element tag absent from the composed registry, excluding `lf-age`): rendered as an opaque atomic subtree. After Effect UI draws the empty host element, a `Mount` calls `element.setHTMLUnsafe(innerMarkup)` once (attaching declarative shadow roots; as with parser-created custom elements, `connectedCallback` may run before children arrive), and Effect UI never diffs inside it. Page code that draws into an undeclared custom element defines it via `customElements.define`, so `connectedCallback` redraws when a revision replaces the element; async drawing dispatches `pending-task` for readiness.
- **Authored `<script>` tags:** `AuthoredTree` draws none of them (inserting a `<script>` via `h.el` executes it during render). Delivery keeps converting inline classic scripts to `data:` URLs (`revision_delivery.py:301–312`) so every classic script carries a `src`. After first commit, the script runner inserts fresh `<script>` elements into `<head>` in document order with `async = false` (leaving `<body>` free of foreign nodes so Effect UI's tree and `body > :last-child` stay clean).

## State, widget composition, and data sharing

### `Seat` and `UiAtom.family` stores

Every widget with a module renders through one shared `Seat` component backed by `UiAtom.family` stores:

- `WidgetState(id)`: current log + authored state reading for widget `id` from `applicationState`.
- `Kept({ id, name })`: tab-scoped kept state over `browser/runtime/state/tab-store.ts`, updated via `$.run(Kept.set({ id, name }, value))` (`effect/src/ui/UiAtom.ts:334`).
- `Output(id)`: published widget outputs. Each `Seat` is the owner its single widget reports to (`shares ... collects`), so `collect` runs only for that one widget per report and `Seat` writes the value into `Output(id)`. Per-`Seat` owners require the upstream `sharedRun` owner index (Section A) as a Phase 1 prerequisite before Phase 2, because unpatched `above()` scans every owner in the tree on each bind and `$.send`.
- `Views(id)`: atom-backed owner replacing `prepaint.ts`'s `window.lfViews` for `browser/runtime/records/views.ts` (`lf-tabs`, `lf-deck`, `lf-parts`, `lf-trace-compare`), tracking active member, address entry, and saved reading place per view.

`Seat` passes plain props to the widget component: `id`, `attrs`, `children: readonly SourceNode[]`, `state` (from `WidgetState(id)`), `kept` (for this widget's declared kept keys from `Kept`), `views` (when the tag declares `views`), `exhibit` and `surface: "page" | "message"` (from `Source` ancestry and tree context), and resolved `inputs` bindings (both static `source="..."` data files and cross-widget `reference` bindings read from `Output(producerId)`, validated against the declared contract by `Seat`). Each widget's view draws its own host element so author CSS, Invoker `command` events, and Leaf's passage/geometry readers still match the tag.

### Unified `defineWidget` API

`defineWidget(tag, Component, options)` is the sole widget registration API for package widgets, page-local widgets, and portable plain-page usage:

- **On a Leaf page:** every widget — bundled, packaged, or page-local — declares its tag in `registry.json` and ships its module at `widgets/<tag>.js` (already supported for pages by `skills/leaf/references/page-behavior.md:84–86`). Each widget module exports the return value of `defineWidget(tag, Component, options)` as `default`, which returns `Component` and registers `options` (`answerWords`, `answered`) in Leaf's widget descriptor table for `tag`. Calling `defineWidget` for a tag absent from the composed registry reports an `error` that `page check --render` shows. `Seat` loads the module through its cached `Component.lazy(tag, () => import(widgetUrl(tag)).then((module) => module.default))`, eliminating any reactive registry atom or script-order dependency. `browser/runtime/records/obligations/answer.ts` reads `answerWords` and `answered` from that descriptor table over `(source, state)` instead of `customElements.get(tag)`.
- **On a plain non-Leaf HTML page (portable mode):** when no Leaf root is present, `defineWidget` registers a thin custom-element wrapper (`customElements.define`) that parses the element's authored children into `Source` and mounts `Component` with Leaf services as no-ops (stock Effect UI's `defineElement` clears container children on mount).
- **Removed from `effect-widget.ts` and `threads.ts`:** `inputs(element)`, `members`, `MemberSets`, `properties`, `shadow`, `statics.lfPatch`, `Outlet`, `HoldAuthored`, `authored()`, `stateChild`, and `ThreadSeat`.

### Authored children, sharing, and Leaf ↔ widget channels

Widgets place and decorate authored children anywhere in their view with `drawSource(h, node, { attrs, props, on })`, replacing `Outlet`, `authored()`, `HoldAuthored`, `stateChild`, and child-rehoming `MutationObserver`s.

Cross-widget communication uses four routes:

| Need                              | Mechanism                                                                  | Examples                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared state in a subtree         | Effect UI `shares` / `reads` / `$.send` / `collects`                       | `lf-playground` sharing `{ values, instruction }` with `receives: ["SetValues", "SetInstruction", "DeclaredSlices"]`; `lf-tabs` / `lf-parts` / `lf-deck` sharing `{ visible }`; `lf-trace-compare` controlling child `lf-trace` via props + `onEmit`; `lf-sample` reporting `focusedContent` up to `lf-playground`; `lf-motion` sharing `Clock`; page-authored shared-data containers placed higher in the tree |
| Reference by `id` across subtrees | Widget reports to its `Seat` -> `Output(id)` -> consumer `Seat` prop       | `lf-diff` reading `afterText` from `lf-draft`; `lf-card` reading `choice` via `shows` from `lf-options`; `lf-file-tree` reading `files` from `lf-file-editor`; `lf-merge-steps` reading `frame` from `lf-merge-film`                                                                                                                                                                                            |
| Static page data file binding     | `registry.json` `inputs` (`source="..."`) -> `Seat` prop                   | `lf-pr-brief`, `lf-trace`, `lf-file-tree`                                                                                                                                                                                                                                                                                                                                                                       |
| Imperative action across siblings | Platform DOM Invoker `command` events (`commandfor`, `command="--choose"`) | `lf-board` triggering `lf-options` via `AskOwner`; author buttons invoking widget commands                                                                                                                                                                                                                                                                                                                      |

Every existing runtime ↔ widget channel has one explicit owner:

| Current channel (`main`)                                                                                       | Owner under single-tree Effect UI                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lf-layout` (12 widgets)                                                                                       | Emitted automatically by `Seat` around draws started by `WidgetState`, `Output`, or input changes (Section B), or by a widget `Mount` after third-party library layout                                                                          |
| `keepAcross` focus hold by `data-lf-datum` (`effect-widget.ts:362–375`)                                        | Held automatically by `Seat` around draws started by `WidgetState`, `Output`, or input changes (Section B), preserving `packages/AGENTS.md`'s rule that widgets write nothing for focus                                                         |
| `drawn` provenance (`CustomEvent("drawn")`)                                                                    | Stays a DOM event dispatched on the drawn host from a `Mount` or `Command` once async/library rendering completes                                                                                                                               |
| `PendingTaskEvent` (`pending-task`)                                                                            | Stays a DOM event dispatched on the host by async `Mount`s and async undeclared custom elements for `pageReadiness`; upgrade and prop-owe `PendingTaskEvent`s in `effect-widget.ts` are deleted                                                 |
| `lf-hold`                                                                                                      | Stays a DOM event dispatched on the host element to defer revisions during active gestures (such as drags)                                                                                                                                      |
| `lf-commands`                                                                                                  | Replaced by the `Contribute` Mount factory (registers keyboard scopes and margin entries via `Seat` host ref)                                                                                                                                   |
| `lf-announce`                                                                                                  | Replaced by the `Announce` Command service provided by `Seat`                                                                                                                                                                                   |
| `lf-preview` / `lf-preview-ended`                                                                              | `lfPreview` declared via the `declare` Mount factory; `lf-preview` and `lf-preview-ended` stay DOM events on the drawn host                                                                                                                     |
| `lf-walk`                                                                                                      | Stays a DOM event on the drawn host, heard by `records/walk-position.ts`                                                                                                                                                                        |
| `lf-page-interface`                                                                                            | Retired for widgets (widgets receive revised `Source` and props reactively from `AuthoredTree` / `Seat`); kept for page scripts that re-attach listeners after revisions (`skills/leaf/references/page-behavior.md:47–51`)                      |
| `declare`, `Contribute`, `HoldReading`, `HoldPresentation` (`effect-widget.ts:604–618, 1507–1535`)             | Mount factories bound to the widget's drawn host via `Seat` context / `Html.ref` (`effect/src/ui/html/Html.ts:2226`) instead of walking the `elementOf` WeakMap                                                                                 |
| `Announce`, `Navigate`, `RecordAction`                                                                         | Command services provided by `Seat`                                                                                                                                                                                                             |
| Element-taking readers in `widget-api.ts` (`readObligations`, `elementById`, `says`, `named`, `titledElement`) | Replaced by `Source`- and `id`-based readers (`sourceById`, updated `nameOf` and `readObligations` — approved 2026-12-05); DOM-geometry readers (`growthIsSeen`, `holdPlace`, `scrollerFor`) stay strictly inside `Mount` scopes and `Command`s |

### Registry key semantics

- `inputs.*.property`: names the prop key `Seat` passes to the Effect UI component (not an element JS property). `require_module` (`src/leaf/source/registry/contract.py:850–870`) already checks for the module file; only its comment changes.
- `inputs.*.reference`: names the authored attribute holding the producer id (`for`, `shows`, etc.); `Seat` reads `Output(producerId)`.
- `outputs`: declares the output contract names a widget reports to its `Seat` (no element property or synthetic `change` event).
- `content: data`: `Seat` extracts the authored `<pre>` text and passes it as the `value` prop (`lf-chart`, `lf-code`, `lf-diagram`, `lf-diff`, `lf-text-document`).
- `content: markdown`: `AuthoredTree` / widget draws Markdown from `Source` rather than painting in place via `records/page-markdown.ts:95` or `mark_declared` prepaint.
- `shadow`: retained strictly to tell passage reading to enter a third-party library's shadow root inside a `Mount` (such as Pierre Trees in `lf-file-tree`).

### Revisions, thread messages, and Leaf's own DOM writes

- **Revision matching and continuity.** `reviseSource` matches incoming `Source` against the previous `Source` by compatible authored `id` and tag, reuses unchanged subtree references (`Equal.byReference`), and aligns unnamed siblings in place. Native inputs stay uncontrolled unless Leaf owns their value. Existing continuity owners keep their jobs after first commit: `browser/runtime/features/version.ts` (activation, `activateHead`, and IME/composer deferral), `browser/runtime/features/version-continuity.ts` (`installArrival`, `landFragment`, `captureHandoff`, `captureView`, `restoreView`), `browser/runtime/records/carry.ts` (fresh-document reload path only, sharing the id-and-tag matching rule with `reviseSource`), `browser/runtime/records/document-arrival.ts`, and `browser/runtime/readings/user-place.ts`. `browser/runtime/features/version-patch.ts` is deleted.
- **Thread messages and `ThreadCards` (Phase 2).** Agent messages parse via detached `setHTMLUnsafe` into `Source` and render through `AuthoredTree` inside `transcript.ts`'s existing root, retiring `transcript.ts`'s imperative `Words` mount. User messages and `lf-draft` parse synchronously in the gesture's task. Widget ids in messages are scoped by message for `Kept` and `Output`, and `browser/runtime/records/thread/messages.ts` retains its single-owner projection rule so a thread shown in panel, margin, and page simultaneously mounts only one live editor. `ThreadSeat` becomes a `ThreadCards(h, { datum })` child component placed inside widget views (`lf-diff`, `lf-atlas-task`), with composer words and caret verified on `records/draft-delivery.js` in Phase 0.
- **Leaf's own writes into authored nodes.** Leaf's marks on authored nodes (`browser/runtime/features/version-comparison.ts`, `browser/runtime/dom/focus-paint.ts`, `browser/runtime/annotations/anchor-paint.ts`, `browser/runtime/dom/widget-elements.ts`) are `data-lf-*` attributes, classes `AuthoredTree` does not draw, browser-owned `open` / `hidden="until-found"`, or CSS highlights. Each writer re-marks after a draw replaces its node (and after an authored `class` revision replaces the element's `class` attribute).
- **Readiness (`pageReadiness` and `data-lf-upgraded`).** Replaces the custom-element `upgraded` stage (`browser/runtime/bootstrap.ts:204`, `src/leaf/pages/render_checks.py:378`): readiness settles once the single root commits its first draw, declared widget modules for rendered tags have loaded and committed **or failed**, and any `HoldPresentation` or `pending-task` scopes have resolved.

## Author constraints and removed features

### Page authors

- **P1. No pre-JS body paint.** Body markup renders after the runtime boots. Replaces `browser/AGENTS.md` ("Readable content comes before activation") and `browser/runtime/AGENTS.md:132–134`.
- **P2. No DOM mutation outside undeclared custom elements.** Page scripts may read DOM, measure geometry, listen to events, and perform user-level acts (focus, click, fullscreen, media playback), but must not add, remove, move, restyle, or rewrite authored or drawn nodes outside an undeclared custom element. In Phase 3, `page check --render` compares the settled DOM against what `AuthoredTree` drew (`Source` plus Leaf's marks) and reports any difference outside undeclared custom elements.
- **P3. Two ways for page code to draw.**
  - A declared page widget: declare the tag in `page/registry.json` and export `defineWidget(tag, Component, options)` as `default` from `page/widgets/<tag>.js`, so `Seat` loads it via `Component.lazy` and composes it with Leaf shares, state, passages, and revisions.
  - An **undeclared custom element** (any hyphenated tag absent from the composed registry, e.g. `<my-canvas>`): defined via `customElements.define` so `connectedCallback` draws into its subtree initially and again after any revision replacement. After Effect UI draws the element, a `Mount` calls `element.setHTMLUnsafe(innerMarkup)` once and never diffs inside it; async drawing dispatches `pending-task`. Passage anchors inside it resolve only by visible words and do not survive replacement.
- **P4. No imperative widget API.** Page scripts do not set widget properties (`values =`, `instruction =`, `threadTarget =`, `renderFrame =`), listen for synthetic widget `change` events, or call `customElements.whenDefined`. Use ancestor shares, declared `inputs`, or HTML attributes.
- **P5. Post-mount navigation and restoration belong to Leaf.** Because body content mounts after document load, native `:target`, scroll restoration, and browser form restoration do not fire on initial load. `version-continuity.ts` (`landFragment`, `installArrival`) handles fragments and reading position; `records/history.ts` writes authored control values with the entry record at `beforeunload` and when the page is hidden (matching how it already persists entry records, since Firefox drops `pagehide` writes on reload) so user-initiated reloads and Back/Forward restore typed form values.

### Widget authors

- **W1. Pure props, `reads`, and `report`.** No `inputs(element)` hook, and no host/document reads in `init`, `update`, or `view`. Geometry measurements and third-party libraries run inside `Mount.makeStream`.
- **W2. Writes stay inside the widget's own view.** A widget never mutates sibling or ancestor elements. `lf-toc` links authored heading ids with `href` and scrolls to un-ided headings via a Command; delivery writes no heading ids. `lf-dial` (`packages/detail/widgets/dial.ts:567–645`) folds governed sections nested inside `<lf-dial>` via `drawSource` with `hidden="until-found"`, replacing sibling mutation without adding a core fold primitive.
- **W3. No imperative surface.** No settable members, reflected JS property protocol, or page-facing `CustomEvent`s.
- **W4. Third-party libraries run inside `Mount.makeStream`.** CodeMirror, Observable Plot, Pele, Viewer.js, Pierre Trees, and `<iframe>` hosts stay in `Mount` scopes. A library owning its own shadow root (Pierre Trees in `lf-file-tree`) cannot seat `ThreadCards` inside that shadow root.
- **W5. No `shadow: true` on widgets.** Widgets draw into the single document tree and isolate styles via cascade layers and `lf-` prefixes (`lf-diff` uses light-DOM CSS; `lf-file-tree`'s shadow root belongs to Pierre inside a `Mount`).
- **W6. No `:defined` or `:not(:defined)` rules.** Enforced by a new ESLint rule `leaf-css/no-defined-pseudo` in `.config/eslint-css-rules.mjs` (covering all package stylesheets and `examples/command-hub.page/theme.css`), and Phase 3 deletes the `:defined` rewrite in `src/leaf/pages/static-export.js:37–41, 108–112, 281–289`.

### Removed features (`AGENTS.md`, "Taking a feature away")

| Removed capability                                                                                   | Who loses it                                                                                                             | Replacement                                                                                                                                            | Status                |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| Pre-JS authored body paint on live URLs (`browser/AGENTS.md:128`)                                    | Visitors with JS disabled, non-JS crawlers, view-source readers, broken-JS loads on `leaf.page` / `docs/`                | Literal `<head>` metadata + default static export + `--runtime` offline export's outer HTML fallback; build-time static HTML / SSR deferred to Phase 4 | Approved (2026-12-05) |
| Arbitrary DOM-mutating page scripts (`skills/leaf/references/page-behavior.md:27–29`)                | Page authors writing inline DOM mutations outside custom elements                                                        | Declared `page/widgets/<tag>.js` (`defineWidget`) or an undeclared custom element (`P3`)                                                               | Approved (2026-12-05) |
| Imperative widget property API and `whenDefined` (`browser/runtime/effect-widget.ts:84–90`, `P4`)    | Page scripts setting `.values`, `.instruction`, `.threadTarget`, `.renderFrame`, or listening for widget `change` events | Ancestor `shares` / `receives`, declared `inputs`, or HTML attributes                                                                                  | Approved (2026-12-05) |
| Zero-import custom-element widgets dispatching `lf-action` / `lf-undo` (`extending-leaf.md:411–414`) | Package authors writing non-Effect custom elements wired to Leaf's event log                                             | `defineWidget` with an Effect UI component (wrapping imperative DOM in `Mount.makeStream` if needed)                                                   | Approved (2026-12-05) |
| `whileInterfaceConnected` (`page-behavior.md:66`, `widget-api.ts:96`)                                | Page scripts keying teardown to custom-element connection lifecycle                                                      | `Mount.makeStream` scope inside `defineWidget` or `disconnectedCallback` on an undeclared custom element                                               | Approved (2026-12-05) |
| `lf-dial` sibling folding without nesting (`W2`)                                                     | Page authors placing `<lf-dial>` as a sibling of the headings it folds                                                   | Nest governed content inside `<lf-dial>`                                                                                                               | Approved (2026-12-05) |

### Surfaces preserved

- **Default static export (`src/leaf/pages/exporting.py`, `static-export.js`):** preserved. Playwright waits for `pageReadiness` before serializing the DOM. Async undeclared custom elements dispatch `pending-task` so static export waits for them.
- **`--runtime` offline export (`exporting.py:468–488`):** preserved. Delivery keeps `compose_document(runtime=None)` for the painted outer HTML file (tested with JS off in `tests/browser/test_render_export.py:284, 524`) while the interactive inner package runs the single-tree runtime.
- **Portable widgets on plain HTML pages (`tests/smoke/test_plain_page.py`):** preserved via `defineWidget`'s plain-page custom-element fallback.

### Widget and scripted-page migration inventory

Phases 2 and 3 track migration completeness against the live grep matrix of every widget, script, and instruction in the tree:

```bash
rg -l "(defineWidget|customElements\.define)" browser/ packages/ examples/ docs/
rg -l "<script\b" examples/ docs/
rg -n 'threadTarget|renderFrame|whenDefined|whileInterfaceConnected|MemberSets|inputs\(' skills packages docs src/leaf/pages
```

Widgets and scripts with non-mechanical design work to settle up front:

- **`lf-options` / `lf-option` (`lf-options-addition`, `lf-options-settled`):** `lf-option` becomes a view function; `drawSource` sets `selected` and `hidden="until-found"`. Because `lf-option.ts:9–15` currently passes its element prop only for `markKeys` until `dom/keyboard/` moves onto atoms, Phase 2 reads the rendered mark host via `Html.ref` / `Mount` inside `markKeys` instead of an element prop. `answerWords`/`answered` operate on `(source, state)`.
- **`lf-playground` / `lf-playground-output`:** replaces five `Outlet` mounts with `drawSource`, exposes `{ values, instruction }` via `shares` with `receives: ["SetValues", "SetInstruction", "DeclaredSlices"]`, and drops the empty `lf-playground-output` custom element. `examples/alert-thresholds.html`, `code-comparison.html`, `data-explorer.html`, `notification-playground.html`, and `shadow-scale.html` move their page-local components to `page/widgets/<tag>.js` (declared in `page/registry.json`) and communicate through that share.
- **`lf-board` / `lf-card`:** `Component.childMany` moves keyed cards across columns (`dom.ts:974–988` already uses `moveBefore`; Phase 0 verifies whether focus survives cross-column drops or needs `HtmlCommand.focus` on the grip). `Seat` resolves each card's `shows` binding from `Output(id)`.
- **`lf-sample` and `examples/developer/{feature-gallery,thread-panel-gallery}.html`:** `threadTarget` becomes a `thread-target` attribute (click-driven switches in `feature-gallery` move into a declared page widget updating that attribute/prop); playground handshake uses `shares`/`collects`; restarts change component key; iframe stays in `Mount`.
- **`lf-diff`, `lf-file-tree`, `lf-file-editor`, `lf-worktree`, `lf-worktree-diffs`, `lf-prose-diff`, `lf-call-diff`:** `lf-diff` renders in light DOM with `drawSource` for notes and `ThreadCards(h, { datum })`; `lf-file-tree` keeps Pierre's shadow root inside a `Mount` and receives host `id` via props; `lf-worktree` replaces `authored()` with `drawSource`; `lf-file-editor` reports `files`/`text` and stores `drafts` in `Kept`.
- **`lf-tabs`, `lf-parts`, `lf-deck`, `lf-trace`, `lf-trace-compare`:** read `Views(id)` from `Seat` (replacing `window.lfViews`); share `{ visible }` to panel descendants; `lf-trace-compare` passes controlled props + `onEmit` to child traces instead of `MemberSets`.
- **`lf-toc`, `lf-dial`, `lf-motion`, `lf-suggestion`, `lf-code`, `lf-chart`, `lf-draft`, `lf-verdict`, `lf-timeline`, `lf-gloss`, `lf-tally`, `lf-shot`, `lf-text-document`, `lf-diagram`:** `lf-toc` drops heading mutation (W2); `lf-dial` nests governed sections inside `<lf-dial>` and draws them via `drawSource` (W2); `lf-motion` shares `Clock` (replacing `renderFrame` in `examples/developer/motion.html`); `lf-suggestion` (`browser/widgets/lf-suggestion.ts`) moves from `element-integration.ts` onto `defineWidget` using `drawSource` + a `Mount` for margin contributions and highlight ranges; `lf-code` replaces `Outlet` with `drawSource`.
- **Page-packaged widgets and helper scripts (`examples/**/*.page/widgets/*.js`, `docs/verdict/widgets/lf-verdict.js`, `generated-sample.js`):** audited against the grep matrix above (removing shadow roots, `ThreadSeat`, `properties`, and inter-widget custom events in favor of `defineWidget`, `ThreadCards`, `Seat` bindings, and `shares`).

## Non-idiomatic boundaries, upstream patches, and remaining debt

### A. Upstream Effect UI 4.2 bugs and omissions

On `main`, `build/vendor.mjs` applies no patches to Effect. Each item below is a stock Effect 4.2.0 defect or limitation. Validate each fix locally first (through `build/vendor.mjs` seams or a vendored fork) so we confirm the design in real use before opening upstream PRs to `Effect-TS/effect`, and delete each local patch once upstream ships it.

| Upstream location (Effect 4.2.0)                                                                                                                    | Behavior                                                                                                                                                                                                                           | Disposition                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/ui/internal/sharedRun.ts:108`                                                                                                                  | `above()` linearly scans `sharedOf(inst.tree).owners` on each bind (mount, rebind, slot draw, `$.send` at `:417`), making boot `O(readers × owners)` and making every `$.send` scan every `Seat`.                                  | **Hard Phase 1 prerequisite before Phase 2:** path-indexed owner lookup, validated locally first and upstreamed once confirmed.                                                                  |
| `src/ui/internal/kernel.ts:875`                                                                                                                     | `renderAbove()` linearly scans the current flush's `dirty` array for slotted ancestors.                                                                                                                                            | Upstream ancestor index; measure independently of `sharedRun` in Phase 0.                                                                                                                        |
| `src/ui/html/internal/dom.ts:819`                                                                                                                   | `createElement` checks SVG namespace (`createElementNS`) but omits MathML; `h.el("math")` creates XHTML-namespace nodes.                                                                                                           | Upstream MathML namespace support in `createElement`.                                                                                                                                            |
| `Atom.batch` ([Effect-TS/effect#11584](https://github.com/Effect-TS/effect/issues/11584), [#11585](https://github.com/Effect-TS/effect/pull/11585)) | Invalidating an unobserved `keepAlive` lazy atom inside `Atom.batch` eagerly rebuilds it.                                                                                                                                          | Track upstream `#11585`; measure idle rebuilds in Phase 0 before carrying any seam.                                                                                                              |
| `src/ui/html/internal/dom.ts:828`                                                                                                                   | `setText` writes `node.data = text`, keeping the `Text` node but resetting active `Range` boundaries to 0.                                                                                                                         | Upstream minimal `replaceData` preserves prefix/suffix edits; edits on both sides of selected words still collapse selection, so `version-continuity.ts` keeps range capture/restore regardless. |
| `src/ui/html/internal/dom.ts:861–862`                                                                                                               | `setAttr` runs `setAttribute`/`removeAttribute` whenever virtual old and new values differ (`kernel.ts:1823–1826`), without checking whether the browser or reveal walk already wrote that value (`open`, `hidden="until-found"`). | Verify in Phase 0 against browser-owned `open`, `hidden="until-found"`, `<iframe>` `contentDocument`, and playing `<video>` before deciding whether a seam or upstream check is needed.          |
| `src/ui/html/internal/url.ts:53–63`, `dom.ts`                                                                                                       | Effect UI blocks `javascript:` URL attributes and sets `xlink:href` without its XML namespace (inferred).                                                                                                                          | Accepted (no Leaf page uses either); documented here so "plain elements" does not overpromise.                                                                                                   |
| Root commit hook (`effect-widget.ts:418–433`)                                                                                                       | Effect UI exposes `onMount` but no per-flush commit hook on a root.                                                                                                                                                                | Either handled by `Seat`'s prop-watching `Mount` (Section B) or added as an upstream root-commit hook.                                                                                           |

### B. Encapsulated Leaf-specific boundaries

Outside the modules Section C defers, only the code below may contain machinery beyond ordinary Effect UI components:

1. **`reviseSource`:** data-to-data key matching across unkeyed incoming HTML revisions (compatible `id` + tag, unchanged subtree reuse marked with `Equal.byReference`, unnamed sibling alignment).
2. **`AuthoredTree`, `Seat`, and the HTML-to-`Source` walker:** walks `<template id="lf-source">.content` and detached `setHTMLUnsafe` fragments into `Source` (recovering logical paths by stripping `asset_root`/`page_root`), paints declared registry marks, loads declared widget modules via cached `Component.lazy(tag, ...)` with `Initial`/`Failure` fallbacks, holds `data-lf-datum` focus and emits `lf-layout` across Leaf-driven draws, populates undeclared custom elements via a `Mount` calling `setHTMLUnsafe` once without diffing inside them, and inserts fresh authored `<script>` elements into `<head>` after first commit in document order (`async = false`).
3. **Revision and arrival continuity (`version.ts`, `version-continuity.ts`, `carry.ts`, `history.ts`, `document-arrival.ts`, `user-place.ts`):** `activateHead`, IME/composer deferral, range capture/restore around text edits, post-commit `:target` retargeting (`landFragment`), reload handoff, `beforeunload` / visibility-hidden form-control capture, and fresh-document carry (sharing `reviseSource`'s id-and-tag rule).
4. **Portable wrapper inside `defineWidget`:** plain-page custom-element fallback active only when a widget module loads outside a Leaf document.

### C. Orthogonal runtime debt outside Phases 0–3

Tracked for Phase 4 and excluded from Phases 0–3 scope:

- Consolidating the chrome `mountChrome` roots and chrome custom elements (`LeafText`, `MarginClusterView`, `FloatingPanel`) into one chrome root.
- Retiring `AtomRead`, `state/kept.ts`, `regionPresenter`, `dom/focus.ts`, and `dom/keyboard/`.

## Early-warning tripwires

Under `AGENTS.md` ("The maintainer decides" -> "A requirement that keeps code complicated"), stop and escalate to the maintainer immediately if implementation hits any condition below. Name the colliding requirement, the code cost it imposes, and what the user would see if that requirement were relaxed.

1. **Keeping `inputs(element)` or any pre-render DOM read on a widget**, even temporarily for one widget. Requiring live DOM before widget render brings back custom-element seats, outlets, and re-serialization.
2. **Keeping any page-facing widget property or `CustomEvent` API** (`values =`, `threadTarget =`, `MemberSets`, widget `change` listeners; internal runtime host events in the channel table such as `drawn`, `pending-task`, `lf-hold`, `lf-preview`, and `lf-walk` stay). One writable property re-opens `element-integration.ts`.
3. **Adding an unbudgeted `build/vendor.mjs` seam** outside Section A, or keeping a Section A seam whose necessity Phase 0 did not measure.
4. **Building a parallel DOM reconciler or per-tag HTML repair table** inside `AuthoredTree`.
5. **Diffing inside undeclared custom elements** or adding re-upgrade machinery to switch undeclared tags into `Seat` after commit.
6. **Re-introducing pre-JS body paint or a partial server-rendered body skeleton** (such as pre-painted tabs). Any pre-painted body element brings back boot wipe, carry, and prepaint handoff.
7. **Maintaining two authored-HTML renderers**, one for the page body and one for agent thread messages.
8. **Whole-page work on ordinary input.** For example, collecting all widgets under one shared owner, running per-`Seat` owners without the `sharedRun` owner index, or introducing a new `!` or raised growth order in `leaf-dev bench`.
9. **Unexplained runtime growth.** Any Phase 2–3 PR that grows the code in `browser/runtime/` plus `src/leaf/serving/` (excluding tests) must name in its commit the retained constraint causing the growth; if the bridge is not shrinking, stop and audit which retained constraint is forcing the extra code.

## Migration phases

### Phase 0: Two-day falsification spike on unpatched Effect 4.2.0

Run a time-boxed spike before migration work starts, using **unpatched** stock Effect 4.2.0 and `<template id="lf-source">` delivery, and commit or archive the probe script beside the spike results.

- **Day 1 (fidelity, mount, load count, and exports).** Build one fixture containing direct `<body>` children, MathML, declarative shadow content, declared module-less tags (`lf-group`, `lf-note`), one portable widget, one async undeclared custom element dispatching `pending-task`, one `<details>` + `hidden="until-found"` reveal target, and one embedded `<iframe>` / playing `<video>`. Verify that mounting into `<body>` adds no extra wrapper node, that a revision keeping the undeclared custom element leaves its `Mount`-populated children untouched, and check namespaces, CSS selectors (`body > :last-child`, grid/flex), shadow/light children, and resource loads. Report the load row of `leaf-dev bench --read count` (base beside head — no timing gate per `AGENTS.md`, "Responsiveness") plus the requests made before the body draws from the browser's network log, and test default static export, `--runtime` offline export (JS on and off), and the `leaf.page` shell.
- **Day 2 (revisions, failure, moves, and scaling).** Revise the fixture via detached `setHTMLUnsafe` while a text passage is selected, a native field holds an unsent edit, an open composer holds a draft + caret, and the viewport is scrolled below a `#fragment`. Test a server reading that removes the row holding focus (proving `Seat`'s `data-lf-datum` hold), a widget module that fails to load (proving `Component.lazy` fallback, failure box, and readiness settlement), a live widget moving between thread-message projections, and a focused `lf-board` card moving across columns (`moveBefore` focus behavior). Assert selected words, caret survival, viewport anchor, and `<iframe>` `contentDocument` identity. Scale repeated nested widgets and count `sharedRun` owner scans, `kernel` dirty-ancestor visits, and idle atom rebuilds during boot and one local action, comparing growth against `main`.

**Go / Stop gate.** Proceed to Phase 1 only if Day 1 and Day 2 pass without a parallel DOM reconciler, without a per-tag HTML repair table, and without new `!` or raised growth order in `leaf-dev bench` other than the `sharedRun` owner scan (which Phase 0 counts and Phase 1 removes).

### Phase 1: Local Effect UI patches

Implement and test local patches (via `build/vendor.mjs` seams or a vendored Effect fork) for the `sharedRun` path-indexed owner lookup (hard prerequisite for Phase 2) and each other Section A defect Phase 0 confirmed as required (`kernel` dirty-ancestor scan, MathML namespace, selection-safe text edit or root-commit hook if needed; track `#11585`). Hold upstream PRs to `Effect-TS/effect` until real Phase 2–3 usage confirms the patches are sound.

### Phase 2: Encapsulated shell, thread messages, and the three hardest widgets

1. Implement `<template id="lf-source">` delivery (moving all authored `<script>`s into the template, keeping inline classic scripts as `data:` URLs), `widgetImports` over `template#lf-source.content`, the `Source` walker (`<template>` + detached `setHTMLUnsafe` + logical path recovery), single root mounted in `<body>`, `AuthoredTree` (with shared registry-mark test cases beside `mark_declared`), `Seat` (cached `Component.lazy(tag, ...)` + `Initial`/`Failure` fallbacks, per-`Seat` `Output(id)` collection, `WidgetState`, `Kept`, `Views`, `data-lf-datum` focus hold, and `lf-layout`), `reviseSource`, `activateHead` in `version.ts`, `beforeunload` / visibility-hidden control capture in `history.ts`, `pageReadiness`, and the post-commit `<head>` script runner.
2. Move thread messages (`transcript.ts`'s existing root) onto `AuthoredTree` and replace `ThreadSeat` with `ThreadCards(h, { datum })`.
3. Port `lf-options` / `lf-option`, `lf-playground` + `examples/alert-thresholds.html`, and `lf-board` / `lf-card`.
4. Migrate runtime and browser tests covering those widgets and verify `leaf-dev bench` scaling (no new `!` or raised growth order).

### Phase 3: Remaining widgets, scripted pages, checks, instructions, and bridge deletion

1. Port all remaining bundled widgets, `lf-suggestion`, page-packaged widgets (`examples/**/*.page/widgets/*.js`, `docs/verdict/widgets/lf-verdict.js`), and scripted pages in `examples/` and `docs/` against the grep matrix.
2. Add ESLint rule `leaf-css/no-defined-pseudo`, delete `:defined` rules across package sheets and `examples/command-hub.page/theme.css`, and delete the `:defined` rewrite in `src/leaf/pages/static-export.js`. Add `page check --render` DOM-diff reporting for page-script mutations outside undeclared custom elements.
3. Update `browser/AGENTS.md`, `browser/runtime/AGENTS.md`, `packages/AGENTS.md`, `src/leaf/source/registry/contract.py`, and every shipped instruction or reference matched by the Phase 3 grep matrix.
4. Migrate or retire affected tests and checks (`element-integration.test.mjs`, `effect-widget.test.mjs`, served-bytes / first-paint assertions, browser and journey tests, `keeps-first-box`, `missing-upgrades`, `needs-module`, and the `upgraded` stage).
5. Delete `browser/runtime/host/element-integration.ts`, `browser/runtime/features/version-patch.ts`, `browser/runtime/records/declared-words.ts`, `Outlet`, `HoldAuthored`, `Members`, `MemberSets`, `inputs`, `ThreadSeat`, parser-time body painting and `window.lfViews` in `prepaint.ts`, and `host/data.ts`'s property/event listeners.

### Phase 4: Deferred follow-ups (separate decisions)

- Upstream each validated Section A Effect UI patch to `Effect-TS/effect` and delete the corresponding local `build/vendor.mjs` seam once released.
- Consolidate the `mountChrome` roots and chrome custom elements into one chrome root, and retire `AtomRead`, `state/kept.ts`, `regionPresenter`, `dom/focus.ts`, and `dom/keyboard/`.
- Decide whether `dev/leaf_dev/commands/site/_build.py` should emit build-time static HTML / SSR for `leaf.page` and `docs/` to restore non-JS readability on published URLs.
