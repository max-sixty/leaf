# Effect UI transition

This document is the shared roadmap for Leaf's move onto idiomatic Effect and Effect UI.
Implementer and overseer sessions work from this file rather than keeping separate plans
in private memory or chat summaries.

## Goals and target end state

Make Leaf's browser runtime and bundled packages read as an ordinary Effect and Effect
UI application, following `node_modules/effect/ai-docs/src/90_ui/` and
`node_modules/effect/AGENTS.md`. Port acceptance rules, the `Works around Effect:`
ledger, and upstream Effect request criteria live in `browser/AGENTS.md`, "Renderers";
escalation gates, speed growth (`!`), and prioritization live in `AGENTS.md`, "The
maintainer decides", "Responsiveness", and "Current focus".

Target architecture:

- **Two Effect UI roots per page, sharing one `AtomRegistry`:** `AuthoredTree` + `Seat`
  in `<body>` for authored page content and widgets, and one chrome root for Leaf's own
  UI. Page content and chrome stay separate roots because Effect UI has no DOM portal
  and a root clears its container.
- **State in Effect Atom and component Models:** single-component state lives in
  `Model`; shared page state lives in Effect Atoms and derived selections
  (`Atom.family`, `Atom.map`) rather than manual listener registries, weak caches, or
  epoch counters.
- **Runtime services and lifetimes in Effect:** document services compose via
  `Context.Service` and `Layer.effect` rather than circular boot thunks, global
  singletons, or side-effect setters; background work and retries use `Schedule`,
  `Queue`, `FiberHandle`, abort-signal `Effect.tryPromise`, and `Schema.TaggedError`.
- **Single-owner DOM and keyboard scopes:** Effect UI owns every node inside its trees,
  with no runtime module splicing nodes into Effect-rendered DOM; chrome and widgets
  declare keyboard scopes through one shared `KeyScopes` mechanism.
- **Effect UI dev checks on in tests:** Node runtime tests and CI run Effect UI's
  development invariant checks (`devOn.js`), while `build/vendor.mjs` keeps
  `"production"` for shipped browser bundles.

### Kept outside Effect UI by design

Each boundary below stays imperative unless its revisit condition fires. A boundary
covers only the code it names; code beside it that serves another purpose is an item in
the roadmap.

- **Pre-module boot scripts** (`browser/runtime/prepaint.ts`,
  `browser/runtime/bootstrap.ts`, `browser/runtime/base/document-inputs.ts`): run before
  ES modules load. Modules read the globals they publish (`window.lfStorage`,
  `lfRootState`, `lfDocumentLifetime`) through the composition root's platform Layer
  (Stage 2), not as globals. _Revisit when:_ delivery stops needing pre-module
  carry/prepaint.
- **Synchronous `keepalive` delivery and `pagehide` flushes** (`postEvent`, draft
  flush): need synchronous `fetch(..., { keepalive: true })` rather than Effect's
  `HttpClient` (`effect/http`). _Revisit when:_ browser unload delivery no longer
  requires synchronous `keepalive`, or a probe shows a request that Effect's
  `FetchHttpClient` starts from `pagehide` (it passes `keepalive` to `fetch`) arriving
  after the page exits.
- **Synchronous scroll, WAAPI, and pointer hot paths** (`dom/scrolling.ts`,
  `dom/motion.ts`, `dom/press.ts`, `dom/geometry.ts` `ClipCache`): must complete inside
  the input task. _Revisit when:_ Effect UI exposes synchronous frame-pass hooks.
- **Script scroll writes (`dom/arrivals.ts` patches of `scrollTo`, `scroll`, `scrollBy`,
  the `scrollTop`/`scrollLeft` setters and `scrollIntoView`)**: hear a scroll a script
  writes in the task that writes it. The `scroll` event comes after a frame callback's
  write has painted and doesn't say a script made it, so reach marks and `scrolling()`
  would miss it, and bundled widgets write scroll positions through the platform. Chrome
  reveals go through `leafHost`'s `scrollIntoView` and need no patch. _Revisit when:_
  the platform reports a script's scroll write before the next paint.
- **Layer-opening patches (`dom/layer-stack.ts` patches of
  `HTMLDialogElement.prototype.showModal` and `HTMLElement.prototype.showPopover`)**:
  record each top layer as it opens, in order, with a scripted opening's `source` taken
  from the call (the `toggle` event retargets a source inside a shadow root to its
  host), including a layer a script opens in a shadow root whose `toggle` Leaf can't
  hear. Effect UI's `h.dialog.modal` and kit popups and Leaf's `showNativeLayer` open
  through the same methods, so the patch records their entries synchronously too.
  _Revisit when:_ the platform reports every top-layer opening, with its source, across
  shadow roots.
- **Late lifecycle events for authored scripts (`records/leaf-root.ts`
  `runHeadScripts`)**: authored scripts run after the page's tree commits, so while
  they run `document.addEventListener` and `window.addEventListener` are swapped to give
  a listener for `DOMContentLoaded` or `load` one late delivery once that event has
  fired. _Revisit when:_ authored scripts run
  before the page's tree commits.
- **Raw `/api/state` poll adoption** (`host/state-feed.ts` `readState`): full
  `Schema.decode` of trusted server polls adds linear work per poll without catching
  untrusted input. _Revisit when:_ `/api/state` accepts untrusted sources or Effect
  schema decoding becomes negligible on large pages.
