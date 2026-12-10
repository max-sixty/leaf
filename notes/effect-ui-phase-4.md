# Effect UI transition: remaining work and unplanned gaps

Leaf draws authored pages as one Effect UI tree (`AuthoredTree` + `Seat` in `<body>`),
runs page state on Effect Atom, and defines widgets with `defineWidget`. Page content
(`AuthoredTree`) and chrome stay separate roots because Effect UI has no portal and a
root clears its container.

This note separates work already covered by the plan below from gaps that have no plan
yet. Items wait on the maintainer only where marked. The ledger of workarounds against
Effect (including `build/vendor.mjs` and `build/effect-ui-atom-batch.patch`) and the
rules for upstream requests live in `browser/AGENTS.md`, "Renderers".

## Planned transition work

- **Thread surfaces and package thread readers (`browser/runtime/records/thread/`,
  `browser/runtime/threads.ts`, `browser/runtime/annotations/annotation-overlay/thread-preview.ts`).**
  `ThreadCardView` (`records/thread/thread-view.ts`) and `ThreadMessage`/`ThreadMessages`
  (`records/thread/transcript.ts`) are Effect UI components, while the imperative
  `ThreadView` controller (`records/thread/thread-card.ts`), `ThreadSeat`/`ResolvedThreads`
  (`records/thread/inline.ts`), `PrimaryReader` (`records/thread/primary-reader.ts`),
  `HeldNews` (`records/thread/held-news.ts`), `message-edit.ts`, and `thread-preview.ts`'s
  `threadInputAtom` handoff remain. **Waits on maintainer:** whether packages stop
  nominating empty DOM outlets with a readiness token and instead compose thread cards as
  keyed Effect UI children.
- **Margin clusters (`browser/runtime/annotations/annotation-overlay/margin-projection.ts`,
  `margin-cluster-view.ts`, `margin-carriers.ts`, `margin-roving.ts`).** Port clusters
  into a keyed Effect UI collection inside the chrome root.
- **Document scheduler and legacy reactive owners.** Retire `documentStage`
  (`state/semantic-state.ts`, `base/presentation.ts`), `AtomRead` (`base/state-atom.ts`),
  `state/kept.ts` (and its callers in `features/details-shelf.ts`,
  `annotations/anchor-controls.ts`, and `annotations/anchor-note-view.ts`), `dom/focus.ts`,
  part of `dom/keyboard/`, `dom/repaint.ts`, and `records/thread/anchor-placement.ts`'s
  settle-on-read.
- **Chrome root consolidation.** Fold the ten `mountChrome` sites into one chrome root:
  `FloatingPanelView`, `PageMap`, `CommandReference`, `PageInspection`, `PreviewFace`,
  `MarginCard`, `BoxHint`, `CompositionFrame`, `ThreadCardView`, and `ThreadMessage`.
  Merging the three dialogs (`PageMap`, `CommandReference`, `PageInspection`) is parked
  until after the thread and margin steps. Consolidating a `mountChrome` site moves where
  its view mounts; it does not by itself port the imperative shell around `PreviewFace`,
  `FloatingPanelView`, or `wireInput` (those shells appear under Unplanned gaps below).
- **Held-reading helpers (`HoldReading` in `effect-widget.ts`, `HeldReading` in
  `records/thread/held-news.ts`).** Replace `afterCommit` (`lib/effect-helpers.ts`) and
  `ShowHeld` across the widgets that hold incoming rows (`lf-activity` and five example
  widgets) by deciding release in `update`.
- **State owner change tracking (`base/snapshot.ts`, `state/semantic-state.ts`,
  `state/context.ts`).** Retire `share()`, `semanticEpoch`, `FOLD_INPUTS`, and written
  fold atoms so readers select their slice of state and rely on Effect equality.
- **Command reference scope (waits on maintainer).** Decide whether `?` lists every
  surface's keys or only what works where `?` was pressed, removing closed-surface scope
  registration (`panel/page-map-dialog.ts`, `panel/page-keys/command-reference.ts`).
- **Bound-child scan in `lf-board` (`packages/default/widgets/lf-board.ts`).** Draw board
  cards as plain rows rather than `Component.childMany` bound children to remove the
  quadratic reader scan behind the `sharedRun.js` `byBound` seam in `build/vendor.mjs`.
  (`packages/default/widgets/shot-component.ts` also uses `Component.childMany` for
  before/after frames moving between Slider and Pair views.)
