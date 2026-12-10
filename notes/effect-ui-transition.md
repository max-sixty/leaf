# Effect UI transition

This document is the shared roadmap for Leaf's move onto idiomatic Effect and Effect UI.
Implementer and overseer sessions work from this file rather than keeping separate plans
in private memory or chat summaries.

## Goals and target end state

Make Leaf's browser runtime and bundled packages read as an ordinary Effect and Effect UI
application, following `node_modules/effect/ai-docs/src/90_ui/` and
`node_modules/effect/AGENTS.md`. Port acceptance rules, the `Works around Effect:`
ledger, and upstream Effect request criteria live in `browser/AGENTS.md`, "Renderers";
escalation gates, speed growth (`!`), and prioritization live in `AGENTS.md`, "The
maintainer decides", "Responsiveness", and "Current focus".

Target architecture:

- **Two Effect UI roots per page, sharing one `AtomRegistry`:** `AuthoredTree` + `Seat` in
  `<body>` for authored page content and widgets, and one chrome root for Leaf's own UI.
  Page content and chrome stay separate roots because Effect UI has no DOM portal and a
  root clears its container.
- **State in Effect Atom and component Models:** single-component state lives in `Model`;
  shared page state lives in Effect Atoms and derived selections (`Atom.family`,
  `Atom.map`) rather than manual listener registries, weak caches, or epoch counters.
- **Runtime services and lifetimes in Effect:** document services compose via
  `Context.Service` and `Layer.effect` rather than circular boot thunks, global
  singletons, or side-effect setters; background work and retries use `Schedule`, `Queue`,
  `FiberHandle`, abort-signal `Effect.tryPromise`, and `Schema.TaggedError`.
- **Single-owner DOM and keyboard scopes:** Effect UI owns every node inside its trees,
  with no runtime module splicing nodes into Effect-rendered DOM; chrome and widgets
  declare keyboard scopes through one shared `KeyScopes` mechanism.
- **Effect UI dev checks on in tests:** Node runtime tests and CI run Effect UI's
  development invariant checks (`devOn.js`), while `build/vendor.mjs` keeps `"production"`
  for shipped browser bundles.

### Kept outside Effect UI by design

Each boundary below stays imperative unless its revisit condition fires:

- **Pre-module boot scripts** (`browser/runtime/bootstrap.ts`,
  `browser/runtime/base/document-inputs.ts`): run before ES modules load.
  _Revisit when:_ delivery stops needing pre-module carry/prepaint.
- **Synchronous `keepalive` delivery and `pagehide` flushes** (`postEvent`, draft flush):
  need synchronous `fetch(..., { keepalive: true })` rather than `@effect/platform`
  `HttpClient`. _Revisit when:_ browser unload delivery no longer requires synchronous
  `keepalive`.
- **Synchronous scroll, WAAPI, and pointer hot paths** (`dom/scrolling.ts`,
  `dom/motion.ts`, `dom/press.ts`, `dom/geometry.ts` `ClipCache`): must complete inside
  the input task. _Revisit when:_ Effect UI exposes synchronous frame-pass hooks.
- **Raw `/api/state` poll adoption** (`transport/layer-client.ts`): full `Schema.decode` of
  trusted server polls adds linear work per poll without catching untrusted input.
  _Revisit when:_ `/api/state` accepts untrusted sources or Effect schema decoding becomes
  negligible on large pages.
- **Centralized arrival painting (`dom/arrivals.ts`: `records/code-copy.ts`,
  `records/native-content.ts`)**: producers of `[data-lf-copy]` and `[data-lf-quiet]` are
  open-ended (authored HTML, live revisions, thread messages, and widgets), so keeping
  painting in Leaf avoids repeating copy/quiet boilerplate in every widget (`AGENTS.md`,
  "Keep the package interface small"). _Revisit when:_ the maintainer changes what
  `data-lf-copy` or `data-lf-quiet` declares.
- **Relative timestamps (`browser/runtime/age.ts`, `<lf-age>`)**: stays a platform custom
  element so it upgrades in any template (shadow trees included) while keeping the
  author's written words quotable (`browser/runtime/age.ts` header). _Revisit when:_
  `<lf-age>` needs Effect UI context or causes tree friction.

## How implementer and overseer sessions work from this file

- **Single source of truth:** When a PR finishes an item, removes a premise, or exposes a
  new unidiomatic seam, update this file in the same change (delete completed items; git
  history keeps them). Any session that uncovers an Effect gap outside its own task adds
  the gap to the appropriate stage here.
- **Deliberate boundaries vs. departures:** A boundary kept imperative on purpose goes
  under "Kept outside Effect UI by design" with its revisit condition; a departure from
  Effect's form goes in the ledger (`browser/AGENTS.md`, "Renderers").