- **Arrival painting of copy and quiet declarations (`dom/arrivals.ts` `watchArrivals`
  from `records/code-copy.ts` for `[data-lf-copy]` and authored `pre > code` blocks, and
  from `records/native-content.ts` `watchQuietWords` for `[data-lf-quiet]`)**: producers
  of `[data-lf-copy]` and `[data-lf-quiet]` are open-ended (authored HTML, live
  revisions, thread messages, and widgets), so keeping painting in Leaf avoids repeating
  copy and quiet boilerplate in every widget (`AGENTS.md`, "Keep the package interface
  small"). `watchArrivals`'s other callers are Stage 2's "Registrations from Mounts" and
  "Scroll reach". _Revisit when:_ the maintainer changes what `data-lf-copy` or
  `data-lf-quiet` declares.
- **Shadow-tree CSS anchor `part` restoration (`dom/css-anchors.ts` `keepParts`)**:
  document chrome anchors to elements inside third-party or authored open shadow trees
  (never Effect UI light DOM) through document `::part(lf-aN)` rules, and keeps the part
  across that shadow tree's own renders. _Revisit when:_ CSS Anchor Positioning reaches
  across shadow boundaries without document `::part()` rules.
- **CSS Custom Highlights (`CSS.highlights` in `annotations/anchor-paint.ts`,
  `annotations/composing/target-picker.ts`, `browser/widgets/lf-suggestion.ts`,
  `packages/default/widgets/lf-text-document.ts`)**: a highlight marks `Range`s over
  text rather than nodes a view draws, so commented and found words are marked without
  wrapping them, and Effect UI has no highlight API. Where the code that computes the
  ranges becomes a component, it sets and deletes its highlight from a Mount or
  Subscription. _Revisit when:_ Effect UI gains a highlight API.
- **Relative timestamps (`browser/runtime/age.ts`, `<lf-age>`)**: stays a platform
  custom element so it upgrades in any template (shadow trees included) while keeping
  the author's written words quotable (`browser/runtime/age.ts` header). _Revisit when:_
  `<lf-age>` needs Effect UI context or causes tree friction.

## How implementer and overseer sessions work from this file

- **Single source of truth:** When a PR finishes an item, removes a premise, or exposes
  a new unidiomatic seam, update this file in the same change (delete completed items;
  git history keeps them). Any session that uncovers an Effect gap outside its own task
  adds the gap to the appropriate stage here.
- **Deliberate boundaries vs. departures:** A boundary kept imperative on purpose goes
  under "Kept outside Effect UI by design" with its revisit condition; a departure from
  Effect's form goes in the ledger (`browser/AGENTS.md`, "Renderers").
- **Two distinct oversight duties:**
  - _Active-change watch:_ judge each in-flight PR and prototype against
    `browser/AGENTS.md`, "Renderers" (including its "Before a port is repeated across
    views…" check), and the item's `Keep:` constraints below, rather than against the
    active work list.
  - _Checkpoint census:_ at each checkpoint below, run a fresh, context-blind
    whole-codebase audit before refreshing this file. Do not rely on the active-change
    watch to spot untouched code.
- **An item is done when its owners are gone:** each item names the imperative owners
  (stores, controllers, module state, registries, handoffs) it deletes, and a PR that
  moves a view into Effect UI while its owner keeps deciding what it draws has not
  finished its item (`browser/AGENTS.md`, "Renderers", "Before a port is repeated across
  views…"). The PR's tests prove the interaction through its observable completion, not
  a frame count or a fixed timer.
- **Judge a change by whether it makes the code canonical:** a change is progress when
  it leaves each fact and behavior with one owner in Effect's own form (state in a
  `Model` or an Atom, services in a `Layer`, nodes owned by the tree that draws them)
  and deletes the path it replaces. Line counts are only a first screen for that
  question: a change that adds much more code than its item expected, or removes much
  less than it claims, is checked for an old path kept beside the new one or an owner
  left in place, and fixed or brought to the maintainer if it has either. Past that
  screen, no review, option or stopping point turns on a line count.
- **Rotate sessions at checkpoints:** Start fresh implementer and overseer sessions
  after each checkpoint refresh rather than carrying heavily compacted multi-week
  transcripts across stages.

## Staged roadmap

Most of what remains has one cause: an owner outside the trees decides what a surface
draws, then pushes props into a root of its own (`mountChrome`), splices nodes into an
outlet another root drew, or paints marks onto nodes another owner draws. Such an owner
needs scheduling and waits beside Effect UI's flush (the document pass, `afterDraw`
waits, focus holds around each draw, repaint painters, reads of drawn DOM back as
state), and those bridges go in the change that makes its surface a component that
reads atoms.

### Stage 2: Shared runtime systems

Thread cards and modal dialogs both depend on runtime systems that read live DOM
synchronously (focus, open layers, drawn outlets, keyboard scopes), while Effect UI
commits on a microtask. Porting these shared systems before Stage 3 lets views retire
their old owners without keeping imperative handles or adapter layers. The maintainer
chose this order for the thread systems: one owner for where a thread is drawn, then the
comment box's editing session, then held news's release with its focus handoff, each
landing on its own and deleting the path it replaces, before Stage 3 redraws the thread
cards on them. The same pick approves a change to the package contract: a widget
declares which of its outlets currently offers a thread, and widgets that offer an
outlet only in some states change with it. The direct-card proof (branch
`proof-diff-direct-thread-cards`) stays the target design for the cards and is kept for
reference. The composition root and the items before the thread systems wait on nothing
and can proceed beside them. Items without a `Waits on:` note can start once any
dependency they name lands. Where an item needs an Effect module not yet exported by
`build/entries/effect-ui/entry.mjs` (such as `PubSub` or `Feature`), land that export in
the first PR that uses it so review can confirm nothing smaller works (runtime and
packages share `/vendor/effect-ui.js`, making new exports "other growth" under
`AGENTS.md`, "Growing the package interface").

Three facts bound the idiomatic forms below. The page tree and the chrome are separate
roots: a provider in one can't `collect` reports from the other, and a stateful Layer
provided to each builds two instances. So state both roots read (where a thread stands,
the outlets widgets offer, key rows, contributions) lives in one document-lifetime atom
or service that the composition root gives both roots, written from the Mount or Command
that declares it and withdrawn when that unmounts. `HtmlCommand.focus` resolves a ref
only within the component that issues it, so a gesture that lands somewhere else writes
where it lands, and the component that draws that place focuses it once it draws, if the
request is still current (`retainUserIntent`'s conditions). The first item that draws in
the one chrome root (the editing session's `AnchoredComposer`) creates that root in an
empty container of its own beside the chrome that still mounts separately, and each
later port joins it.

- **Composition root, services, configuration and internal buses** (`application.ts`,
  `browser/leaf.ts`, `host/mounted.ts`, `host/leaf-services.ts`, `check-api.ts`,
  `threads.ts`, `widget-api.ts`, `base/effect-runtime.ts`, `readings/effect-root.ts`,
  `stage-integration.ts`, `state/context.ts`, `state/registry.ts`, `state/presence.ts`,
  `state/tab-store.ts`, `state/widget-reading.ts`, `state/widget-output.ts`,
  `base/state-atom.ts`, `base/page-controls.ts`, `dom/page-modes.ts`, the background
  owners in `host/` and `transport/`, and the sites the Checkpoint step 2 greps find for
  `new CustomEvent(`, `Scope.makeUnsafe` and listener registries). Owners deleted:
  - the object graph: `createApplication`'s forward-declared `let` owners and `...args`
    forwarders; `setMounted`/`mounted()`, read by `check-api.ts`, `threads.ts`,
    `widget-api.ts` `holdPlace`, and the Command services `OpenThread`, `ComposeThread`,
    `ThreadAction`, `RecordAction`, `TakeBack` and `Navigate`; `browser/leaf.ts`'s
    hand-sequenced boot (chrome `append`s, `.mount()` calls, `presentPage`/`startPage`);
    and `Announce`'s window `CustomEvent`;
  - side-effect setters: `setDefectReporter`, `setPresentationFailureReporter`,
    `installStageIntegration`, `installLayerStyleIntegration`, `installMoveSelection`,
    and the `let` holes in `records/current-target.ts` (`holdPagePlace`),
    `records/draft-delivery.ts`, `dom/focus-layers.ts` (`declareReading`,
    `declareRelease`), `dom/focus.ts` (`declareFocusPlace`), `dom/keyboard/scopes.ts`
    (`projectControlShortcuts`) and `records/projection/data.ts` (`constructed`, which
    throws until set);
  - the hand-run runtime: `documentRuntime`'s `MixedScheduler("async")`, `fork` and
    `makeHandle` (six handles start at import), and the `Scope.makeUnsafe()` contexts
    built with `Effect.runSync(Layer.buildWithScope(…))` (`base/effect-runtime.ts`,
    `readings/effect-root.ts` `documentContexts`, `host/leaf-services.ts`
    `staticServices`), whose document Scope nothing closes;
  - import-time configuration: `state/context.ts` (`offlineInteractive`,
    `annotationMode`, `DELIVERY`, `PAGE_ROOT`, `SHARE_ROOT`, and the `runtime` getter
    object, with its mutable `sessionReference`, `keyRefused` and `registry`, beside
    `runtimeAtoms`), `state/registry.ts` `adoptRegistry`,
    `readings/anchor-resolution.ts` `anchoringReady`, and module reads of prepaint's
    `window` globals;
  - `state/presence.ts`'s module clock (`clockSkew`, `calibrated`, `pinned`, `atClock`);
  - background owners started as module singletons: `transport/interaction-log.ts`'s
    queue and capture listeners, `transport/layer-client.ts`'s module flags
    (`leafReloading`, `layerReloading`, `sessionMode`, `agentStopped`, `layerKnown`),
    `host/live-leaves.ts`, `host/since-seen.ts`, `host/state-feed.ts`'s
    `visibilitychange` listener, and `host/sample-child.ts`'s `commands` and `observers`
    tables, which a sample's commands and cancellation register into;
  - internal event buses: `lf-session-active` (also sent for a cross-tab
    broadcast, and counted by `dev/leaf_dev/website.js`), `lf-reading-continuity` with
    its `generation` token (`base/reading-continuity.ts`), and `lf-tick`, which only
    probes and tests hear;
  - listener sets beside an atom for the same fact: `dom/focus-targets.ts`
    `keyboardFocusReaders` (the fact is `document.hasFocus()` with focus off an iframe,
    so a derived atom, not `Atom.windowFocusSignal`), `dom/page-modes.ts` (`active`,
    `modeYields`, `leaveYields`), and `base/page-controls.ts` (`rows`, `revision`, fed by
    `panel/page-keys/touch-controls.ts` `presses` and `stance`);
  - a second Atom API and hand-built families: `base/state-atom.ts` `createStateAtom`,
    `state/tab-store.ts` `keptAtoms` (a memo under the `Kept` family), and
    `state/widget-reading.ts` `selections`.

  The idiomatic form: each owner a `Context.Service` built by `Layer.effect`,
  `yield*`ing what it needs (`node_modules/effect/AGENTS.md`, "Writing Effect
  services"), provided on the root by `Component.provide`
  (`02_composition/20_providing-layers.ts`, `70_project-structure.ts`) and launched
  once; background loops as `Layer.effectDiscard`; configuration as `Context.Reference`;
  calibrated time as a `Clock` Layer, so tests use `TestClock`; Leaf's Command services
  capturing what they need in `toLayer` (`01_basics/LLMS.md`); runtime news as an atom
  or a `PubSub` service; per-key state as `Atom.family` with `Atom.keepAlive`. Page
  modes become one service that keeps `enterPageMode`'s order: exit incompatible modes
  innermost first, stand, then run the yields. Some owners depend on each other in both
  directions (the overlay takes an open-thread action and hands its thread preview back
  to destinations, `application.ts`), so start with one complete interaction whose port
  shows which way the dependency should run, and convert an owner whose cycle runs
  through a surface still painted outside the trees when Stage 3 ports that surface.
  Runtime tests that set a global this item removes (`setMounted`, `adoptRegistry`)
  provide a test Layer instead in the same change. _Keep:_ pre-module scripts,
  `dom/geometry.ts` `ClipCache`, the `data-annotations="page"` overlay opt-out (an
  optional Layer or `Component.lazy`), the offline export, the authored tree mounting
  before arrival restoration, the state feed's read slot that a slow apply never
  silences (`host/state-feed.ts`), render checks hearing each output publication, a
  message's output scope surviving the teardown of the one it replaced
  (`state/widget-output.ts`), the public `Clock` share widgets read, the roots'
  `MixedScheduler("sync")` (Effect UI's documented way to run Subscriptions and deferred
  Commands in the asking task, which `HtmlScheduler` posts to a later one), what browser
  tests read through the check API (`check-api.ts`, which then reads the services rather
  than a `mounted()` global), and public DOM `CustomEvent`s (`lf-hold`, `lf-layout`,
  `lf-preview`, `lf-walk`, `lf-command-invoked`, `lf-presentation`,
  `lf-startup-failed`).

- **The page tree's feed** (`records/leaf-root.ts`, `readings/authored-tree.ts`,
  `host/widget-seat.ts`): owners deleted: `leaf-root.ts`'s module `pageTree` and
  `revisePage`, which writes one source three ways (`pageSourceAtom`, `tree.revise`,
  `setSourceIndex`) and then waits on `afterDraw`; `authored-tree.ts`'s
  `setSeatRenderer` and `setSeatFlushFactory`, which `widget-seat.ts` installs at
  import; and the mutable `revising` flag passed down as `consumeRevising`. The
  idiomatic form: `AuthoredTree` reads `pageSourceAtom` through `UiAtom.share`
  (`05_state/60_sharing-atoms.ts`), with the source index derived from it; the
  composition root provides the Seat to the page tree as a `Feature.Service`
  (`02_composition/30_feature-services.ts`), which the tree draws each widget through
  in place of a setter; and the flush
  hook reads whether a revision is drawing from that state. _Keep:_ a revision keeps
  each node whose key it keeps (typed words, focus, selection); `readPageSource`, which
  packages read; and the Seat's flush hook on `Renderer.onFlush`
  (`seatFocusSubscription`), whose focus hold is the focus handoff item's to remove.

- **Remaining post-draw owners** (`records/thread/messages.ts`, `readings/syntax.ts`,
  `lib/failure.ts`, `host/widget-seat.ts`): owners deleted: `drawWords`'s
  `void dressCode(element)`, which dresses a Markdown message body with no completion
  signal; `syntax.ts`'s `tokenizing` `WeakMap`, which merges concurrent passes over one
  block from any caller; `lib/failure.ts`'s imperative `.lf-error` box and its
  `placers`, `stages` and `shown` element tables; and `SettleBox`'s `afterDraw`, with the
  `watchOpenHolds` callback slot through which the Seat's open holds reach `SeatRoot`.
  The idiomatic form: a block's dressing is the work of the Mount on that block, where a
  newer pass replaces an older one in the Mount's scope, reported as a pending task as
  `CodeBlock` and `OpaqueMount` report theirs; a failure shows in the view that draws
  its element (`Seat` draws soft failures with `renderFailureBox`), so the imperative
  box serves only elements no Leaf tree draws (`shadowStage`, unseated `failSoft(el)`
  and `PendingTaskEvent` failures) until Stage 4 retires `failSoft(el)`; and the Seat's
  open holds are an atom its layer makes, which `SeatRoot` reads. `widget-loader.ts`'s
  `dressCode(scope)` after authored `<head>` scripts run stays until a path that dresses
  script-created blocks replaces it. _Keep:_ focus preserved deepest-first across a
  `Seat` redraw, every completion signal a caller awaits today (installation after code
  is dressed, script-created blocks included), and a failure shown where the user looks
  and reported as a page error.

- **Registrations from Mounts** (`dom/arrivals.ts` `watchArrivals`, `watchOwner`,
  `frameFor`): `watchArrivals` registers runtime state from marks on nodes Effect UI
  draws, and its `arrive` repaints into nodes another owner redraws. Owners deleted: the
  callers outside the arrival-painting boundary, which are `records/native-content.ts`
  `watchNativeContent` (external-link marks, which `AuthoredTree` already draws on
  authored links, and `<details data-lf-open-key>` folds), `records/code-copy.ts`'s
  scroll-surface marks on authored blocks, `records/media.ts` (`img[src]`),
  `readings/bounds.ts` (`[data-lf-bound]`, with its WeakMaps and a MutationObserver per
  block), `readings/reading-regions.ts` (`regions`, `byHost`, `byBody`, `readMarks`, its
  module-level region ids and its listener sets), `dom/root-headers.ts`, and
  `dom/css-anchors.ts`'s `.lf-anchor-view` (on Leaf's hand-built block controls, which
  go with that shell in Stage 3); and, where the node they follow is one Effect UI
  draws, the runtime's callers of `watchOwner` (`records/heading-links.ts`,
  `records/walk-position.ts`, `records/thread/held-news.ts`, `host/sample.ts`,
  `host/widget-seat.ts`, `annotations/preview.ts`, `dom/layer-stack.ts`,
  `dom/keyboard/scopes.ts`) and of `frameFor` (`features/version-continuity.ts`). The
  runtime's `whileConnected` callers go with the owners around them (`threads.ts` with
  Stage 3's thread cards, `annotations/composing/input.ts` with the editing session),
  and package callers of all three with Stage 4's widget channels. The idiomatic form: a
  node Effect UI draws carries its marks from its view, and what Leaf registers on it
  runs in a Mount on that node under `Effect.acquireRelease`
  (`07_browser/10_mounts.ts`), attached by node fact in `drawElement` for authored nodes
  (as `CodeBlock` is) or by the widget's or chrome's own view, or is reported with
  `collects` (`05_state/50_nested-providers-and-reports.ts`). The observer stays for
  nodes Effect UI doesn't draw: `innerHTML` interiors (`pre`, math and Markdown bodies,
  opaque custom elements, declarative shadow roots), transcript words, head-script
  output and third-party DOM such as CodeMirror's. _Keep:_ a node moved within one
  mutation batch keeps its registration, the reading place across revisions, and
  authored scrollers and bounded blocks marked in HTML.