- **Upstream Effect defects and DevTools.** Follow open upstream issues
  (`Effect-TS/effect#11584`, `#11759`, `#11760`) and file the remaining reproduced
  defects in maintainer-approved batches; keep the selection-preserving `replaceData`
  seam in `build/vendor.mjs` unless a Leaf design replaces it. Move developer previews
  (`dev/leaf_dev/commands/_preview_devtools.mjs`, `readings/effect-root.ts`
  `attachedDevToolsLog`) onto public `DevTools.layer()`, which also provides
  `BrowserHost.Controllables` for pause and time-travel controls.
- **Four deferred cutover decisions (each waits on maintainer):**
  - **Host attributes from widgets.** Let widgets report host attributes to `Seat` (as
    `WidgetOutput` reports outputs), retiring the `lf-<tag>:has(...)` host-styling
    convention (`browser/AGENTS.md`, "Renderers").
  - **Code and math islands (`CodeBlock` Mount).** Replace the single `Redressed` Mount
    (`readings/authored-tree.ts`) and global `dressed` callback (`records/leaf-root.ts`)
    covering `<pre>` and `code.language-math` with one `CodeBlock` Mount.
  - **No-JS `--runtime` export painter.** Decide whether `--runtime` exports still run
    server-side `mark_declared` painting when JavaScript is disabled
    (`src/leaf/pages/exporting.py`).
  - **Published site static HTML.** Decide whether `dev/leaf_dev/commands/site/_build.py`
    should emit pre-JS static HTML for `docs/` and `leaf.page` if no-JS readability or
    crawler previews are needed.

## Unplanned gaps

### 1. Runtime test guardrails and Effect-owned DOM integrity

#### Production condition disables Effect UI dev checks in Node tests

- **Where:** `tests/runtime/dom.mjs` (`registerHooks` `resolve`).
- **Unidiomatic:** The Node test loader appends `"production"` to resolution conditions
  for every runtime test. In `effect/package.json`, `"production"` maps `#ui/dev` to
  `devOff.js` and `#ui/hot` to `hotOff.js`, disabling Effect UI's invariant checks
  (`checkKeys`, `checkPaths`, `checkPlaced`, `checkContent`, `checkShown`, `checkLayers`,
  `checkFallback`, `checkDeclarer`, `checkRemounts`) across `pnpm run test:runtime` and
  CI.
- **Ordinary Effect UI:** Load Effect UI under default (development) conditions in Node
  tests while keeping the `file === BUNDLE ? EFFECT_UI` single-copy mapping in `dom.mjs`.
  Running six core Effect UI test files (`effect-widget`, `authored-tree`, `panel-view`,
  `lf-board-story`, `lf-tabs-story`, `thread-card`; 123 tests) without `"production"`
  passes with zero `devOn.js` or `hotOn.js` warnings.
- **Leaf behavior keeping it:** `dom.mjs` mirrors `build/vendor.mjs`'s `"production"`
  condition so tests exercise the same build shape as shipped pages (and avoids dev
  hot-reload root scanning on mount). Only `build/vendor.mjs` needs `"production"` for
  shipped browser bundles; full-suite verification is needed before dropping it in
  `dom.mjs`.

#### Imperative runtime mutations into Effect UI-owned DOM

- **Where:** `browser/runtime/features/inline-contributions.ts` (`createInlineContributions`)
  and `browser/runtime/features/contribution-controls.ts` (`createContributionControl`,
  `presentContributionHost`, called from `panel/page-map-dialog.ts` `PresentRow`).
- **Unidiomatic:** `inline-contributions.ts` splices `div.lf-margin-inline` directly into
  `ThreadMessage`/`AuthoredTree` DOM, and `contribution-controls.ts` keeps a `WeakMap`
  DOM pool that mutates `PageMap`'s Effect-rendered buttons inside a Mount.
- **Ordinary Effect UI:** Render message contributions inside `Seat`/`ThreadMessage` and
  share one declarative `ContributionControl` view function across `PageMap` and margin
  clusters.
- **Leaf behavior keeping it:** `contribution-controls.ts` reuses one DOM node across
  margin rail/pin transitions to keep focus (which keyed reconciliation in one chrome
  tree replaces).
- **Kept by design (`browser/runtime/dom/arrivals.ts`):** `records/code-copy.ts` and
  `records/native-content.ts` also insert Copy buttons next to `[data-lf-copy]` and
  `<span class="lf-ui lf-quiet">` inside `[data-lf-quiet]` via `watchArrivals` (alongside
  non-DOM-splicing callers `css-anchors.ts`, `reach.ts`, `root-headers.ts`, `bounds.ts`,
  `reading-regions.ts`, `shadow-stage.ts`, and `media.ts`). Because producers of those
  attributes are open-ended (authored HTML, revisions, thread messages, and widgets),
  Leaf keeps that painting centralized rather than repeating it in every widget (root
  `AGENTS.md`, "Keep the package interface small"). Revisit only if changing what
  `data-lf-copy` or `data-lf-quiet` declares (**waits on maintainer**).