- **Two distinct oversight duties:**
  - _Active-change watch:_ judge each in-flight PR and prototype against
    `browser/AGENTS.md`, "Renderers" (including its "Before a port is repeated across
    views…" check), and the item's `Keep:` constraints below—not just against line counts
    or the active work list.
  - _Checkpoint census:_ at each checkpoint below, run a fresh, context-blind
    whole-codebase audit before refreshing this file. Do not rely on the active-change
    watch to spot untouched code.
- **An item is done when its owners are gone:** each item names the imperative owners
  (stores, controllers, module state, registries, handoffs) it deletes, and a PR that
  moves a view into Effect UI while its owner keeps deciding what it draws has not
  finished its item (`browser/AGENTS.md`, "Renderers", "Before a port is repeated across
  views…"). The PR's tests prove the interaction through its observable completion, not
  a frame count or a fixed timer.
- **Rotate sessions at checkpoints:** Start fresh implementer and overseer sessions after
  each checkpoint refresh rather than carrying heavily compacted multi-week transcripts
  across stages.

## Staged roadmap

### Stage 2: Shared runtime systems

Thread cards and modal dialogs both depend on runtime systems that read live DOM
synchronously (focus, open layers, drawn outlets, keyboard scopes), while Effect UI
commits on a microtask. Porting these shared systems before Stage 3 lets views retire
their old owners without keeping imperative handles or adapter layers. Items without a
`Waits on:` note can start once any dependency they name lands. Where an item needs an
Effect module not yet exported by `build/entries/effect-ui/entry.mjs` (`PubSub`,
`Schedule`, `FiberHandle`), land that export in the first PR that uses it so
review can confirm nothing smaller works (runtime and packages share `/vendor/effect-ui.js`,
making new exports "other growth" under `AGENTS.md`, "Growing the package interface").

- **Composition root, `leafServices`, internal buses, and parallel caches**
  (`application.ts`, `host/mounted.ts`, `host/leaf-services.ts`, `leaf.ts`, module setter
  hooks in `readings/authored-tree.ts`, `stage-integration.ts`, `dom/page-modes.ts`,
  `base/page-controls.ts`, `base/view-reveals.ts`, `records/history.ts`,
  `state/widget-output.ts`, `state/registry.ts`, `state/semantic-state.ts`, and
  `base/effect-runtime.ts`, plus the sites matched by the Checkpoint step 2 greps for
  `new CustomEvent(`, `Scope.makeUnsafe`, and listener registries): compose document
  services via `Context.Service` + `Layer.effect` instead of the `let` owner
  placeholders and `...args` forwarders in `application.ts`, global `mounted()`,
  side-effect setters, and eager `Scope.makeUnsafe()` Layers; move `leafServices` onto
  that typed `Layer` (replacing `Announce`'s `CustomEvent`) so its `Command.Service`
  layers stop calling `mounted()`; replace the `runtime` getter facade beside
  `runtimeAtoms` (`state/context.ts`), custom registries, internal `CustomEvent` buses,
  and manual WeakMap caches (`application.ts`, `state/tab-store.ts`) with
  `Atom.family`/`Atom.map`/`PubSub`/`Context.Service`. Some owners depend on each other
  in both directions (the overlay takes an open-thread action and hands its thread
  preview back to destinations, `application.ts`), so start with one complete interaction
  whose port shows which way the dependency should run. _Keep:_ pre-module scripts,
  `dom/geometry.ts` `ClipCache`, the overlay opt-out, and public DOM `CustomEvent`s
  (`lf-hold`, `lf-layout`, `lf-preview`, `lf-walk`, `lf-command-invoked`,
  `lf-presentation`, `lf-startup-failed`).
- **Identity as data, not elements** (`host/leaf-services.ts`, `host/widget-seat.ts`
  `makeSeatLayer`'s late-bound `bound`, `records/views.ts` marks written onto the
  `<tag>` `Seat` draws, `dom/css-anchors.ts`'s `part` restorer, `dom/reach.ts` lent
  `tabindex`): a service that needs only to know which widget asked finds it by the
  caller's scoped identity (its id with the page, message or drawing scope
  `state/widget-output.ts` distinguishes, since one id can occur in several) rather than
  its live element, and the view that draws an element draws the attributes on it, so no
  node Effect UI drew has a second writer. `bound` also carries holds, output
  publication, drawn-data reporting and widget events, whose producers are widgets
  (Stage 4); move both ends of each such channel together rather than leaving half of it
  on `bound`. Projection's provenance marks on each drawn datum node
  (`records/projection/data.ts`) move with their producers in Stage 4. _Keep:_ the
  provenance of a value a reader comments on across a keyed revision, which can replace
  the `Source` node while keeping the `Seat` (so key by scoped id, not by node);
  readings that anchor on words a widget drew; and author or third-party mutation of the
  page (`readings/passages.ts`, `margin-layout.ts`), which the DOM really decides.
- **Transport fibers, timers, cancellation, and typed errors** (`host/delivery.ts`,
  `host/state-feed.ts`, `host/live-leaves.ts`, `features/version.ts`,
  `transport/layer-client.ts`, `transport/notifications.ts`,
  `transport/interaction-log.ts`, `records/drafts.ts`, `host/since-seen.ts`,
  `host/sample.ts`, `leaf.ts`): replace uncleaned `setInterval` (`state-feed.ts`), raw
  `setTimeout` timers, manual `Effect.sleep` retries and string `"retry"` errors, manual
  concurrency flags, unaborted generation-counter `fetch` (`version.ts`), module-global
  `AbortController`s, and plain `Error` subclasses with `Schedule` + `Effect.retry`,
  `Queue` + scoped workers, `FiberHandle`, abort-signal `Effect.tryPromise`, and
  `Schema.TaggedError`. The same item retires `host/delivery.ts`'s `Effect.runPromise`
  outside `documentRuntime` (which `close()` can't interrupt), the promise-chain mutex in
  `host/state-application.ts`, and the counted semaphore in `host/sample.ts` (keeping
  its bound on concurrent sample loads). _Keep:_ the synchronous `keepalive` and
  `/api/state` boundaries listed in "Kept outside Effect UI by design", receipt-ordered
  Send before Undo, and delivery's race against admission.
- **Manual state-owner change tracking** (`base/snapshot.ts`,
  `state/semantic-application.ts` `FOLD_INPUTS`/`semanticEpoch`,
  `state/semantic-state.ts`, plus `share()` callers in `host/data.ts`,
  `host/widget-seat.ts`, `state/tab-store.ts`, `panel/page-status.ts`,
  `panel/panel-state.ts`, and `features/annotation-inventory.ts`): replace
  `FOLD_INPUTS`, `semanticEpoch`, written fold atoms, and `share()` with equality on
  what each view reads (`share()` deletes completely once Stage 3 retires
  `annotation-inventory.ts`'s `documentStage` path). _Keep:_ equality on what each view
  reads rather than a multi-layer derived-atom graph (Effect Atom 4.2.x lets a deeper
  atom read a stale parent in a diamond, so avoid one-atom-per-reading chains), and the
  synchronous cause of a focus move that held news reads (an atom holding `{at, cause,
  seq}` can carry it).
- **Post-draw work inside the tree** (`host/widget-seat.ts`, `readings/authored-tree.ts`,
  `records/projection/presentation.ts`, `lib/failure.ts`, `readings/syntax.ts`): move
  work that follows a draw into the tree that draws it, where it can run from a Mount or
  `Renderer.onFlush`, rather than from a document stage of Leaf's own. Candidates:
  `projection:chrome` marks drawn by `Seat` from an `Atom.family`, as it already draws
  declared marks; `HoldPresentation` holds kept in `SeatRoot`'s `Model` instead of
  `makeSeatLayer`'s `queuedHolds`; one failure view in place of `lib/failure.ts`'s
  imperative box beside `Seat`'s and the failure node `Seat` adopts; and one code-dressing
  pass in place of the boot-time `dressCode` in `records/widget-loader.ts` beside the
  `CodeBlock` Mount (with the `tokenizing` WeakMap that de-duplicates them). Two limits
  shape each move: `Renderer.onFlush` skips a flush with no renderer writes and the
  flush that registered it, so work triggered by an authored DOM edit or by output with
  no drawn consumer still needs its own trigger; and installation awaits `dressCode`'s
  completion, which the Mount discards today. This changes no readiness promise;
  `earlyPendingTasks` and `pendingPublish` stay with the Stage 3 scheduler item.
  _Keep:_ focus preserved deepest-first across a `Seat` redraw, and every completion
  signal a caller awaits today.
- **Small cuts with no user-visible change:** the `lf-page-interface` promise collector
  (`readings/presentation.ts` `settlePageInterface`, whose `detail.present` only tests
  call; keep the event); `page.nodes` beside `pageSourceAtom` as two current values of
  the page's source (`records/leaf-root.ts`; keep `tree.revise`, which draws the
  revision); the widget metadata Map plus per-tag epoch (`state/widget-output.ts`) as
  one atom family; the quick-shortcuts preference's cached variable, CustomEvent and
  invalidation atom (`dom/keyboard/bindings.ts`) as one atom; the identical language
  detection in `lf-code` and `lf-text-document`; the unused snapshot `round` argument
  (`base/snapshot.ts`); and the stale `lazy.js` mount-order comment
  (`records/widget-loader.ts`).
- **SVG `href` precedence** (`readings/authored-tree.ts`): the attribute conversion lets
  an `xlink:href` written after `href` override it, so an icon or link with both can
  draw the wrong target; explicit `href` wins regardless of order.
- **Guidance that prescribes the forms this file retires** (`browser/runtime/AGENTS.md`,
  "State, data, and coordination"): it tells new code to take `readAtom` for a one-shot
  reading outside a tree and to wait on the presentation promises after a change, so
  agents following it write new owners of the kind this roadmap deletes. Rewrite those
  passages so new code reads inside a component or atom, and a gesture that moves the
  user returns a post-commit `HtmlCommand` (`focus`, `scrollIntoView`, `measure`), with
  this file listing the older sites. The frame-pass rule stays until the render-gate
  decision below; `lf-hold`, `keeps.js` and `ErrorEvent` are contracts of their own.
- **Placement, layer stack, focus handoff, and `state/kept.ts`**
  (`records/thread/anchor-placement.ts`, `dom/focus.ts`, `dom/layer-stack.ts`,
  `state/kept.ts` and its callers `details-shelf.ts`, `anchor-controls.ts`,
  `anchor-note-view.ts`): drive placement, open layers, and focus handoff from reactive
  state instead of live DOM queries and synchronous settle-on-read; remove
  `dom/layer-stack.ts`'s duplicate `changeListeners` beside `layersMoved`; retire
  `state/kept.ts`. The press lifecycle (`dom/press.ts` `onPress`/`onPressAway`) and the
  `retainUserIntent` guard (`dom/user-intent.ts`) move here too, with `dom/focus.ts`
  `onCurrentLocation` (which reports where focus came from and why it moved, as replies
  need to tell Tab into an empty reply from Tab within it), as interactions rather than
  facts: prove each with an outside drag, Tab entry, and a completion arriving after the
  reader has moved elsewhere. The layer stack moves a Leaf modal under an open authored
  popover to keep the popover open (`dom/layer-stack.ts`); letting the browser close it
  instead is this item's call on a rare path (the reader reopens the popover; drafts and
  a surviving focus destination are kept), which the maintainer may reverse. _Waits on:_
  maintainer decision on Stage 2 systems-first ordering. _Keep:_ focus restoration
  across redraws and closed layers without clearing held news on incidental focus
  returns.
- **Unified `KeyScopes` service and Mount** (`dom/keyboard/scopes.ts` `DeclareKeys` /
  `standKeys` / `keys`, `effect-widget.ts` `Contribute`, `base/command-declaration.ts`,
  `panel/page-map-dialog.ts`, `panel/page-keys/command-reference.ts`): provide one root `KeyScopes` `Context.Service` (or
  `shares`/`collects` provider) in `readings/effect-root.ts` backing one typed Mount
  shared by chrome, controls, and `Contribute`, dropping `Schema.Any` casts, per-scope
  `MutationObserver`s, and sync `refs.lookup`. _Waits on:_ maintainer decision on Stage 2
  systems-first ordering and on `?` command-reference scope; independent review or
  maintainer approval ("other growth") if exporting a public service on
  `/runtime/effect-widget.js` or expanding `Contribute`. _Keep:_ Leaf's central register
  (command catalog, hint badges, `aria-keyshortcuts`, shadow-DOM scope climbing, Escape
  ladder), host-element promotion, `keys.also`, widget field validation, and optional
  `margin` entries.
- **Editing and composition session** (`annotations/composing/input.ts`, `selection.ts`,
  `surface.ts`, `text-field.ts`, `field-frame.ts`, `annotations/reactions.ts`,
  `dom/widget-elements.ts` `responseAction`): own the live editing session, destination,
  and hold action in one reactive owner; replace `<leaf-text>` custom-element
  slots/imperative methods and `Adopt` with a `ComposerField` component (CodeMirror 6
  `Mount.makeStream`, light-DOM slots, `data-lf-*` attrs) and `AnchoredComposer` /
  `ReactionPalette` in the chrome root so seats stop reparenting `.lf-fab-bar`.
  _Waits on:_ maintainer decision on Stage 2 systems-first ordering, plus review or
  maintainer approval if replacing `wireInput` changes the public package interface.
  Replies already draw a fresh field per surface, restored from the one before
  (`restore(from)`, #8877, where the maintainer accepted that an input-method conversion
  in progress during a seat move is committed as typed); the floating composer still
  moves one `fabInput` node created at import (`composing/selection.ts`,
  `composing/surface.ts` `move(outlet, fabBar, null)`), whose input must stay
  uninterrupted when a refresh removes or reorders the file under it
  (`tests/browser/threads/test_seated_threads.py`). Taking the reply form for the
  composer changes that, so it goes to the maintainer with the case.
  _Keep:_ draft, caret, and CodeMirror undo across floating-to-inline seating and
  shelf/drawing entries, closed-shadow focus atomicity, and synchronous `fabRest` updates
  during scroll.

### Stage 3: Surfaces, document scheduler retirement, and one chrome root

Ordered after Stage 2 so each surface retires its imperative controller and handoff in
the same change.

- **Thread cards and package thread readers** (`records/thread/thread-card.ts`,
  `inline.ts`, `primary-reader.ts`, `held-news.ts`, `message-edit.ts`, `threads.ts`,
  `annotation-overlay/thread-preview.ts`): replace `ThreadView`, `ThreadSeat`,
  `ResolvedThreads`, `PrimaryReader`, and `threadInputAtom` handoff on top of Stage 2's
  placement and composition owners (package outlet contract decided in Open maintainer
  decisions; `ThreadCards`' keyed composition, which `lf-diff` uses, can change
  internally; `ThreadPart`'s nominated outlets wait on it). Owners deleted: `ThreadView`
  (its view state into the thread's `Model`; its nodes, animations, callbacks and root
  handles exist only for the imperative owner and go with it), `ThreadSeat`'s splice of
  per-thread roots into outlets other roots drew (`records/thread/surfaces.ts`
  `registerThreadSeat`, `inline.ts` `setChildren`, and the rescue before a root tears
  down), the per-message root in `primary-reader.ts`, the imperative `newsNotice()`
  beside `newsNoticeView`, and `inline.ts`'s imperative `<details>`. Acceptance case:
  send a reply while the thread receives news; the sent words draw at once, the news
  leaves the next draft and caret intact, and the reply-node adoption and the thread's
  presentation ticket are gone. _Keep:_ held-news stability, landing after send, focus
  on summary when folding, and reply words/caret/undo across seat moves.
- **Margin clusters** (`annotation-overlay/margin-projection.ts`,
  `margin-cluster-view.ts`, `margin-carriers.ts`, `margin-roving.ts`): port into a keyed
  Effect UI collection inside the chrome root. _Keep:_ keyboard focus when pins open and
  regroup.
- **Imperative DOM mutations into Effect-owned trees** (`features/inline-contributions.ts`,
  `features/contribution-controls.ts`): render message contributions inside
  `Seat`/`ThreadMessage` and share one declarative `ContributionControl` view across
  `PageMap` and margin clusters, deleting the `WeakMap` DOM pool. _Keep:_ focus survives
  margin rail/pin transitions via keyed reconciliation in one chrome tree.
- **Document scheduler and legacy reactive owners** (`state/semantic-state.ts`,
  `base/presentation.ts`, `base/state-atom.ts` `AtomRead`, `dom/repaint.ts`): retire
  `documentStage`, `createDocumentPass`, and the two-microtask flush workaround once
  document readers, provenance, threads, and annotations run inside Effect UI owners.
  With them go the publications, region tickets and seals in `base/presentation.ts`,
  `afterDraw` (`readings/effect-root.ts`) and the painter list in `dom/repaint.ts`.
  `afterScript` retires as its callers move, since some of its callbacks do work of
  their own, such as giving back a refused send's words. `Seat`'s
  `syncReadiness`/`readyHold`/`producerHolds`, `earlyPendingTasks` and `pendingPublish`
  tell inspection a connected widget still has work, so they go only once the
  render-gate decision's delayed-widget demonstration passes. A gesture that moves the
  user returns `HtmlCommand.focus`, `scrollIntoView` or `measure`, which run after
  commit, rather than waiting on a presentation promise. Each caller of a whole-page or
  whole-application wait (`state/semantic-state.ts`) moves to the narrowest wait that
  keeps its result, which is this item's call; reply landing, projection and deferred
  arrivals already wait on narrower things. A caller whose visible result would change,
  such as revealing a hidden widget (`dom/widget-elements.ts`), goes to the maintainer
  with a before and after, including a lazy destination and one whose geometry changes.
  _Keep:_ the completion boundaries for dependent readers (`pageReadiness` and lazy
  datum hydration).
- **Markdown rendered as data** (`lib/markdown.ts` `paintMarkdown`): have Leaf's
  Markdown produce `Source` data that `drawSource` draws, rather than DOM a Mount
  splices in. _Keep:_ Leaf's parser, its parity with the Python renderer, and its three
  readings of raw HTML: draft and user Markdown show tags literally (a user typing
  `<b>x</b>` sees the tags), checked authored Markdown can keep them, and file Markdown
  filters unsafe markup. `dom/dom-children.ts`'s reconciler and `lf-text-document`'s
  viewport colouring retire with their last consumers in Stage 4, and the arrival
  decorators stay for open-ended authored content.
- **One chrome root and remaining imperative chrome shells:** consolidate all
  `mountChrome` sites (`FloatingPanelView`, `PageMap`, `CommandReference`,
  `PageInspection`, `PreviewFace`, `MarginCard`, `BoxHint`, `CompositionFrame`,
  `ThreadCardView`, `ThreadMessage`) into one chrome root—keeping the merge of `PageMap`,
  `CommandReference`, and `PageInspection` parked until after Stage 2's layer stack,
  focus handoff, and `KeyScopes`—and port the remaining imperative shells and `keys()`
  callers:
  - Media lightbox (`records/media.ts`, imperative `<dialog>` + `keys()` -> `MediaViewer`
    with `h.dialog.modal(open)` + lazy PhotoSwipe Mount). _Keep:_ `showNativeLayer` modal
    handling and offline-export inclusion.
  - Drawing ink, thumbnail canvas, and area capture (`composing/drawing-ink.ts`,
    `drawing-context.ts`, `region-selector.ts` -> `Component.lazy` `RegionSelector`,
    declarative `h.canvas` + Mount removing `Adopt`, `h.svg` over `paintSet`). _Keep:_
    active-stroke responsiveness and `paintSet` scroller-clipping frames.
  - Design legend, writing beacon, and surface drag grip (`annotations/design.ts`,
    `writing-beacon.ts`, `surface-grip.ts` -> conditional chrome children + `SurfaceGrip`
    Mount). _Keep:_ read-before-write batching and `onNear` viewport virtualization.
  - Document block controls, heading links, and copy buttons (`records/block-controls.ts`,
    `code-copy.ts`, `heading-links.ts`, `transport/copy-control.ts` `copyControl`/`wireCopy`
    -> `.lf-block-controls` child using `PresentCopy`). _Keep:_ first-child stacking order
    in `chromeRoot` and sticky-header cut frames.
  - Margin bars and change redline card (`features/margin-bars.ts` -> `ChangeRedlineCard`
    and `MarginBars` over `paintSet` Mount). _Keep:_ `paintSet` placement.
  - Preview host and `Adopt` (`annotations/preview.ts`, `preview-face.ts` -> `PreviewHost`
    with positioning/popover Mount and view functions replacing `Node` adoption; the
    module-level state in `preview.ts` and its measuring loop move into `PreviewHost`). _Keep:_
    pointer hover over previews inside open modal `<dialog>` top-layer inertness (WCAG
    1.4.13); **waits on maintainer** if relaxing modal hover.
  - Key-badge layers and Go-to jumps (`readings/key-badges/*`,
    `panel/page-keys/go-to-sequence.ts`, `composing/target-picker.ts`,
    `dom/keyboard/key-sequence.ts` -> `goToJumps` in chrome root, retire plain-DOM
    `paintKeySequence`, keep dense hint maps in a Mount; page search's run counters and
    timer-sliced batches in `target-picker.ts` -> a query-keyed stream that still advances
    at once to the requested match). _Keep:_ `chip-seats.ts`
    one-turn draw-measure-place collision avoidance.
  - Panel and status shells (`panel/floating-panel.ts`, `panel-keyboard-controller.ts`,
    `annotations/annotation-layer.ts`, `panel/page-status.ts`,
    `transport/notifications.ts` -> declarative bindings, `DeclareKeys` on `.lf-fp-opened`,
    reactive `liveEl`, `toneProbe` Mount, retiring `floating-panel.ts`'s `afterCommit`
    hook). The panel's views are already components, but its state is a reducer store
    outside them (`panel/panel-state.ts`) that repeats the components' messages while
    the panel component's `Model` holds two fields (`panel-view.ts`); the store moves
    into that `Model`, with a hosted provider or `UiAtom` for what key handlers and
    history write. _Keep:_ `version.ts` `<head>` activation coordinating favicon/title updates and
    capture-phase run-of-clicks ordering.

### Stage 4: Kernel `lf-suggestion`, bundled widgets, and testing idioms

Ranked below core runtime work (`AGENTS.md`, "Current focus").

- **Kernel `browser/widgets/lf-suggestion.ts`:** move onto `Contribute` (deleting the sole
  remaining `run:` callback), remove `Reflect.set(host, "decide", ...)`, and stop querying
  own `<lf-old>`/`<lf-new>`.
- **Bundled package widget non-idioms (`packages/`):**
  - _Imperative DOM and dual attribute ownership:_ `lf-draft.ts`, `lf-options-addition.ts`,
    `lf-playground.ts`, `lf-prose-diff.ts` / `prose-diff.ts`, `lf-text-document.ts`
    (including duplicate hand-rolled tab strip), `lf-toc.ts` (`details.open`),
    `lf-sample.ts` (`<dialog open>`), `lf-diff.ts` (`details.open`, `data-lf-cut`).
  - _`MutationObserver` and rendered-DOM read-back:_ `lf-deck.ts` (`data-lf-focus-within`),
    `lf-motion.ts` (`<video>` discovery), `lf-trace.ts` (`[data-lf-datum]`), and CSS
    selector strings in `Contribute` `control:` instead of `Html.ref` across `lf-deck`,
    `lf-code`, `option-face`, `lf-options`, `lf-motion`, `lf-playground`, and `lf-trace`.
  - _Impure `init` and `view`:_ scratch DOM creation in `view`/`init` (`lf-code`,
    `lf-text-document`, `lf-options-addition`, `lf-playground`), module ID counters
    mutated in `init` (`lf-tabs`, `shot-component`, `lf-file-editor`, `lf-file-tree`), and
    `markdownReady()`/`readAtom`/storage reads in `init`/`view` (`lf-activity`,
    `lf-options`, `lf-deck`, `lf-tabs`, `lf-draft`).
  - _Legacy hooks, leaked cleanups, and inconsistent patterns:_ sole `rowWalk`
    (`option-face.ts`), `lf-board.ts` bypassing `Announce` with a detached `<button>`,
    dropped `declare(...)` cleanups (`lf-diagram`, `lf-chart`, `lf-text-document`,
    `lf-trace`), sequence-counter and bounce Mounts, `Subscription.make` as
    `onPropsChange`, raw listeners duplicating `HtmlSubscription`, imperative
    `showPopover`/`hidePopover` vs `.popover("auto", open)`, and legacy imperative
    builders in `browser/runtime/lib/` (`offer`, `offerAction`, `el`, `rove`,
    `iconElement`, `paintMarkdown`) once chrome ports finish.
- **Widget-to-Leaf channels as Effect channels** (`effect-widget.ts` `declare()` copying
  `lf*` properties onto the host, `lfPreview`, the `drawn` events widgets dispatch for
  data they just rendered, `failSoft(el)`, `elementById` beside `sourceById` in
  `widget-api.ts`, and `lfSourceNode` read by `lf-toc`): carry what a widget tells Leaf
  through `defineWidget` (`report`/`collects` as `WidgetOutput` does, a
  `Command.Service`, `$.emit`) rather than through its element. For each channel, name
  its producer, its consumer and the public behavior kept before moving it. Widget
  rework weighs nothing; a new channel on `/runtime/effect-widget.js` is
  package-interface growth (`AGENTS.md`, "Growing the package interface"). _Keep:_ the
  events authored pages use: a page sends `lf-announce` on `window`, and Leaf sends
  `lf-page-interface` on `document`, also on pages with no widget.
- **Testing idioms (`tests/runtime/`, `tests/AGENTS.md`, `browser/types/tsconfig.json`):**
  adopt `HtmlScene` for rendered views (missing on `lf-card`, `option-face`,
  `lf-diagram`, `lf-prose-diff`, `lf-worktree`, `lf-worktree-diffs`, `MarginCard`, and
  widgets with `Story`-only tests) and `HtmlPlay` + `TestHost` + `TestClock` for mounted
  multi-component and timer flows (retiring raw `setTimeout` waits), include
  `tests/runtime/` in TypeScript checking, and document Effect UI testing patterns in
  `tests/AGENTS.md`.

### Upstream Effect defects and candidate workarounds

- **Tracked upstream issues and vendor seams:** follow `Effect-TS/effect#11584`, `#11759`,
  and `#11760`, and file remaining standalone-reproduced ledger entries (including the
  `sharedRun.js` `byBound` and `kernel.js` `dirty.byPath` tree-indexing seams in
  `build/vendor.mjs`, which keep Effect UI's dirty-ancestor and bound-child reader lookups
  from scanning the whole tree—bound children: `lf-board`, `shot-component`, and any
  package's `Component.childMany`) in maintainer-approved batches. The next candidate
  is the `vendor.mjs` seam for a settled lazy child keeping removed nodes alive, which a
  plain `Component.lazy` repro looks able to show. Keep the selection-preserving
  `replaceData` seam in `build/vendor.mjs` unless a Leaf design replaces it; since
  `keepSelectionAcross` (`records/history.ts`) also restores the selection, test a
  revision that edits the same text node beside selected words without the seam to
  learn which of the two holds it.
- **Candidate uncataloged workarounds (verify standalone per `browser/AGENTS.md`,
  "Renderers", before tagging as Effect faults):**
  - `HtmlSubscription.keySequences` has no precedence by focus: with two nested
    components that each list `j`, the inner one alone answered whether focus was on
    the outer or the inner button (Effect 4.2.1, `HtmlPlay`).
  - `base/effect-runtime.ts`: `Logger.make` + `setTimeout` filtering Error-level logs for
    boundary-handled failures (`Renderer.mount` `fallback` handles them, yet Effect UI
    still logs at Error level; `host/widget-seat.ts` `handleFailure` reports via
    `lib/failure.ts` `reportFailure` in a microtask).
  - `lib/effect-helpers.ts`: `Contents` single-slot `Html.component` with `as never` cast
    returning sibling arrays (Effect UI `Html` has no `h.fragment`).
  - `base/command-declaration.ts`: `sameDrawnKeys` ref-swap wake (Effect UI does not
    re-notify a Mount when an `Html.Ref` moves) and synchronous
    `Effect.runCallback(refs.lookup)`.
  - Pervasive `Equal.byReferenceUnsafe` / `strictRef` wrappers and dummy sibling nodes for
    attaching multiple Mounts to one surface.

## Open maintainer decisions

- **Port shared systems (Stage 2) before finishing thread cards and dialogs** (_blocks:_
  Stage 2 systems items and Stage 3 start): port placement, composition session,
  held-news/focus, layers, and keyboard first (recommended; includes a package contract
  letting widgets compose keyed thread children rather than nominating DOM outlets), vs
  land the direct-card proof with adapters, vs stop moving thread surfaces.
- **Command reference (`?`) scope** (_blocks:_ Stage 2 `KeyScopes`): list every surface's
  keys (keeps closed-surface registration in `PageMap` and `CommandReference`) vs list
  only what works where `?` was pressed.
- **Render gate's settled model** (_blocks:_ Stage 4's move of packages off
  `lib/frame-pass.js`): may `leaf page check --render` and the screenshot checks capture
  a page whose delayed widget work hasn't finished? Today they count frames, resize
  deliveries, holds and preparations, which Python reads (`render_checks.py`), and
  `src/leaf/source/js_lint.py` refuses raw `requestAnimationFrame`/`ResizeObserver` in
  packages so their work stays countable; that refusal is the author restriction a
  change would lift. If inspection stays deterministic, show completion on a delayed
  widget by the new means before removing the counted path or its guidance.
- **Host attributes from widgets** (_deferred cutover polish_): let widgets report host
  attributes to `Seat` (as `WidgetOutput` does), retiring `lf-<tag>:has(...)` host styling
  (`browser/AGENTS.md`, "Renderers").
- **No-JS `--runtime` export painter** (_deferred cutover polish_): decide whether
  `--runtime` exports still run server-side `mark_declared` painting when JavaScript is
  disabled (`src/leaf/pages/exporting.py`).
- **Published site static HTML** (_deferred cutover polish_): decide whether
  `dev/leaf_dev/commands/site/_build.py` should emit pre-JS static HTML for `docs/` and
  `leaf.page`.

## Next checkpoint

**Trigger:** Reassess when Stage 2's items without a `Waits on:` note have landed, when
the maintainer decides the Stage 2 shared-systems question, or after six transition PRs
since this refresh—whichever arrives first—and at the end of
every stage thereafter.

**Checkpoint procedure (run by the overseer before starting the next stage):**

1. **Blind whole-codebase census in a fresh session.** Run a read-only audit of
   `browser/runtime/`, `packages/`, `tests/runtime/`, and `build/` against
   `node_modules/effect/ai-docs/src/90_ui/`. Give the auditor only the Goals section of
   this file, `AGENTS.md`, `browser/AGENTS.md`, and current `main`—do not pass the staged
   roadmap or any session's open-items list until after the auditor delivers its
   independent gap list.
2. **Structural check on `main`.** Run the counts below and record them in the refresh
   commit's message so the next checkpoint has a baseline:
   - the ledger grep (`browser/AGENTS.md`, "Renderers")
   - `git grep -n 'mountChrome(' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'customElements\.define(' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'documentStage(' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'holdRendering' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'new CustomEvent(' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'Scope\.makeUnsafe' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'new MutationObserver' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'setInterval\|setTimeout' -- browser/runtime/ ':!*.js'`
   - `git grep -nE 'new (Weak)?(Set|Map)<[^>]*Set<\(|new Set<\(' -- browser/runtime/ ':!*.js'`

   The ledger records only where Leaf works around Effect; these help the census find
   owners Leaf keeps outside the trees:
   - `git grep -nw 'readAtom' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'registry\.subscribe(' -- browser/runtime/ ':!*.js'`
   - `git grep -n 'createElement(' -- browser/runtime/ ':!*.js'`
   - `git grep -nw 'Adopt' -- browser/runtime/ ':!*.js'`
   - `git grep -nE 'afterDraw\(|when(Document|Application|CurrentRegions)Presented\(' -- browser/runtime/ ':!*.js'`
   - `git grep -nE 'new Weak(Map|Set|Ref)' -- browser/runtime/ ':!*.js'`

   Also check whether `tests/runtime/dom.mjs` still sets `"production"`, whether
   `state/kept.ts` still exists, and review imperative `keys()` callers and
   `document.createElement` chrome shells as part of step 1's census.

3. **Sweep `Revisit when:` conditions and open decisions.** Check whether any landed
   change satisfied a revisit condition in "Kept outside Effect UI by design" or retired
   the premise behind an open decision.
4. **Refresh this file and rotate sessions.** Delete finished items, file newly discovered
   gaps into the right stage, update Open maintainer decisions and Next checkpoint for the
   upcoming stage, land the updated `notes/effect-ui-transition.md`, and start fresh
   implementer and overseer sessions from the refreshed file.