- **Scroll reach (`dom/reach.ts`) and DOM-anchored `bound.host` services
  (`host/widget-seat.ts`, `host/leaf-services.ts`)**: `dom/reach.ts` writes a lent
  `tabindex` and scroll continuation marks onto Effect-owned `.lf-scroll` /
  `[data-lf-scroll]` nodes, finding them with `watchArrivals`. Leaf's browser floor is
  Chrome 132 (the maintainer's call), whose keyboard-focusable scrollers reach a scroll
  area without a lent stop, as Firefox's do (Safari has none), so delete the stop
  `reach.ts` lends a box for overflowing and state the floor in its header. The stops
  `claimReachStop` gives regardless of overflow stay: a zoomable image's
  (`records/media.ts`, so Enter opens the viewer) and an authored code block's
  (`records/code-copy.ts`), as does the `tabindex="-1"` `dom/focus.ts` lends an arrival
  (`wearsLentStop`). Whatever writing to drawn nodes remains, such as the continuation
  marks and those claimed stops, moves for authored nodes into a `Mount` attached by
  node fact in `drawElement` (as `CodeBlock` and `DeclaredShadow` do); scrollers a
  widget draws in its own view (`lf-board`'s `.lf-board-scroll`, the file editor's) keep
  shared discovery while `data-lf-scroll` is how a package declares a scroll box
  (`skills/leaf/references/extending-leaf.md`), so no widget repeats the wiring.
  `makeSeatLayer`'s `bound.host` remains for DOM-anchored services (`ComposeThread`,
  datum-targeted `ThreadAction`, message-scoped `Navigate`, and
  `Navigate({ obligation })`'s `within` check); replace the `let bound` cell with a `Deferred` completed by
  `SeatHostMount` or retire host anchoring alongside placement and composition. _Keep:_
  keyboard reach to every scroll area, zoomable image and authored code block; value
  provenance keyed by scoped id across keyed revisions, readings that anchor on words a
  widget drew, and author or third-party DOM mutations (`readings/passages.ts`,
  `margin-layout.ts`).

- **Where a thread is drawn** (first of the thread systems:
  `records/thread/surfaces.ts`, `records/thread/destination.ts`,
  `records/thread/presentation.ts`, `threads.ts`, `panel/panel-view.ts`,
  `panel/panel-state.ts`, `panel/panel-thread-controller.ts`,
  `panel/queue-controller.ts`, `panel/field-controller.ts`,
  `annotations/annotation-overlay/thread-preview.ts`): owners deleted: the record of
  which seat took which thread (`surfaces.ts` `claimedIds`/`claimedThreadsAtom`);
  `threads.ts`'s `primaryHosts` WeakMap and `ThreadPart`'s outlet records;
  `createThreadDestinations`'s one-shot reads deciding where a thread opens; the panel's
  nomination (`panel-view.ts` writing `data-lf-nomination` and `PresentView` handing its
  drawn node to the owner's `mountView`, `panel-state.ts`
  `panelNominationKey`/`panelNominationStamp`, `panel-thread-controller.ts`
  `nominateAsked`/`nominateThread` comparing `view.dataset.lfNomination`,
  `queue-controller.ts`'s scan of `.lf-fp-asked:empty` with its WeakSet, and
  `field-controller.ts`'s MutationObserver atom on the reply outlet); and the exported
  card and reply handles, release notices and one-microtask wait that navigation uses to
  reach a drawn destination. The idiomatic form: where each thread stands is one derived
  atom over the user's cards-or-panel choice (`threads-in-panel.ts`), Leaf's forced
  placements and the outlets widgets offer; a widget declares which of its outlets
  currently offers a thread as data in the document-lifetime state both roots read (a
  `UiAtom.family` keyed by widget, written from the widget's Mount and cleared when it
  unmounts); navigation writes the destination, and the component that draws it focuses
  it with `HtmlCommand.focus` once it draws, as the Stage 2 introduction says. Until
  Stage 3 the existing views draw where that atom says rather than being handed outlets;
  the element-keyed splice (`surfaces.ts` `registrations`, `registerThreadSeat`) goes
  with Stage 3's thread cards. _Keep:_ the user's choice and Leaf's forced placements
  (`destination.ts` header), a page widget's registered primary reader asked first
  (`PrimaryReader`, which the feature gallery's `lf-conversation-workspace` registers),
  the margin listing a thread no widget seats, a seat's held news, a seat's Resolved
  disclosure opening for a resolved thread, and a missing widget instance id reported
  once per widget (`refusedSeatOwners`).

- **Editing and composition session** (second of the thread systems:
  `annotations/composing/input.ts`, `selection.ts`, `surface.ts`, `text-field.ts`,
  `field-frame.ts`, `annotations/reactions.ts`, `dom/widget-elements.ts`
  `responseAction`, `records/drafts.ts`, `records/draft-editors.ts`,
  `records/thread/replies.ts`, `records/thread/message-edit.ts`): own the live editing
  session, destination, and hold action in one reactive owner; replace `<leaf-text>`
  custom-element slots/imperative methods and `Adopt` with a `ComposerField` component
  (CodeMirror 6 `Mount.makeStream`, light-DOM slots, `data-lf-*` attrs) and
  `AnchoredComposer` / `ReactionPalette` in the chrome root so seats stop reparenting
  `.lf-fab-bar`. Owners deleted:
  - `input.ts`: the `INPUT_DRAFT`/`INPUT_MEDIA` symbols stored on the text field and the
    readers that take them from it (`draftOf`, `writesInWith`, `holdsDraftWith`,
    `takesNoWords`, `coveredBox`, `standsAtItsBox`), the `pressing` Map, `wireInput`'s
    closure state, the hand-built Send button (`paintSeatedSend`) and its
    once-per-microtask paint, the `BoxHint` and `CompositionFrame` roots per box (drawn
    instead by the tree that draws the box, the page tree beside a widget's own editor),
    the `inputWired`/`boxMoved` invalidations, and `thumbnailVersion`, which writes
    `data-lf-drawing-version` that nothing reads;
  - `text-field.ts`'s `lf-caret-move` event and `lf-edit-return`, a synchronous
    cancelable question that `input.ts` cancels to keep Enter for sending, which becomes
    data the field reads;
  - `selection.ts`'s nodes built at import (`fabBar`, `fabInput`, `fabRest`,
    `fabOptions`, `composer`, `composerQuote`), its module atoms (`boxOpen`,
    `pendingAnchor`, `pendingAbout`, `pendingDrawing`) and `composerEpoch`;
    `surface.ts`'s `seatFab`/`restoreFab`/`moveFab`, which move the bar between
    `responseHome`, widget outlets and the floating placement, its `fabPositionWaiters`
    and its document listeners; and `reactions.ts`'s chips built and repainted by hand;
  - the reply session's own owner: `replies.ts`'s `replyStateAtom` (each context's
    owning surface, its surfaces, and the editing it captures across a revision),
    `rowSurfaces` and `sendSurfaces`. The session itself (its owning surface and the
    editing captured across a revision, caret and undo included) becomes
    document-lifetime state keyed by context, since it outlives any interval with no
    mounted surface, and each field's Model holds only that field's state;
  - drafts: `records/drafts.ts`'s `draftListeners`/`listenToDraft`/`tellDraft` beside
    `draftsAtom`, `draftCache` and the per-draft `writing` set;
    `records/draft-editors.ts`'s `draftEditors`, `editorsByContext`, `editorsByField`,
    `prefixHosts` and its document listeners added at import; and `message-edit.ts`
    turning `watchDraft` back into an atom;
  - opening a rewrite: `message-edit.ts`'s `openIds` beside the `rewriteOwnerAtom`
    family, `liveEditors`, `lastInputs`, the `entering` resolvers and the
    `OPEN_MESSAGE_EDIT` `CustomEvent` (the message's Mount already queues
    `RequestedEdit` for it to answer).

  The idiomatic form: one composer component whose Model holds the draft's standing,
  sending, uploading and error; CodeMirror attached with `Mount.makeStream`
  (`07_browser/10_mounts.ts`); the drafts in one document-lifetime atom keyed by
  context, which the unload prompt and the `pagehide` resend enumerate (an `Atom.family`
  can't list its members), with a reading per context derived from it, and editors
  registering from a Mount on the field they draw; and a rewrite named in state the
  message component reads. If replacing `wireInput` changes the public package
  interface, that part needs review or maintainer approval ("other growth"). Replies
  already draw a fresh field per surface, restored from the one before (`restore(from)`;
  an input-method conversion in progress during a seat move is committed as typed, as
  the maintainer accepted); the floating composer still moves one `fabInput` node
  created at import, whose input must stay uninterrupted when a refresh removes or
  reorders the file under it (`tests/browser/threads/test_seated_threads.py`). Its moves
  into widget outlets cross from the chrome into the page tree, where Effect UI's lack
  of a portal bites. Taking the reply form for the composer changes that, so it goes to
  the maintainer with the case. _Keep:_ draft, caret, and CodeMirror undo across
  floating-to-inline seating and shelf/drawing entries, closed-shadow focus atomicity,
  synchronous `fabRest` updates during scroll, Enter kept for sending, a box seated
  beside a widget's own editor inside the page tree (`lf-options-addition`), and an
  unacknowledged draft whose editor has unmounted kept through retry, the unload prompt
  and the `pagehide` resend.

- **Held news's release and focus handoff** (third of the thread systems:
  `records/thread/held-news.ts`, `dom/focus.ts`, `dom/focus-holds.ts`,
  `dom/user-intent.ts`, `readings/effect-root.ts` `keepAcross`, and the `holdFocus` that
  `host/widget-seat.ts`'s flush hook runs): owners deleted: held news's second path for
  saying a release was drawn (`HeldNews.show`'s `#released` resolvers and `#waiting`
  promises racing `whenDocumentPresented` or the seat's redraw); focus repair after
  every draw (`keepAcross` around each chrome draw, `holdFocus` in each Seat flush); and
  `focus.ts`'s hand-kept `readers` set beside the `standing` atom, with its `restoring`,
  `placements` and two suppression counters. The idiomatic form: showing held news is a
  state change the seat draws, and a gesture that lands writes where it lands, so the
  component that draws that place returns `HtmlCommand.focus` on its own ref once the
  draw commits; keyed draws in one tree keep
  focus without a hold (Effect UI's host moves a keyed node with its focus); where the
  user is and why is one atom (`{at, cause, seq}`) read through `get`, which
  `onCurrentLocation` reports from. `onCurrentLocation`, `retainUserIntent` and the
  press lifecycle (`dom/press.ts` `onPress`/`onPressAway`, which stays inside the
  synchronous pointer boundary) report interactions, not facts, so they stay event
  streams rather than becoming atoms; prove each change with an outside drag, Tab entry,
  and a completion arriving after the reader has moved elsewhere. _Keep:_ Send landing
  where it lands today, a card folding away handing focus to its summary, focus kept
  when someone else resolves the thread, focus restoration across redraws and closed
  layers without clearing held news on incidental focus returns, `onCurrentLocation`
  telling where focus came from and why it moved (replies tell Tab into an empty reply
  from Tab within it), both of `retainUserIntent`'s conditions (no newer input, and the
  user still at the source or a node a redraw moved them to) with `handoff`,
  `restrictUserIntent` and history's per-entry input counts (interrupting a fiber covers
  only the first condition), and `onCurrentLocation`, `onPress`, `onPressAway` and
  `retainUserIntent` as package interface (`widget-api.ts`).

- **Layer stack** (`dom/layer-stack.ts`, `dom/focus-layers.ts`): owners deleted:
  `layer-stack.ts`'s `changeListeners` beside `layersMoved`, `focus-layers.ts`'s
  `onLetGo`/`onLanding` listener sets, and readers that read open layers from the live
  DOM and settle on read rather than following the stack's state. The prototype patches
  stay ("Kept outside Effect UI by design"). The idiomatic form: the stack's entries are
  state every reader follows through `get`; Leaf's own dialogs open with
  `h.dialog.modal(open)` (`05_state/30_popups-and-modals.ts`), whose `showModal` the
  patch records. The layer stack moves a Leaf modal under an open authored popover to
  keep the popover open (`dom/layer-stack.ts`); letting the browser close it instead is
  this item's call on a rare path (the reader reopens the popover; drafts and a
  surviving focus destination are kept), which the maintainer may reverse. _Keep:_ key
  tiering over open modes, a modal as the floor, and `aria-expanded` on controls that
  open popovers.

- **Page readings without a second engine** (`state/kept.ts` and its callers
  `readings/passages.ts`, `readings/addressable-names.ts`,
  `readings/anchor-resolution.ts`, `readings/reading-place.ts`,
  `records/obligations/place.ts`, `records/thread/anchor-placement.ts`,
  `features/details-shelf.ts`, `annotations/anchor-controls.ts`,
  `annotations/anchor-note-view.ts`; `base/state-atom.ts`; `state/semantic-state.ts`
  `documentChangesAtom`; `application.ts`): owners deleted: `kept.ts` (`version`,
  `kept`, `keptEach` and their catch-ups); `passages.ts`'s caches (`documents`,
  `pieceVersions`, `frame`, `parts`, `stretches`, `flat`) and `hearers`;
  `anchor-placement.ts`'s settle-on-read and its listener set; counter `invalidation()`
  atoms whose value means nothing; `documentChangesAtom`, which readers follow to read
  the DOM again after each pass; `application.ts`'s `pageReadings`, `regionReadings` and
  `regionIdReadings` WeakMaps keyed by the `get` function; and the `AtomRead` convention
  of plain-function readings that each grow a cache. The idiomatic form: readings as
  derived atoms (`Atom.make((get) => …)`, `Atom.family` per piece,
  `05_state/60_sharing-atoms.ts`), a DOM fact entering through its event as
  `Atom.windowFocusSignal` does, and words `AuthoredTree` drew from `Source` read from
  the `Source` atoms. Effect Atom 4.2.x can let a deeper atom read a stale parent in a
  diamond, so prefer equality on what each view reads to long chains of per-reading
  atoms. _Keep:_ one widget's redraw re-walks only that piece, widget-drawn words stay
  quotable (read from the DOM), author or third-party mutations are heard
  (`passages.ts`'s observer), and a read in the task that changed the page reads after
  the change: Leaf's own writes publish as they change state, and a script's change to
  words Effect UI drew, which `Source` doesn't see, is drained from the observer at the
  read (`drainReading`'s `takeRecords`).

- **Unified `KeyScopes` service and Mount** (`dom/keyboard/scopes.ts` `DeclareKeys` /
  `standKeys` / `keys`, `dom/keyboard/register.ts`, `dom/keyboard/control-keys.ts`,
  `effect-widget.ts` `Contribute`, `features/contributions.ts`,
  `base/command-declaration.ts`, `panel/page-map-dialog.ts`,
  `panel/page-keys/command-reference.ts`): provide one root `KeyScopes`
  `Context.Service` (or `shares`/`collects` provider) in `readings/effect-root.ts`
  backing one typed Mount shared by chrome, controls, and `Contribute`. Owners deleted:
  `scopes.ts`'s reader sets (`commandAvailabilityReaders`, `commandScopeReaders`,
  `contextScopeReaders`), `unpainted`, `reflections` (an atom per element), the
  `registry.subscribe` per scoped element, the `aria-keyshortcuts` it writes through
  `keeps` onto controls Effect UI drew (`reflectElementShortcuts`, called from
  `control-keys.ts` `paintCoreControls`), its click capture listeners added at import,
  `elementScopes`, `projectedScopes`, `localContexts` and the `WeakRef` set beside them,
  and its dirty sets (`keysDirty`, `availabilityDirty`, `dirtySources`, `movedSources`);
  `register.ts`'s module `scopes`, `commands`, `rungs` and `resolved` cache;
  `control-keys.ts`'s `painting` subscription that calls `repaint()`;
  `contributions.ts`'s registry (`contributions`, `listeners`, `owed`/`drawn`,
  `publishing`, and per-entry atoms each subscribed); `Contribute`'s `Schema.Any` args
  with a custom equivalence, its `margined` WeakSet, function-valued row fields and the
  `as unknown as` cast; `command-declaration.ts`'s `drawnControls` MutationObserver
  re-querying selectors with sync `refs.lookup`; and the `lfCommands` property and
  `lf-commands` event, which no code has, from the headers of `scopes.ts`,
  `bindings.ts`, `contribution-controls.ts`, `preview-reading.ts` and
  `command-declaration.ts`. The idiomatic form: rows are Schema data in the
  document-lifetime state both roots read, as the Stage 2 introduction says (reported
  with `collects` only within one root, `05_state/50_nested-providers-and-reports.ts`),
  and the view that draws a control draws its `aria-keyshortcuts` from a shared
  reading. _Waits on:_ maintainer
  decision on `?` command-reference scope; independent review or maintainer approval
  ("other growth") if exporting a public service on `/runtime/effect-widget.js` or
  expanding `Contribute`. _Keep:_ Leaf's central register (command catalog, hint badges,
  `aria-keyshortcuts`, shadow-DOM scope climbing, Escape ladder), host-element
  promotion, `keys.also`, widget field validation, optional `margin` entries,
  `lf-command-invoked`, and the four listener placements in
  `panel/page-keys/controller.ts` that order Leaf's keys against a page's own listeners
  (document capture, `<html>` bubble, a window listener re-added on each key so it runs
  last, and `readLeavingKeys` in Leaf's fields), which `HtmlSubscription.keySequences`
  can't express.

### Stage 3: Surfaces, document scheduler retirement, and one chrome root

Ordered after Stage 2 so each surface retires its imperative controller and handoff in
the same change. Each port lands its surface as a child component of the one chrome
root, or of the page tree where the surface stands in page content, and deletes in that
change its `mountChrome` root, its stage in the document pass, its
`afterDraw`/`committed` waits, the focus holds and repaint painters it needed, its reads
of drawn DOM, and the invalidations that told its owner the DOM had changed. The
document scheduler item holds what remains once the surfaces have moved.

- **Thread cards and package thread readers** (`records/thread/thread-card.ts`,
  `inline.ts`, `primary-reader.ts`, `presentation.ts`, `held-news.ts`,
  `message-edit.ts`, `threads.ts`, `annotations/annotation-overlay/thread-preview.ts`,
  `panel/queue-view.ts`): replace `ThreadView`, `ThreadSeat`, `ResolvedThreads`,
  `PrimaryReader`, and `threadInputAtom` handoff on top of Stage 2's placement and
  composition owners (a widget declares which of its outlets currently offers a thread,
  as Stage 2 says; `ThreadCards`' keyed composition, which `lf-diff` uses, can change
  internally; `ThreadPart`'s nominated outlets wait on it). Owners deleted: `ThreadView`
  (its view state into the thread's `Model`; its nodes, animations, callbacks and root
  handles exist only for the imperative owner and go with it); `ThreadSeat`'s splice of
  per-thread roots into outlets other roots drew (`records/thread/surfaces.ts`
  `registerThreadSeat` and its `registrations` keyed by owner element, `inline.ts`'s
  `seats`, `activeSeats`, `activeBatch` and `setChildren`, and the rescue before a root
  tears down); `PrimaryReader`'s `registerThreadPresentation` through `mounted()`
  (`records/thread/presentation.ts`); `queue-view.ts` `HoldCardSeat`'s MutationObserver
  on `.lf-fp-asked:empty`, which holds a card's height while an outlet waits for its
  splice; roots nested in other roots' nodes (the panel's `ThreadCardView` root inside
  `.lf-fp-outlet` and the per-message `ThreadMessage` root, `primary-reader.ts`);
  `thread-preview.ts`'s `AttachThreadMount` and the `ThreadView` instance and functions
  it carries in props and messages (`ShownCardProps.view`, `GripReady.placed`); the
  thread stage in the document pass (`records/thread/presentation.ts`); the imperative
  `newsNotice()` beside `newsNoticeView`; and `inline.ts`'s imperative `<details>`. A
  page widget's primary reader draws in the page tree while the panel draws in chrome.
  Acceptance case: send a reply while the thread receives news; the sent words draw at
  once, the news leaves the next draft and caret intact, and the reply-node adoption and
  the thread's presentation ticket are gone. _Keep:_ held-news stability, landing after
  send, focus on summary when folding, and reply words/caret/undo across seat moves.

- **Margin rail and annotation inventory**
  (`annotations/annotation-overlay/margin-projection.ts`, `margin-cluster-view.ts`,
  `margin-carriers.ts`, `margin-roving.ts`, `margin-layout.ts`,
  `features/annotation-inventory.ts`, and the annotations stage in the document pass,
  `application.ts`): port the rail into a keyed Effect UI collection inside the chrome
  root. Owners deleted: `margin-projection.ts`'s rail built with `el("nav")`, its
  `hosts` Map, `drawnFrom` and `walkPlace` WeakMaps, `renderNow`'s hand reconciliation
  and per-host listeners, and `marginDrawn`; `margin-cluster-view.ts`'s
  `MarginClusterElement` methods (`present()`, `clear()`) and `lfEntry`/`lfTarget`
  expandos, `contributionNotices` and `spills`; `margin-layout.ts`'s `rows` registry and
  `registerMarginRow`, `pending`, the `seatings` cache versioned by `pageMoved`/`pass`,
  `layer`, and the `faces` MutationObserver; `margin-roving.ts`'s `drawnMargin`; the
  internal `lf-margin-layout` event (heard by `margin-projection.ts` and
  `readings/key-badges/command-hints.ts`, and waited on by browser tests and
  `leaf-dev bench`) and `lf-margin-entry-options-closed`; and
  `annotation-inventory.ts`'s closure store (`entries`, `watchers`, `watch`, and its
  Maps from keys to targets), which the annotations stage pushes to the Page Map, the
  overlay, the margin bars and `annotations/reactions.ts`. The idiomatic form: a
  `Margin` component drawing one keyed child per entry
  (`02_composition/10_children.ts`), with an entry that moves between the direct and
  disclosed groups placed as a bound child, so it keeps its nodes and focus
  (`02_composition/50_bound-children.ts`); a Mount on the layer that measures every row
  and writes its offset, as `Positioning.TrackPosition` does for one popup
  (`node_modules/effect/src/ui/kit/Positioning.ts`); and the inventory as a derived
  atom, `Atom.family` per entry, read by each surface. _Keep:_ keyboard focus when pins
  open and regroup, the disclosed group's own labelled `role="group"` named by More's
  `aria-controls`, a new row fitting around the rows already there, `margin-layout.ts`'s
  `pageChanges` observer for author and third-party mutation, and print media refusing
  the pass.

- **Anchor marks and anchor controls** (`annotations/anchor-paint.ts`,
  `annotations/visual-mark-paint.ts`, `annotations/anchor-controls.ts`,
  `annotations/anchor-note-view.ts`, `features/details-shelf.ts`): owners deleted:
  `anchor-paint.ts`'s attribute writes onto elements `AuthoredTree` draws
  (`paintOutlines`' `MARKED_ATTR`, `PENDING_ATTR` and `ACTION_TARGET_ATTR`,
  `HOVER_ATTR`, `HERE_ATTR`, `paintHand`, and `holdWords(MARKED_WORDS)`) and
  `visual-mark-paint.ts`'s `data-lf-projected-mark`; `anchor-controls.ts`'s
  `visualActionGroups`, `seated`, `invalidationQueued`, `pendingVisualActions`,
  `lfAnchor` expando, `pageQueryAll(".lf-visual-action")` lookups and its `lf-layout`
  and `chromeRoot` click listeners; and `anchor-note-view.ts`'s `claims` of native note
  buttons on the details shelf. The idiomatic form: `AuthoredTree` draws a mark on an
  element it draws from an `Atom.family` member it reads, as `Seat` draws origin marks
  from `unitOriginsAtom`, and the shelf draws its controls as keyed children
  (`02_composition/10_children.ts`). _Keep:_ a highlight taking its colours from the
  element holding the words, a screen reader meeting a drawing's proxies from the
  drawing (`ariaDetailsElements`, with the authored `aria-details` restored when the
  last note goes), a renamed target keeping its button and focus, and an out-of-tree
  writer for shadow hosts and nodes inside widget shadow trees, which `AuthoredTree`
  doesn't draw.

- **Contribution controls** (`features/contribution-controls.ts`,
  `features/inline-contributions.ts`, `features/contributions.ts`): render message
  contributions inside `Seat`/`ThreadMessage` and share one declarative
  `ContributionControl` view across `PageMap` and margin clusters. Owners deleted:
  `materializeContributionControls`' one retained native node per source and entry key
  (`contributionControls`, `presented`, `records`, `controlContributions`, `faces`,
  `placements`, `commandScopes`, `claimArrivals`/`controlArrivals`);
  `inline-contributions.ts` splicing that node into thread-message markup
  (`move(parent, host, target.nextSibling)`); and `ContributionRegistration`'s
  `control`, `contains`, `hasCurrentLocation` and `focus` looking a control up across
  the margin, inline and map surfaces. The idiomatic form: each surface that shows an
  entry draws its control as a keyed child, and lookup and focus go through keyed refs
  per surface (`Html.ref(...).at(key)`). _Keep:_ focus survives margin rail/pin
  transitions via keyed reconciliation in one chrome tree, and an entry's control is
  reachable from the margin, its message and the Page Map.

- **Markdown rendered as data** (`lib/markdown.ts` `paintMarkdown`): have Leaf's
  Markdown produce `Source` data that `drawSource` draws, rather than DOM a Mount
  splices in. _Keep:_ Leaf's parser, its parity with the Python renderer, and its three
  readings of raw HTML: draft and user Markdown show tags literally (a user typing
  `<b>x</b>` sees the tags), checked authored Markdown can keep them, and file Markdown
  filters unsafe markup. `dom/dom-children.ts`'s reconciler and `lf-text-document`'s
  viewport colouring retire with their last consumers in Stage 4, and the arrival
  decorators stay for open-ended authored content.

- **Remaining imperative chrome shells:** move the `mountChrome` sites the thread
  cards and the editing session don't remove (`FloatingPanelView`, `PageMap`,
  `CommandReference`, `PageInspection`, `PreviewFace`, `MarginCard`) into the one chrome
  root, and port the remaining imperative shells and `keys()` callers. With the
  roots go `mountChrome`'s props-atom feed (owners' `registry.set(propsAtom, …)`) and
  `committed`, and the callbacks and instances passed down as props (`panel-view.ts`
  `PanelCallbacks` `leafPreview`/`onPagePreview`/`tabPreview`, `JoinedNoticeProps.open`,
  `panel-helpers.ts` `ObserveFeedback`'s `observe`, and the `strictRef`/`callbackRef`
  schemas that carry them): a Mount gets its collaborators from context
  (`Component.provide`, `02_composition/20_providing-layers.ts`) and reports to
  `update`.
  - Media lightbox (`records/media.ts`, imperative `<dialog>` + `keys()`, module atoms,
    `loading`/`showing`/`preparing`/`requested` lets and `keeps` writes onto its
    controls -> `MediaViewer` with `h.dialog.modal(open)` + lazy PhotoSwipe Mount).
    _Keep:_ a sample's suppressed native focusing when a layer opens
    (`showNativeLayer`) and offline-export inclusion; whether opening an image from an
    authored popover closes the popover follows the layer stack item's call.
  - Drawing ink, thumbnail canvas, and area capture
    (`annotations/composing/drawing-ink.ts`, `drawing-context.ts`, `region-selector.ts`
    -> `Component.lazy` `RegionSelector`, declarative `h.canvas` + Mount removing
    `Adopt`, `h.svg` over `paintSet`). _Keep:_ active-stroke responsiveness and
    `paintSet` scroller-clipping frames.
  - Design legend, writing beacon, and surface drag grip (`annotations/design.ts`
    `inspectEl`/`legendRoot`/`paintLegend` built at import,
    `annotations/composing/aim.ts` `paintInspect`,
    `annotations/annotation-overlay/writing-beacon.ts`, `surface-grip.ts` -> conditional
    chrome children + `SurfaceGrip` Mount). _Keep:_ read-before-write batching and
    `onNear` viewport virtualization.
  - Document block controls, heading links, and copy buttons
    (`records/block-controls.ts`, `code-copy.ts`, `heading-links.ts`,
    `transport/copy-control.ts` `copyControl`/`wireCopy` -> `.lf-block-controls` child
    using `PresentCopy`). _Keep:_ first-child stacking order in `chromeRoot` and
    sticky-header cut frames.
  - Margin bars and change redline card (`features/margin-bars.ts`: a layer built with
    `el()`, its `nextRender` and `sizeObserver`, `inventory.watch` and three
    `registry.subscribe` painters -> `ChangeRedlineCard` and `MarginBars` over
    `paintSet` Mount). _Keep:_ `paintSet` placement.
  - Version picker (`features/version.ts`
    `registry.subscribe(versionsAtom, paintPicker)`, `features/version-picker.ts`'s
    late-bound reader `let`s -> a chrome component reading `versionsAtom`). _Keep:_
    `version.ts`'s `<head>` activation.
  - Preview host and `Adopt` (`annotations/preview.ts`, `annotations/preview-face.ts`,
    `annotations/preview-reading.ts` -> `PreviewHost` with positioning/popover Mount and
    view functions replacing `Node` adoption; `preview.ts`'s module-level state machine
    and its timers and `mountPreviews`' document and window listeners move into
    `PreviewHost`'s Model,
    Subscriptions and Commands over `Clock`, and Leaf's own chrome declares its previews
    as data rather than `lfPreview` functions on nodes (`thread-preview.ts`,
    `field-frame.ts`, `panel-view.ts`, `input.ts`, `surface.ts`, `surface-grip.ts`)).
    `PreviewHost` reads widgets' `lfPreview` until Stage 4's channels item moves it,
    keeping each element's own preview (a timeline's lanes and steps), and the kit's
    `Tooltip`/`PreviewCard` don't cover Leaf's previews (touch hold, element-less
    ranges, `popover="hint"`, previews inside the top modal). _Keep:_ pointer hover over
    previews inside open modal `<dialog>` top-layer inertness (WCAG 1.4.13), and
    "anything may preview, the innermost wins", authored `title`s and third-party shadow
    trees included; **waits on maintainer** if relaxing modal hover.
  - Floating placement and geometry followers
    (`annotations/annotation-overlay/floating.ts` `floatingPlacement` with its
    `begin`/`current` epoch, `tenure` and `autoUpdate` re-arming, and its `stood` Map
    behind `window.lfFloatingSelections`, which `leaf-dev` placement checks read;
    `thread-preview.ts`'s style writes on the `<aside>` `MarginCard` draws;
    `annotations/annotation-overlay/composing/floating-response.ts`;
    `annotations/annotation-overlay/surface-grip.ts`;
    `annotations/preview-placement.ts`; and the callbacks injected into
    `panel/page-geometry.ts` -> a Mount on the positioner that runs Floating UI and
    reports the placement to the Model, as `Positioning.TrackPosition` does, with a
    newer trigger interrupting an older solve, and followers that subscribe to the
    geometry hub from Mounts on their own nodes). _Keep:_ CSS-anchor attachment to the
    page plane, scroll-held cards, `watchScrolls` hearing every shadow root (scroll
    events don't leave one), width changes moved out of ResizeObserver delivery, and a
    window resize placing floating chrome in the same frame.
  - Key-badge layers, Go-to jumps and page search (`readings/key-badges/hints.ts`
    `chipMarks`, chips built with `createElement`, per-session state atoms, the
    afterimage, its `registry.subscribe` and resize listener;
    `panel/page-keys/go-to-sequence.ts` `goToJumps` built at import;
    `annotations/composing/target-picker.ts`'s hint layer built at import;
    `dom/keyboard/key-sequence.ts` -> `goToJumps` in chrome root, retire plain-DOM
    `paintKeySequence`, keep dense hint maps in a Mount; page search's run counters and
    timer-sliced batches in `target-picker.ts`, and its `matches` array growing after
    its atom changed -> a query-keyed stream that still advances at once to the
    requested match, and still tells an appended run from a fresh one for its
    highlight). _Keep:_ `chip-seats.ts` one-turn draw-measure-place collision avoidance,
    and `paintSet` moving seats in and out as targets near.
  - Panel and status shells (`panel/floating-panel.ts`, `panel/panel-state.ts`,
    `panel/panel-routes.ts`, `panel/field-controller.ts`,
    `panel/box-motion-controller.ts`, `panel/panel-thread-controller.ts`,
    `panel/menu-controller.ts`, `panel/threads-controller.ts`,
    `panel/queue-controller.ts`, `panel/panel-keyboard-controller.ts`,
    `annotations/annotation-layer.ts`, `panel/page-status.ts`,
    `transport/notifications.ts` -> declarative bindings, `DeclareKeys` on
    `.lf-fp-opened`, reactive `liveEl`, `toneProbe` Mount, retiring
    `floating-panel.ts`'s `afterCommit` hook). The panel's views are already components
    and its state lives in a document-scoped atom that outside routes write
    (`panel-state.ts` `createPanelStore`), but its decisions run outside them:
    `reducePanel`, `heardPanel` relaying every event up from the component's `Emit`
    handler, `panelProps`/`panelPropsAtom`, and the controllers `createFloatingPanel`
    wires by closures and getters (`panel/*-controller.ts`). Those decisions move into
    `update` and one child component per view (`02_composition/10_children.ts`), with
    the store's atom kept for what key handlers and history write. With them go the
    epochs (`openingId`, `queryEdit`, `threadsSettle.gen`, `landingGen`, and
    `threads-controller.ts`'s settle key and baseline atom that keeps its own previous
    value with `get.self`), which become Model state under a key that changes with the
    opening; reads of drawn DOM back as state (`listRows`, `rowKey`, `placeOf` and the
    `places` WeakMap keyed by route identity; `panel-thread-controller.ts` reading the
    messages it showed; the lookups in `queue-controller.ts` and
    `threads-controller.ts`), which become Model state and keyed refs
    (`Html.ref(...).at(key)`, as `PanelWalk` does); `box-motion-controller.ts`'s writes
    into drawn nodes (`dataset.lfExpandMotion`, `view.style.height`), which become
    Mounts on those nodes taking the motion's target as args; `page-status.ts`'s favicon
    `<link>` and probe built at import with its module `let`s; and
    `annotation-layer.ts`'s atom and subscription made at import, which must write
    `data-lf-annotations-hidden` on the chrome root before the margin's and the passage
    paint's subscribers run, and which the chrome root draws from the atom once those
    readers are components. _Keep:_ `version.ts` `<head>` activation coordinating
    favicon/title updates, the authored `<title>` (Effect UI's `head` restores the title
    it found at startup, which would undo a revision's title), and the capture-phase
    judge of a run of clicks on the panel's mount point (see the upstream candidates).

- **History, views and the thread address** (`records/history.ts`,
  `records/thread/address.ts`, `records/views.ts`, `base/view-reveals.ts`,
  `effect-widget.ts` `viewsOf`): owners deleted: `history.ts`'s `writing` flag around
  `pushState`, `pushEntry`/`replaceEntry`/`reloadAt`, `leaving`, the module-level
  `restoring` with its own abort and intent, and the `let` holes `mountHistory` fills
  (`nameThread`, `entryView`, `threadParts`, `listShown`, `threadClaim`, `draftReturn`,
  `readControls`); `address.ts` composing `?thread=` by hand and calling `replaceEntry`
  from a `registry.subscribe`; `views.ts`'s `viewStates` and holder-keyed WeakMaps,
  `viewMembers` querying children by selector, the chosen view read from `location.hash`
  and `tabStore`, and `activeViewAtom` keyed only by a holder's `id`; and
  `view-reveals.ts`'s `revealHandler`/`registerViewReveal` setter, its listener sets and
  `activeViewExit`/`claimViewExit`/`finishViewExit`. The idiomatic form: `?thread=`
  written by Leaf's history layer as a Command service that replaces the current entry,
  keeps its other `history.state`, waits out a navigation in flight and drops a rename
  once the reader has moved to another entry (`Router.patchSearch` writes fresh router
  state, and `Atom.searchParam` pushes a new entry after a 500 ms delay, so neither
  fits); the open view as an atom a widget reads through `widgetProps.activeView` and
  changes through a Command service, so a reveal is a change of that atom; and what Back
  brings back per component through `restore` (`05_state/70_history-restore.ts`). It
  follows the panel's state into its `Model` ("Panel and status shells" above). _Keep:_
  Back returning the reading place by landmark, focus and caret by carry key, the
  selection and the panel's list row, across reloads and revisions, which Effect's
  Router doesn't restore, so a Leaf layer over it stays; the URL fragment per view; and
  views in holders without an `id`.

- **Document scheduler and legacy reactive owners** (`base/presentation.ts`,
  `state/semantic-state.ts`, `state/semantic-application.ts`, `dom/repaint.ts`,
  `readings/presentation.ts`, `host/widget-seat.ts`, `application.ts`): retire what the
  surface ports leave of the document's own scheduling:
  - `base/presentation.ts`'s `createPresentationCoordinator` (publications,
    `begin`/`seal`, region records, tickets, `whenCurrentRegionsPresented`) and
    `createDocumentPass` (its `document:readers` stage, once the `thread` and
    `annotations` stages have gone with their surfaces, generations, the
    `Promise.allSettled` drain, and the ledgered two-microtask ordering);
  - `state/semantic-state.ts`'s `registeredStages`, the `documentPassAtom` subscription
    claiming tickets during commit, `documentStage`,
    `presentDocument`/`presentDocumentReaders` and the whole-page waits
    (`whenApplicationPresented`, `whenDocumentPresented`); `semantic-application.ts`
    `publishFold`'s `onBegin` hook; and `application.ts`'s `invalidateDom` with
    `queuedInvalidation`;
  - `dom/repaint.ts`'s `mountRepaint`, a third scheduler running
    `liveRepaintPainters`/`offlineRepaintPainters` in its own frame callback, the
    atom-to-`repaint()` bridge in `records/obligations/view.ts` (the keyboard's go with
    `KeyScopes`), and painters that compute derived state with one-time reads
    (`panel/page-keys/status-context.ts` `paintStatusContext`,
    `panel/page-keys/touch-controls.ts` `paintTouchControls`);
  - `readings/presentation.ts`'s readiness tracker (`presented`, `arriving` with
    `deferredArrival`/`afterArrival`/`whenArrived`, `nearing`/`askingAllNear` with
    `whenNear`/`startNearWork`, and `firstAnswer`);
  - `Seat`'s `liveSeats` table, `SeatHostMount`'s copies of its Model's args,
    `unseatedTasks`, and `syncReadiness`/`readyHold`/`producerHolds`,
    `earlyPendingTasks` and `pendingPublish`, which tell inspection a connected widget
    still has work, so they go only once the render-gate decision's delayed-widget
    demonstration passes;
  - `afterDraw` (`readings/effect-root.ts`), and `afterScript` as its callers move,
    since some of its callbacks do work of their own, such as giving back a refused
    send's words; the coverage stamp (`records/projection/presentation.ts`, before
    `data-lf-applied`) needs its covered widgets' own completion, since a flush need not
    run for a state change that writes nothing.

  The idiomatic form: state lives in atoms and views redraw in Effect UI's flush; work
  after a draw is an `HtmlCommand`, a Mount or `Renderer.onFlush({ after })`; loading is
  a Query's `waiting` (`04_data/10_component-queries.ts`); and one small module answers
  outside readiness (`pageReadiness`) from the roots and their Queries. A gesture that
  moves the user returns `HtmlCommand.focus`, `scrollIntoView` or `measure`, which run
  after commit, rather than waiting on a presentation promise; a completion that waits
  on a reader's asynchronous preparation still checks the user's intent before it moves
  them. Each caller of a whole-page or whole-application wait moves to the narrowest
  wait that keeps its result, which is this item's call; reply landing, projection and
  deferred arrivals already wait on narrower things. A caller whose visible result would
  change, such as revealing a hidden widget (`dom/widget-elements.ts`), goes to the
  maintainer with a before and after, including a lazy destination and one whose
  geometry changes. A status or touch reading that becomes a derived atom must not rerun
  on every log change, since a command's liveness may read the whole log. _Keep:_ the
  completion boundaries for dependent readers (`pageReadiness` and lazy datum
  hydration), startup's final landing waiting for late geometry (`whenArrived`),
  `afterPresentation` keeping CodeMirror and Floating UI loads off the first paint, live
  samples and closed-tab batching (`records/projection/data.ts`), `afterPresentation`
  and `whenNear` as package interface, and the gesture ledger keeping a logged or
  refused gesture drawn until a draw without it (`markDrawn`).