### 2. Core runtime architecture, services, and keyboard/widget bridge

#### Split key-scope Mounts and unscheduled `keys()` callers

- **Where:** `browser/runtime/dom/keyboard/scopes.ts` (`keys`, `DeclareKeys`,
  `standKeys`), `browser/runtime/effect-widget.ts` (`Contribute`),
  `browser/runtime/base/command-declaration.ts` (`sameDrawnKeys`, `drawnControls`,
  `lookupRef`).
- **Unidiomatic:** Chrome (`DeclareKeys`) and widgets (`Contribute`) keep separate
  `Mount.makeStream` wrappers over the same `bindDrawnScope` binder, both using
  `Schema.Any` args and `as unknown as` casts. `drawnControls` attaches a subtree
  `MutationObserver` per mounted scope and calls `Effect.runCallback(refs.lookup)`
  synchronously. Of the eight remaining imperative `keys()` call sites, three sit in
  planned thread/margin work (`held-news.ts`, `message-edit.ts`, `margin-roving.ts`), one
  sits in `annotations/composing/input.ts` (whose `mountChrome` roots are in scope,
  though its shell is not), and four sit in unplanned chrome surfaces (`records/media.ts`,
  `annotations/composing/selection.ts`, `annotations/reactions.ts`,
  `panel/panel-keyboard-controller.ts`).
- **Ordinary Effect UI:** Provide one root `KeyScopes` `Context.Service` (or root
  provider using `shares`/`collects`) in `readings/effect-root.ts` backing one typed
  key-declaration Mount shared by chrome, UI controls, and `Contribute`'s `keys` path.
  Effect UI's `HtmlSubscription.keySequences` cannot replace Leaf's central register
  because Leaf requires a command catalog, hint badges, `aria-keyshortcuts` reflection,
  shadow-DOM scope climbing, and an Escape ladder.
- **Leaf behavior keeping it:** `Contribute` adds host-element promotion
  (`isWidgetHost`), `keys.also`, widget field validation, and optional `margin` entries,
  all of which can delegate key binding to one shared service. Adding a public export on
  `/runtime/effect-widget.js` or expanding `Contribute`'s interface is "other growth"
  under `AGENTS.md`, "Growing the package interface" (requires independent review
  confirming nothing smaller works, or maintainer approval).

#### Hand-wired composition root and global mutable registrars

- **Where:** `browser/runtime/application.ts`, `browser/runtime/host/mounted.ts`,
  `browser/leaf.ts`, `build/entries/effect-ui/entry.mjs`, plus module-level registrars
  and setter hooks in `readings/authored-tree.ts` (`setSeatRenderer`,
  `setSeatFlushFactory`), `stage-integration.ts`, `dom/layer-stack.ts`,
  `dom/page-modes.ts`, `base/page-controls.ts`, `base/view-reveals.ts`,
  `records/history.ts`, `state/widget-output.ts` (`widgetMetaTable`), `state/registry.ts`,
  `state/semantic-state.ts`, and `base/effect-runtime.ts`.
- **Unidiomatic:** `application.ts` constructs runtime collaborators with forward-declared
  `let` bindings, circular thunk closures, and two global singletons (`application` and
  `mounted()`). Cross-module hooks rely on bare side-effect imports and mutable setters.
  `readings/effect-root.ts` (`buildDocumentContext`) and `host/leaf-services.ts`
  (`staticServices`) build document/module Layers eagerly via
  `Effect.runSync(Layer.buildWithScope(..., Scope.makeUnsafe()))` outside a composed
  application `Layer`. `build/entries/effect-ui/entry.mjs` does not export `Context`,
  `Schedule`, `FiberHandle`, `Clock`, `PubSub`, or `Predicate`.
- **Ordinary Effect:** Define `Context.Service` tags for runtime services, compose them
  once per document via `Layer.scoped` / `Layer.effect`, and provide app-wide UI state
  (such as `dom/page-modes.ts` and `base/page-controls.ts`) via root `Component.provide`
  providers.
- **Leaf behavior keeping it:** None; cycles arise from controllers closing over each
  other rather than reading shared atoms and calling command services. Because
  `/vendor/effect-ui.js` is an existing public module in `$public-modules.paths`,
  exporting additional Effect modules from `entry.mjs` is "other growth" under
  `AGENTS.md`, "Growing the package interface" (requires independent review confirming
  nothing smaller works, or maintainer approval).

#### Stateful `SeatHostMount`, `SeatBridge` in `SeatModel`, and erased `R` in `defineWidget`

- **Where:** `browser/runtime/host/widget-seat.ts` (`SeatHostMount`, `SeatModel`,
  `SeatProvided`), `browser/runtime/host/leaf-services.ts` (`leafServices`, `Announce`),
  `browser/runtime/effect-widget.ts` (`defineWidget`),
  `browser/runtime/records/widget-loader.ts` (`LazySeatedBox`),
  `browser/runtime/readings/widget-primitives.ts` (`wrapSeatedBox`,
  `callMountedComponent`).
- **Unidiomatic:** `SeatHostMount` holds mutable lifecycle state inside a `beforeCommit`
  Mount, keeps an imperative mutable `SeatBridge` object inside `SeatModel` via
  `strictRef`, and coordinates through four `afterDraw` waits. `leafServices` closes over
  global `mounted()`, dispatches `Announce` as `window.dispatchEvent(new CustomEvent(ANNOUNCE))`,
  and bridges into `SeatProvided` via `Layer.effectContext` with triple `as never` casts.
  `defineWidget` accepts `Component.Mountable.Any` without constraining
  `Component.Requirements<C>` or `Props`, so a widget requiring an unprovided service
  type-checks and crashes at runtime.
- **Ordinary Effect UI:** Move seat lifecycle state into `SeatRoot`'s `Model` and
  `update`, keep `SeatHostMount` to DOM attribute/property bridging, compose
  `LeafServices` as a typed `Layer` without `mounted()`, and constrain `defineWidget` and
  `LazySeatedBox` to Leaf's allowed service union.
- **Leaf behavior keeping it:** None; declared host attributes, lazy loading,
  `HoldPresentation`, and `WidgetOutput` do not require erasing `R` or storing
  `SeatBridge` in `Model`.

#### Custom listener registries, internal `CustomEvent` buses, and parallel caches

- **Where:** Custom `Set`/`WeakMap` listener registries (`base/rendering.ts`,
  `base/frame-visibility.ts`, `dom/layer-stack.ts` `changeListeners` duplicating
  `layersMoved`, `dom/press.ts`, `host/sample.ts`, `host/sample-child.ts`,
  `state/widget-output.ts`, `records/drafts.ts` `draftListeners`); internal
  `window.dispatchEvent(new CustomEvent(...))` buses (`host/leaf-services.ts`
  `lf-announce`, `host/state-feed.ts` `lf-tick` / `lf-session-active`,
  `transport/layer-client.ts`, `base/reading-continuity.ts`, `dom/keyboard/bindings.ts`,
  `state/storage.ts`, `transport/errors.ts`); and manual caches (`application.ts`
  `pageReadings`/`regionReadings`/`regionIdReadings` WeakMaps, `state/tab-store.ts`
  `keptAtoms` Map, `state/presence.ts` ambient mutable `pinned` global in `wordsWith`).
- **Unidiomatic:** Parallel pub/sub and memoization layers beside Effect Atom, `PubSub`,
  and `Context.Service`. For example, `records/drafts.ts` keeps `draftListeners` per draft
  key where `Atom.family` serves the same subscription.
- **Ordinary Effect:** Derive per-key readings with `Atom.family` / `Atom.map`, use
  `Context.Service` or `PubSub` for internal notifications, and keep DOM `CustomEvent`s
  only for public page/widget/test boundaries (`lf-hold`, `lf-layout`, `lf-preview`,
  `lf-walk`, `lf-command-invoked`, `lf-presentation`, `lf-startup-failed`).
- **Leaf behavior keeping it:** Pre-module scripts (`base/document-inputs.ts`,
  `bootstrap.ts`) cannot import Effect, and `dom/geometry.ts` shares one `ClipCache`
  across rAF watches. The rest have no browser constraint requiring custom registries.

#### Transport, timers, cancellation, and typed errors

- **Where:** `browser/runtime/host/delivery.ts`, `browser/runtime/host/state-feed.ts`,
  `browser/runtime/host/live-leaves.ts`, `browser/runtime/features/version.ts`,
  `browser/runtime/transport/layer-client.ts`, `browser/runtime/transport/notifications.ts`,
  `browser/runtime/transport/interaction-log.ts`, `browser/runtime/records/drafts.ts`,
  `browser/runtime/host/since-seen.ts`, `browser/runtime/host/sample.ts`, `browser/leaf.ts`.