### Stage 4: Kernel `lf-suggestion`, bundled widgets, and testing idioms

Ranked below core runtime work (`AGENTS.md`, "Current focus").

- **Kernel `browser/widgets/lf-suggestion.ts`:** move onto `Contribute` (deleting the
  sole remaining `run:` callback), remove `Reflect.set(host, "decide", ...)`, and stop
  querying own `<lf-old>`/`<lf-new>`.
- **Bundled package widget non-idioms (`packages/`):**
  - _Imperative DOM and dual attribute ownership:_ `lf-draft.ts`,
    `lf-options-addition.ts`, `lf-playground.ts` (writes into authored slots and
    `wear(host, …)` through `window.lfRootState.wear`), `lf-prose-diff.ts` /
    `prose-diff.ts`, `lf-text-document.ts` (including duplicate hand-rolled tab strip
    and the rows its `Readings` class writes through
    `setChildLists`/`setRenderedChildren`), `lf-toc.ts` (`details.open`), `lf-sample.ts`
    (`<dialog open>`), `lf-diff.ts` (`details.open`, `data-lf-cut`), `dial.ts`
    (`keepsOnEach` ghost marks).
  - _`MutationObserver` and rendered-DOM read-back:_ `lf-deck.ts`
    (`data-lf-focus-within`), `lf-motion.ts` (`<video>` discovery), `lf-trace.ts`
    (`[data-lf-datum]`), and CSS selector strings in `Contribute` `control:` instead of
    `Html.ref` across `lf-deck`, `lf-code`, `option-face`, `lf-options`, `lf-motion`,
    `lf-playground`, and `lf-trace`.
  - _Impure `init` and `view`:_ scratch DOM creation in `view`/`init` (`lf-code`,
    `lf-text-document`, `lf-options-addition`, `lf-playground`), module ID counters
    mutated in `init` (`lf-tabs`, `shot-component`, `lf-file-editor`, `lf-file-tree`),
    and `markdownReady()`/`readAtom`/storage reads in `init`/`view` (`lf-activity`,
    `lf-options` (`allOptions`, which its view, `update` and output `report` call),
    `lf-deck`, `lf-tabs`, `lf-draft`).
  - _Before- and after-commit work paired by hand:_ `dial.ts`'s FLIP positions and place
    hold kept in a module `WeakMap` and applied when `turnSeq` changes, and
    `lf-board.ts`'s `cardMotion` with `BoardLight.#rects` ->
    `Renderer.onFlush({ before, after })`, whose own example is a FLIP animation
    (`node_modules/effect/src/ui/Renderer.ts`).
  - _Module-level tables and Mounts that keep state:_ parse and memo tables kept across
    mounts (`lf-diff.ts` `parses` and its `WeakMap`s keyed by Model such as
    `derivations`, `lf-trace.ts`'s WeakMaps, `timeline.ts`, `lf-tabs.ts`, `lf-toc.ts`,
    `lf-code.ts`, `lf-board.ts`, `dial.ts`) -> a `Query.Service` with `staleTime` (as
    `lf-code`'s `ColorCode`), `Atom.family`, `h.lazy` or the Model; Mounts that keep
    Model copies or run Commands (`lf-options-addition.ts` casting `RecordAction` and
    running it with `Effect.runPromise`, `lf-options.ts` `GroupLight.args`,
    `lf-sample.ts` `LivePage`, `lf-activity.ts` `SyncActivity`, `lf-board.ts`
    `BoardLight`) -> a Mount that reports facts while `update` decides and returns
    Commands (`07_browser/10_mounts.ts`); page-wide listeners kept in module tables
    (`lf-code.ts`'s `onUserInput` with its `hands` WeakMap, `lf-diff.ts`'s `stepIntents`
    WeakMap keyed by Model); `lf-text-document.ts`'s
    `drawingAfterPresentation`/`drawingLater` arrays; and `??= import()` caches
    (`lf-chart`, `lf-diagram`, `pierre`, `lf-file-tree`), which the module cache or
    `Component.lazy` already gives.
  - _Legacy hooks, leaked cleanups, and inconsistent patterns:_ sole `rowWalk`
    (`option-face.ts`), `lf-board.ts`'s `AskOwner` sending `--choose` to `lf-options`
    as a `CommandEvent` whose source is a detached `<button>`, `lf-toc.ts`'s synthetic
    `beforematch`, dropped `declare(...)` cleanups (`lf-diagram`, `lf-chart`,
    `lf-text-document`, `lf-trace`), sequence-counter and bounce Mounts,
    `Subscription.make` as `onPropsChange`, raw listeners duplicating
    `HtmlSubscription`, imperative `showPopover`/`hidePopover` vs
    `.popover("auto", open)`, and legacy imperative builders in `browser/runtime/lib/`
    (`offer`, `offerAction`, `el`, `rove`, `iconElement`) once chrome ports finish.
- **Widget-to-Leaf channels as Effect channels** (`effect-widget.ts` `declare()` copying
  `lf*` properties onto the host, `lfPreview`, `lfParts`, `lfElementsFor`,
  `lfRevealDatum`, the `drawn` events widgets dispatch for data they just rendered
  (`ReportDrawn` in `lf-call-diff`, and `lf-text-document`, `lf-diff`, `lf-prose-diff`,
  `lf-trace`), `failSoft(el)`, `lf-draft`'s `lf-error` and the `ErrorEvent`s
  `lf-timeline` and `lf-text-document` dispatch, `lf-board`'s `lf-announce` on `window`
  (`AnnounceGrab`, since `Announce` carries words alone), `elementById` beside
  `sourceById` in `widget-api.ts`, `lfSourceNode` on every drawn element and Seat host
  (read back by runtime modules, `lf-toc` and `toc-marks`), the `whileConnected`,
  `frameFor`, `setChildLists` and `setRenderedChildren` exports, `HoldReading`'s
  `rememberedBy` `WeakMap` keyed by host, which outlives its Mount on the path without
  `shown` that example widgets take (`lf-atlas-tree`, `lf-atlas-worker`,
  `lf-conversation-workspace`, `lf-thread-inbox`), and the remaining widget-producer
  channels on `host/widget-seat.ts` `makeSeatLayer`'s `bound` — `publishOutputs`,
  `handleDrawn`, `DispatchWidgetEvent`, which turns a widget's `$.emit` back into a DOM
  `CustomEvent` on the host, plus projection provenance marks in
  `records/projection/data.ts` `projectMarked`): carry what a widget tells Leaf through
  `defineWidget` (`report`/`collects` as `WidgetOutput` does, a `Command.Service`,
  `$.emit` handled in the Seat's own `update`) rather than through its element. For each
  channel, name its producer, its consumer and the public behavior kept before moving
  it. Widget rework weighs nothing; a new channel on `/runtime/effect-widget.js` is
  package-interface growth (`AGENTS.md`, "Growing the package interface"). _Keep:_ the
  events authored pages use: a page sends `lf-announce` on `window`, Leaf sends
  `lf-page-interface` on `document`, also on pages with no widget, and a widget's
  declared events reach the page's own listeners as bubbling DOM events (`lf-diagram`'s
  `lf-node-click`, emitted with `$.emit`); each element's own preview; and what
  `projectMarked` checks and writes besides provenance (a refusal of empty or duplicate
  datum keys, `data-lf-datum-label` mirrored into `aria-description`, the marks removed
  from datums no longer drawn, and `dataStamped` telling anchor readers to look again);
  and news held while the user reads in a widget that uses `HoldReading` without
  `shown`.
- **Frame pass as Effect UI's `AnimationFrames`** (`lib/frame-pass.ts`,
  `base/rendering.ts`): provide Leaf's one pass per frame as the document's
  `HtmlSubscription.AnimationFrames` (`listen`, `now`), so
  `HtmlSubscription.onAnimationFrame` runs in Leaf's pass and tests drive it with
  `TestAnimationFrames`; component frame work moves onto `onAnimationFrame`,
  `Renderer.onFlush` or `HtmlCommand.measure` as its owner ports, and the module queues
  (`queued`, `running`, `afterPaint`) shrink to the pass behind that reference.
  Packages' move off `nextRender`, `nextFrame` and `sizeObserver`, and `js_lint.py`'s
  refusal of raw `requestAnimationFrame`/`ResizeObserver`, wait on the render-gate
  decision. _Keep:_ one pass per frame in which geometry followers catch up before
  paint, and a settled reading that counts finite work only: playback
  (`nextAnimation`) and uncounted observers never hold inspection open, while
  `AnimationFrames.listen` fires every frame until released.