- **Unidiomatic:** Mixes Effect fibers with an uncleaned `setInterval` (`state-feed.ts`),
  raw `setTimeout` timers (`notifications.ts`, `since-seen.ts`, `sample.ts`), hand-rolled
  recursive `Effect.sleep` retries and string `"retry"` errors (`delivery.ts`), manual
  `draining`/`flushing`/`stopReading` concurrency flags, unaborted generation-counter
  `fetch` calls (`version.ts` `diffRequest`), module-global `AbortController`s
  (`state-feed.ts`), and plain `Error` subclasses (`LayerRefused`, `RequestError`) that
  discard HTTP status and code across `host/leaf-services.ts`.
- **Ordinary Effect:** Use `Schedule` with `Effect.retry`, `Queue` + scoped worker
  fibers, `FiberHandle` for interrupt-previous fetches (`version.ts`, `live-leaves.ts`)
  and toast timers (`notifications.ts`), `Effect.tryPromise((signal) => fetch(..., { signal }))`,
  and `Schema.TaggedError` for transport failures.
- **Leaf behavior keeping it (and boundaries not to wrap):** `bootstrap.ts` and
  `base/document-inputs.ts` run before ES modules load; `postEvent` and `pagehide` draft
  flushes need synchronous `keepalive` `fetch` (avoid `@effect/platform` `HttpClient`);
  synchronous scroll, WAAPI, and pointer hot paths (`dom/scrolling.ts`, `dom/motion.ts`,
  `dom/press.ts`) must stay in the input task; and full `Schema.decode` of trusted
  `/api/state` polls would add linear work per poll for no gain.

#### Dead and legacy `widget-api.ts` exports

- **Where:** `browser/runtime/widget-api.ts` — unused exports `move` and `titledElement`;
  example-only `presentContributionEntry`; pre-Effect imperative exports `whileConnected`,
  `elementById`, `setChildLists`, `setRenderedChildren`, `onPress`, `onPressAway`,
  `onUserInput`, `onCurrentLocation`, `wireInput`, `rowWalk`, `afterPresentation`, and
  `whenNear`.
- **Unidiomatic:** Keeps pre-Effect imperative DOM, listener, and input wiring helpers on
  the public package facade.
- **Ordinary Effect UI:** Delete unused exports (`move`, `titledElement`) immediately and
  retire the remaining imperative exports as their widget callers move to Mount
  finalizers, `sourceById`, Effect UI `Subscription`s, and composable components
  (`packages/AGENTS.md`, "A widget's need of Leaf").
- **Leaf behavior keeping it:** None for unused exports; live exports stay only while the
  unported widget sites in Section 4 call them.

### 3. Unplanned imperative chrome, overlay, and composing surfaces

These imperative chrome and overlay shells have no porting plan beyond root placement:

- **Media viewer lightbox (`records/media.ts`).** Imperatively constructs
  `<dialog#lf-media-viewer>` and its controls with `document.createElement`, `setChildren`,
  and `keys()`. Ordinary form: a `MediaViewer` component in `ChromeRoot` (live and
  offline exports) using `h.dialog.modal(open)` and a `Mount.makeStream` for lazy
  PhotoSwipe. Kept only by `showNativeLayer` modal handling and offline-export inclusion.
- **Anchored response bar and bar reactions (`annotations/composing/selection.ts`,
  `surface.ts`, `reactions.ts`, `dom/widget-elements.ts` `responseAction`).** Builds
  `fabBar`, `fabOptions`, `fabRest`, and reaction chips as imperative singleton DOM using
  `keys()` and `projectCommandScope`, reparented between `chromeRoot` and widget
  `ThreadSeat` outlets. Ordinary form: `AnchoredComposer` and `ReactionPalette`
  components in `ChromeRoot`. Kept by preserving `<leaf-text>` draft, caret, and undo
  across floating-to-inline seating and synchronous `fabRest` updates during scroll.
- **`<leaf-text>` custom element and `wireInput` imperative shell
  (`annotations/composing/text-field.ts`, `input.ts`, `field-frame.ts`).** Beyond
  `wireInput`'s two `mountChrome` roots (`BoxHint`, `CompositionFrame`), `input.ts`
  imperatively builds `restPressNode` and `seatedSend`, uses `Adopt` for `<leaf-text>`
  and the drawing `<canvas>`, and calls `keys()`. `text-field.ts` wraps CodeMirror 6 in a
  custom element (`ElementInternals.states`, closed shadow slots, imperative methods)
  also used by `lf-draft` and `lf-options-addition`. Ordinary form: a `ComposerField`
  component using `Mount.makeStream` for CodeMirror 6 (per `07_browser/10_mounts.ts` and
  `07_browser/50_custom-elements.ts`) with light-DOM placeholder/end controls and
  `data-lf-*` attributes replacing `:state(...)`. Kept by closed-shadow focus atomicity,
  CodeMirror undo integration with shelf/drawing entries, and package `wireInput` callers.
  **Waits on maintainer** if replacing `wireInput` changes the public package interface.