- **Testing idioms (`tests/runtime/`, `tests/AGENTS.md`,
  `browser/types/tsconfig.json`):** adopt `HtmlScene` for rendered views (missing on
  `lf-card`, `option-face`, `lf-diagram`, `lf-prose-diff`, `lf-worktree`,
  `lf-worktree-diffs`, `MarginCard`, and widgets with `Story`-only tests) and
  `HtmlPlay` + `TestHost` + `TestClock` for mounted multi-component and timer flows
  (retiring raw `setTimeout` waits, the `settle`/`settled` helpers, `afterDraw` used as
  a wait, `Date.now =` and `t.mock.timers`, and `requestAnimationFrame` stubs), provide
  test Layers with `layer(...)` instead of mutating `applicationState` directly, include
  `tests/runtime/` in TypeScript checking, and document Effect UI testing patterns in
  `tests/AGENTS.md`. `tests/runtime/dom.mjs` applies `build/vendor.mjs`'s
  `effectUiAdaptations` so tests run the Effect that ships; it changes only as the
  ledger's vendor seams do. Keep real-DOM tests where a Mount's body is the behavior
  under test, since `TestHost` answers for Mount bodies.

### Upstream Effect defects and candidate workarounds

- **Tracked upstream issues and vendor seams:** follow `Effect-TS/effect#11584`,
  `#11759`, and `#11760`, and file remaining standalone-reproduced ledger entries
  (including the `sharedRun.js` `byBound` and `kernel.js` `dirty.byPath` tree-indexing
  seams in `build/vendor.mjs`, which keep Effect UI's dirty-ancestor and bound-child
  reader lookups from scanning the whole tree—bound children: `lf-board`,
  `shot-component`, and any package's `Component.childMany`) in maintainer-approved
  batches. The next candidate is the `vendor.mjs` seam for a settled lazy child keeping
  removed nodes alive, which a plain `Component.lazy` repro looks able to show.
  `lf-activity.ts`'s attribute-order entry cites `#11443`, which is closed, so no open
  request tracks it. Keep the selection-preserving `replaceData` seam in
  `build/vendor.mjs` unless a Leaf design replaces it; since `keepSelectionAcross`
  (`records/history.ts`) also restores the selection, test a revision that edits the
  same text node beside selected words without the seam to learn which of the two holds
  it.
- **Candidate uncataloged workarounds (verify standalone per `browser/AGENTS.md`,
  "Renderers", before tagging as Effect faults):**
  - `state/semantic-application.ts`: each fold re-derives and freezes every widget with
    an action in force (`foldWidgetStates`, `state/projection/model.ts`) rather than
    only the affected widget (moving away from "an input's work depends on what
    changed", though bench order stays linear). Forced by avoiding multi-layer
    per-reading derived-atom chains while Effect Atom 4.2.x can let a deeper atom read a
    stale parent in a diamond; revisit once Effect Atom fixes diamond staleness or if
    input cost grows visibly.
  - `HtmlSubscription.keySequences` has no precedence by focus: with two nested
    components that each list `j`, the inner one alone answered whether focus was on the
    outer or the inner button (Effect 4.2.1, `HtmlPlay`).
  - `base/effect-runtime.ts`: `Logger.make` + `setTimeout` filtering Error-level logs
    for boundary-handled failures (`Renderer.mount` `fallback` handles them, yet Effect
    UI still logs at Error level; `host/widget-seat.ts` `reportOnce` reports via
    `lib/failure.ts` `reportFailure`, and every channel ends in
    `transport/layer-client.ts` `reportPageError`, which keeps its own de-duplication).
  - `lib/effect-helpers.ts`: `Contents` single-slot `Html.component` with `as never`
    cast returning sibling arrays (Effect UI `Html` has no `h.fragment`).
  - `base/command-declaration.ts`: `sameDrawnKeys` ref-swap wake (Effect UI does not
    re-notify a Mount when an `Html.Ref` moves) and synchronous
    `Effect.runCallback(refs.lookup)`.
  - `panel/floating-panel.ts`: capture listeners on the panel's mount point judge a run
    of clicks before Effect UI's delegated handlers, relying on Effect UI adding its own
    capture listener to the container later (`html/internal/dom.ts`), since a view's
    click payload carries no click count and its handler can't stop propagation.
  - Dummy sibling nodes for attaching multiple Mounts to one surface. The
    `strictRef`/`callbackRef` wrappers (`lib/effect-helpers.ts`) mostly carry callbacks
    and instances in props and go with the owners that pass them (Stage 3, "One chrome
    root").

## Open maintainer decisions

- **Command reference (`?`) scope** (_blocks:_ Stage 2 `KeyScopes`): list every
  surface's keys (keeps closed-surface registration in `PageMap` and `CommandReference`)
  vs list only what works where `?` was pressed.
- **Render gate's settled model** (_blocks:_ Stage 4's move of packages off
  `lib/frame-pass.js`, `HoldPresentation` and `afterPresentation`, and Stage 3's removal
  of `Seat`'s readiness owners): may `leaf page check --render` and the screenshot
  checks capture a page whose delayed widget work hasn't finished? Today they count
  frames, resize deliveries, holds and preparations, which Python reads
  (`render_checks.py`), and `src/leaf/source/js_lint.py` refuses raw
  `requestAnimationFrame`/`ResizeObserver` in packages so their work stays countable;
  that refusal is the author restriction a change would lift. If inspection stays
  deterministic, show completion on a delayed widget by the new means before removing
  the counted path or its guidance.
- **Who draws a widget's `<tag>`** (_blocks:_ Stage 4's moves of host-level behavior out
  of widgets' Mounts): `Seat` draws `<tag>` and the widget's view starts inside it, so
  27 package modules climb with `.closest("lf-…")`, mostly to their own host, 7 attach
  host listeners from Mounts, and widgets style the host with `lf-<tag>:has(...)`.
  Either `Seat` passes host events to the widget's component as messages and takes host
  attributes as reports (as `WidgetOutput` does), or the component draws its own root
  and carries the `lfWidgetHost` and `lfSourceNode` marks `Seat` sets today. Either
  changes the package interface. Before choosing, try Effect UI's headless parts
  (`03_headless/10_drawing-a-headless-component.ts`): the Seat supplies the host's refs,
  attributes and handlers, and the widget's view applies them to the root it draws;
  test it against `<tag>` and the Seat's loading and failure views.
- **Previews only on declared triggers** (_raise before:_ Stage 3's preview host): Leaf
  previews anything, the innermost wins, including caret and range targets, touch hold
  and arbitrary shadow targets, and keeps its own preview lifecycle and placement for it
  (`annotations/preview.ts`, `annotations/preview-placement.ts`). Limited to declared
  element triggers, the kit's `Tooltip` would own hover, focus, dismissal and placement;
  touch-hold and range-only previews would go, and an authored `title` would show the
  browser's tooltip.
- **Exact place on Back after a full reload** (_raise before:_ Stage 3's history item):
  Back restores the reading place by landmark, the passage selection, the caret and the
  panel's list row across reloads and revisions, which Effect's Router doesn't, so a
  Leaf layer stays over it (`records/history.ts`). Restoring the route, drafts,
  component state and the browser's own scroll instead would remove the layer's
  exact-place reconstruction after a reload, leaving entry naming and navigation order;
  a reader returning across a changed document might find the passage or row again by
  hand. Typed words and the editing position during a live revision stay either way
  (`SOUL.md`).
- **No-JS `--runtime` export painter** (_deferred cutover polish_): decide whether
  `--runtime` exports still run server-side `mark_declared` painting when JavaScript is
  disabled (`src/leaf/pages/exporting.py`).
- **Published site static HTML** (_deferred cutover polish_): decide whether
  `dev/leaf_dev/commands/site/_build.py` should emit pre-JS static HTML for `docs/` and
  `leaf.page`.

## Next checkpoint

**Trigger:** the end of Stage 2, or six transition PRs landed after this refresh,
whichever comes first; after that, the end of each stage or six transition PRs since the
last refresh, whichever comes first.

**Checkpoint procedure (run by the overseer before starting the next stage):**

1. **Blind whole-codebase census in a fresh session.** Run a read-only audit of
   `browser/runtime/`, `packages/`, `tests/runtime/`, and `build/` against
   `node_modules/effect/ai-docs/src/90_ui/`. Give the auditor only the Goals section of
   this file, `AGENTS.md`, `browser/AGENTS.md`, and current `main`—do not pass the
   staged roadmap or any session's open-items list until after the auditor delivers its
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

   Also review imperative `keys()` callers and `document.createElement` chrome shells as
   part of step 1's census.

3. **Sweep `Revisit when:` conditions and open decisions.** Check whether any landed
   change satisfied a revisit condition in "Kept outside Effect UI by design" or retired
   the premise behind an open decision, and whether code beside a boundary has grown
   past its stated reason.
4. **Refresh this file and rotate sessions.** Delete finished items, file newly
   discovered gaps into the right stage, update Open maintainer decisions and Next
   checkpoint for the upcoming stage, land the updated `notes/effect-ui-transition.md`,
   and start fresh implementer and overseer sessions from the refreshed file.