- **Drawing ink, thumbnail canvas, and area capture (`annotations/composing/drawing-ink.ts`,
  `drawing-context.ts`, `region-selector.ts`).** Imperative SVG pool, detached `<canvas>`
  handed to `CompositionFrame` via `Adopt`, and lazy imperative capture overlay. Ordinary
  form: `Component.lazy` `RegionSelector`, declarative `h.canvas` + Mount (removing
  `Adopt`), and `h.svg` in `ChromeRoot` over a `paintSet` Mount. Kept by active-stroke
  responsiveness and `paintSet` scroller-clipping frames.
- **Design mode legend, writing beacon, and surface drag grip (`annotations/design.ts`,
  `annotation-overlay/writing-beacon.ts`, `annotation-overlay/surface-grip.ts`).**
  Imperative `inspectEl`, `legendRoot` (`MutationObserver`/`ResizeObserver` + scroll tag
  collision), `writing-beacon` span, and fallback grip creation for `fabBar`. Ordinary
  form: conditional `ChromeRoot` components (`WritingBeacon`, `InspectLabel`,
  `DesignLegend` over a `paintSet` Mount) and a reusable `SurfaceGrip` Mount. Kept by
  `design.ts`'s read-before-write batching and viewport virtualization (`onNear`).
- **Document block controls, heading links, and imperative copy buttons
  (`records/block-controls.ts`, `code-copy.ts`, `heading-links.ts`,
  `transport/copy-control.ts` `copyControl`/`wireCopy`).** Imperative
  `div.lf-block-controls` and `copyControl()` buttons beside the Effect UI `PresentCopy`
  Mount. Ordinary form: a `.lf-block-controls` child in `ChromeRoot` rendering
  `actionPress` + `PresentCopy`. Kept by first-child stacking order in `chromeRoot` and
  sticky-header cut frames.
- **Margin bars and change redline card (`features/margin-bars.ts`).** Imperative
  `marginBarLayer`, `#lf-change-card` redline card with manual document `pointerdown`
  dismissal, and gap proxy buttons. Ordinary form: `ChangeRedlineCard` and `MarginBars`
  components in `ChromeRoot` over a `paintSet` Mount. Kept by `paintSet` placement.
- **Preview host and `Adopt` (`annotations/preview.ts`, `preview-face.ts`).** `preview.ts`
  imperatively builds `#lf-preview` (`popover="hint"`), awaits `face.committed()`, and
  reparents `stage` into the topmost open modal `<dialog>`; `PreviewFace` uses `Adopt`
  for `lfPreview` DOM `Node`s. Ordinary form: a `PreviewHost` component with a
  positioning/popover Mount and view functions replacing `Node` adoption. Kept by browser
  top-layer inertness: an open modal `<dialog>` makes siblings outside it inert, blocking
  pointer hover over the preview (WCAG 1.4.13) unless `#lf-preview` reparents inside the
  modal. **Waits on maintainer** if relaxing hover-over-preview inside modal dialogs is
  considered.
- **Key-badge layers and Go-to page jumps (`readings/key-badges/*`,
  `panel/page-keys/go-to-sequence.ts`, `annotations/composing/target-picker.ts`,
  `dom/keyboard/key-sequence.ts`).** Four imperative `chromeForeground` layers and a
  plain-DOM `paintKeySequence` copy beside Effect UI `KeySequence`. Ordinary form:
  `goToJumps` as a `ChromeRoot` child and retiring plain-DOM `paintKeySequence` once
  `input.ts` and `surface.ts` port; dense hint maps stay in a Mount. Kept by
  `chip-seats.ts`'s synchronous draw-measure-place collision avoidance in one turn without
  waiting a microtask flush.
- **Remaining chrome shells and panel seams (`panel/floating-panel.ts`,
  `panel/panel-keyboard-controller.ts`, `annotations/annotation-layer.ts`,
  `panel/page-status.ts`, `transport/notifications.ts`).** `floating-panel.ts` queries
  `.lf-fp-*` shell refs out of `mountPoint` and hooks `latest: afterCommit`;
  `panel-keyboard-controller.ts` calls imperative `keys(opened)`; `annotation-layer.ts`
  mutates `data-lf-annotations-hidden` on `chromeRoot` via a raw subscription;
  `page-status.ts` appends `toneProbe` and `<link rel="icon">` imperatively;
  `notifications.ts` mutates `liveEl` via `replaceChildren` + `setTimeout`. Ordinary form:
  declarative bindings and Mounts inside `ChromeRoot` (`DeclareKeys` on `.lf-fp-opened`,
  reactive `liveEl`, `toneProbe` Mount). Kept only by `version.ts`'s `<head>` activation
  coordinating with favicon/title updates and `floating-panel.ts`'s capture-phase
  run-of-clicks ordering.

### 4. Kernel `lf-suggestion` and bundled package widget non-idioms

Ranked below core runtime work (`AGENTS.md`, "Current focus"):

- **`browser/widgets/lf-suggestion.ts`:** bypasses `Contribute` (`setContributedCommands`,
  sole remaining `run:` callback), writes `Reflect.set(host, "decide", ...)`, and queries
  own `<lf-old>`/`<lf-new>`.
- **Imperative DOM and dual attribute ownership:** `lf-draft.ts` (`offer("leaf-text")`,
  raw toolbar `click` listeners reading back `data-lf-draft-action`/`aria-disabled`, raw
  `setTimeout`), `lf-options-addition.ts` (`offer("leaf-text")`, `wireInput`, direct
  `Effect.runPromise` inside Mount), `lf-playground.ts` (page-authored `HTMLButtonElement`
  takeover via `replaceChildren` and delegated `click` reading `aria-disabled`),
  `lf-prose-diff.ts` / `prose-diff.ts` (imperative `createElement` diff DOM),
  `lf-text-document.ts` (imperative line runs/preview DOM and a second hand-rolled tab
  strip), `lf-toc.ts` (`FollowPosture` dual-owning `details.open` with `view`),
  `lf-sample.ts` (`Modal` Mount dual-owning `<dialog open>`), and `lf-diff.ts`
  (`Connect`/`FoldAll`/`WatchPath` mutating `details.open` and `data-lf-cut`).
- **`MutationObserver` and rendered-DOM read-back:** `lf-deck.ts` (`MutationObserver` on
  `data-lf-focus-within`), `lf-motion.ts` (`MutationObserver` discovering `<video>`
  descendants), `lf-trace.ts` (`MutationObserver` on `[data-lf-datum]`), plus widgets
  querying own rendered DOM or passing CSS selector strings to `Contribute` `control:`
  instead of `Html.ref` (`lf-deck`, `lf-code`, `option-face`, `lf-options`, `lf-motion`,
  `lf-playground`, `lf-trace`).
- **Impure `init` and `view`:** scratch DOM creation in `view`/`init` (`lf-code.ts` and
  `lf-text-document.ts` duplicate `preCodeLanguage`, `lf-options-addition.ts` `escaped`,
  `lf-playground.ts` `probe`); module-level ID counters mutated in `init` (`lf-tabs`,
  `shot-component`, `lf-file-editor`, `lf-file-tree`); `markdownReady()`, `readAtom`, or
  browser storage read in `init`/`view` (`lf-activity`, `lf-options`, `lf-deck`,
  `lf-tabs`, `lf-draft`).
- **Legacy hooks, leaked cleanups, and inconsistent Effect UI patterns:**
  `option-face.ts` is the sole remaining `rowWalk` caller; `lf-board.ts` creates a
  detached `<button>` for `CommandEvent` and bypasses the `Announce` Command service;
  four Mounts drop the cleanup function returned by `declare(...)` (`lf-diagram.ts`,
  `lf-chart.ts`, `lf-text-document.ts`, `lf-trace.ts`); several widgets trigger Mounts
  with integer sequence counters (`lf-deck`, `dial`, `lf-board`, `lf-chart`, `lf-sample`,
  `lf-file-editor`, `lf-file-tree`, `lf-playground`, `lf-trace-compare`), bounce Mount
  work back to `update` (`lf-activity` `SyncActivity`, `lf-options`, `lf-diff`,
  `lf-trace-compare`), use `Subscription.make(..., () => Stream.make(...))` as
  `onPropsChange` (`lf-playground`, `lf-diff`, `lf-file-editor`), or attach raw
  `resize`/`matchMedia`/`visibilitychange` listeners where `HtmlSubscription` exists
  (`shot-component`, `lf-timeline`, `lf-playground`, `lf-toc`); only `lf-trace.ts` uses
  `.popover("auto", open)` while five other widgets hardcode `aria-expanded="false"` and
  call `showPopover`/`hidePopover` imperatively; and `browser/runtime/lib/` retains
  imperative builders (`offer`, `offerAction`, `el`, `rove`, `iconElement`,
  `paintMarkdown`) used almost solely by unported chrome.

### 5. Testing idioms and uncataloged Effect workarounds

#### Runtime test adoption of `effect/ui/testing` and type-checking

- **Where:** `tests/runtime/*.test.mjs`, `tests/AGENTS.md`, `browser/types/tsconfig.json`.
- **Unidiomatic:** Only one of 223 runtime test files (`lf-file-editor-story.test.mjs`)
  uses `HtmlPlay` + `TestHost` + `TestClock`; 21 bundled widgets have `Story` tests
  without `HtmlScene`; six non-wrapper widgets (`lf-card`, `option-face`, `lf-diagram`,
  `lf-prose-diff`, `lf-worktree`, `lf-worktree-diffs`) and `MarginCard`
  (`thread-preview.ts`) have neither `Story` nor `Scene`; 67 files use raw `setTimeout`
  (including 10–20 ms sleeps in `effect-runtime.test.mjs`); 21 manually inspect
  `story.pending` (partly waiting on `Effect-TS/effect#11759`); `tests/runtime/` is
  excluded from every `tsconfig.json`; and `tests/AGENTS.md` gives no Effect UI testing
  guidance.
- **Ordinary Effect UI (`10_testing/LLMS.md`):** Test pure `update` with `Story`,
  rendered views with `HtmlScene`, mounted multi-component/timer flows with `HtmlPlay` +
  `TestHost` + `TestClock`, and type-check component tests.
- **Leaf behavior keeping it:** None for new tests or `setTimeout` sleeps; migrating
  legacy `happy-dom` tests pays off as each surface ports.

#### Candidate uncataloged workarounds to evaluate against the ledger rule

These departures from stock Effect UI currently carry no `Works around Effect:` comment.
Before tagging any as an Effect fault or proposing an upstream request, verify each
standalone (`browser/AGENTS.md`, "Renderers"):

- **Unhandled defect detection via `Logger.make` + `setTimeout` (`base/effect-runtime.ts`).**
  `Renderer.mount` accepts a `fallback(failure, h)` boundary (which `mountChrome` uses),
  but Effect UI still logs component failures at Error level even when a boundary handles
  them. `effect-runtime.ts` therefore installs a `Logger.make` listener that delays a
  macrotask (`setTimeout`) before checking `reportedFailure(reason)` so handled widget
  failures (`host/widget-seat.ts` `handleFailure` via `lib/failure.ts` `reportFailure`
  in a microtask) are not reported twice as unhandled page defects.
- **`Contents` fragment component (`lib/effect-helpers.ts`).** Single-slot
  `Html.component` with an `as never` cast returning sibling arrays because Effect UI
  `Html` has no `h.fragment`.
- **`sameDrawnKeys` ref-swap wake and synchronous `refs.lookup` (`base/command-declaration.ts`).**
  Forces Mount re-runs whenever args hold an `Html.Ref` (Effect UI does not re-notify a
  Mount when a ref moves to another node) and calls `Effect.runCallback(refs.lookup)`
  assuming synchronous resolution.
- **Pervasive `Equal.byReferenceUnsafe` / `strictRef` wrappers and dummy sibling nodes
  for multiple Mounts** (`authored-tree.ts`, `widget-seat.ts`, `lf-deck`, `dial`,
  `lf-tabs`, `lf-toc`, `lf-diff`, `lf-playground`, `lf-trace`, `lf-activity`) to avoid
  deep structural diffing on large data props and to attach multiple Mounts to one
  surface.

## Watch: a `reads` atom that throws after mount

Leaf adds no workaround for this and has not filed it upstream. Raise it with
`Effect-TS/effect` only once a real widget hits it, because a synchronous `throw` inside a
pure `Atom.make` getter may count as a programmer defect, not an Effect bug.

On mount, `UiAtom` sends a throwing `reads` getter to the widget's own failure
(`data-lf-failed`, `.lf-error`, and a failure report naming the widget), as
`tests/runtime/effect-widget.test.mjs` checks. In `effect` 4.2.1, a throw while the
widget is already watching the atom behaves differently, for two reasons:

- `Atom.batch` rethrows the first failed rebuild to whatever code wrote the state, so it
  surfaces as an uncaught page error. Neither `widget-seat.ts` nor `effect-widget.ts`
  is on the stack, and the widget reports nothing.
- `Node.build()` calls `dropUnread(reads)` after a failed read, which detaches every
  parent atom the getter had not read yet. For example, if `lf-tabs`' `TabFacts` throws
  before it reads `comparisonChanges`, `TabFacts` unsubscribes from `comparisonState.atom`
  rather than recovering.
