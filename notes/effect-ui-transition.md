# Effect UI transition

Shared finish-line plan for moving Leaf's remaining imperative chrome surfaces onto
Effect UI (Effect 4.2.1). `browser/AGENTS.md`, "Renderers", defines the split between
views (`Html.component`) and host services (`Layer.effect` / `Layer.effectDiscard` or a
cohesive `Mount`), and owns the `Works around Effect:` ledger.

## Goal

Retire Leaf's remaining dual-world runtime so every chrome surface and widget view is
drawn by one idiomatic Effect UI tree (`Html.component`, written as
`node_modules/effect/ai-docs/src/90_ui/` writes the same job), while non-HTML
browser-host operations stay plain TypeScript Effect `Layer.effect` services (or one
cohesive `Mount` per widget box) rather than headless components. Faced with a problem,
ask how to solve it idiomatically within that split rather than patching around it; any
patch that remains stays quarantined in its own module rather than spreading through the
app. Each remaining change deletes an imperative owner or bridge and leaves the browser
runtime simpler to change than before.

## Destination and ratchet

The transition finishes when the milestones below land (or the maintainer pauses it):

- One Effect UI root on `<body>` (`document-root.ts`) draws the authored page and Leaf's
  chrome surfaces. One root stays outside the document tree by design: `<lf-age>`
  (`BrowserHost.defineElement`). A package's primary reader draws inside the document
  tree (3c).
- No document-pass stage scheduler runs. Region completion and supersession
  (`base/presentation.ts`, `host/presentation-claims.ts`) let a gesture wait for its own
  widgets and a render check wait for the whole page. Replacing or disconnecting a
  widget releases its old work, and an old completion never clears its replacement's.
- `uv run leaf-dev effect-census --check` refuses growth past `EFFECT_CENSUS_BASE` in
  each imperative-bridge and anti-idiom class `dev/leaf_dev/commands/effect_census.py`
  defines, with no committed `.tsv` file. Plain `Layer.effect` host-service state and
  cohesive widget `Mount` internals are not tracked.
- Pre-entry failure recovery (`prepaint.ts`, `bootstrap.ts`) stays outside the app so a
  page whose ES entry module fails to load stays readable, keeps typed words in its
  session-storage checkpoint (`lfCheckpoint`), finishes live-sample handshakes, and
  reloads on recovery.

## Settled maintainer picks

Do not reopen these decisions in later PRs; move any pick whose owner stabilizes into
that module's header:

- Package authors get no backward compatibility. A landing may change any part of the
  package interface, moving every bundled package, example and test in the tree with
  it, and keeps no shim, second form or boundary for a package outside the tree. Growing
  the interface still waits for the maintainer (root `AGENTS.md`).
- The document root mounts on `<body>`, not `<html>`.
- Leaf serves what its views draw and keeps the custom-element `pending-task` promise
  (static export waits on `pending-task`; page scripts that write code call `dressCode`).
- Keyboard `?` lists only commands that work where it opened; Leaf dialogs are native
  modals (`records/dialog-opening.ts`); one Mount per enrolled root hears page layers.
- Each surface draws a fresh anchored comment box (`annotations/composing/box-view.ts`).
- `leaf page check --render` checks once the tree draws with no busy widget and again
  one frame later.
- Reloads keep exact place via `prepaint.ts` `lfCheckpoint`: typed words return into
  fields with an `id` or Leaf's editors, and otherwise move once to the page draft. Back
  and Forward stay whole in `records/history.ts` until an Effect release ships
  `Effect-TS/effect#11909`, a Router step that leaves scrolling to the app (#9665).
- Each widget draws its own `<tag>` via `drawRoot`, draws its own Copy and spoken
  prefix, and keeps no Leaf part on `<tag>`.
- Forced thread return (#9669): the opening records which thread, and optionally which
  reader, the user asked for; seats and the margin report where the page can draw the
  thread; a thread Leaf placed in the panel returns once the page can draw it, carrying
  reply and focus without moving the user.
- Single-tree document rendering (`<template id="lf-source">`) stays.
- Effect places the margin's rows: the rail binds each row once and places it in its
  home (bound children), rather than keeping a seat per row that the layout moves rows
  out of.

## Pre-settled contracts and sequencing

Settle shared contracts and triage in-flight PRs before dispatching parallel builders:

1. **Keyed lifetimes inside `Layer.effect` host services.** Follow `browser/AGENTS.md`,
   "Renderers"; when a host service owns per-key browser resources, use Effect's
   `FiberMap` or `RcMap` instead of a manual map of finalizers.
2. **Editing session lifetime independent of any single field.** Caret, undo history,
   an upload and dictation live in the draft's session (`records/editor-sessions.ts`).
   An owner keeps the session in its own scope (`keep`), as the comment surface does the
   comment's and the panel the page draft's, and a field holds it while it is mounted.
   Save-refusal and `pagehide` resend stay on the document (`records/drafts.ts`).

## Milestones, failure modes, and gates

Item numbers match comments in `browser/runtime/` (`dom/press.ts`), so keep them. Do
not add milestones, items, or census classes without maintainer approval. Watch each
landing for ordering races between revision arrival, lazy widget loading, anchor
resolution and `leaf page check --render` readiness (`pageReadiness`, `rendered`), and
for `shift_watch` regressions.

### Milestone 1 — Retire the four mutable `mountChrome` roots: done

Every chrome surface is drawn by views under the document's one root, in the order
`ChromeRoot` draws them, and every layer Leaf closes lands the user by one form.
_Gate 1, 18 Dec:_ reviewed; its leftovers and the outside audit's corrections have
landed. "Completed items" lists the PRs.

**Contracts later work builds on.** Each lives in its module's header; read it there.

- **Placement** (`paintHomes`; `readings/target-paint-geometry.ts`,
  `features/margin-bars.ts`): a view draws and owns every node of a paint set and places
  each box in its home; host code only measures and writes styles onto the nodes the
  view registers, through one writer (`standStyles`).
- **Landing** (`handOn`, `records/dialog-opening.ts`): the update marks the layer
  closing, its draw closes it, and a Command the update issues hands the user on once
  that draw has committed. A landing on what the draw puts up is `HtmlCommand.focus`,
  host code that closes a layer uses `leaveCommand`, and an action that moves focus
  first clears a covering panel.
- **Where the user is** (`dom/focus.ts`, `onCurrentLocation`, `blurred`): readers hear
  only a script's last move, once the script ends.
- **The chrome slot** (`document-root.ts`): `ChromeRoot`'s child order is the contract.
- **Thread opening** (`records/thread/destination.ts`): the opening is state;
  `drawnAtom` derives where each open thread is drawn; `carry` follows the user across
  a move Leaf makes.
- **One field per comment box** (`records/comment-field.ts`), with its editing session
  (`records/editor-sessions.ts`).
- **Contributed controls** (`features/contribution-controls.ts`): each surface's view
  draws every attribute; a focus a contribution asks for is state that each surface
  lands from its own Command once its draw commits (`landAsked`).
- **Page modes** (`dom/page-modes.ts`): one provider owns every transition, a form the
  maintainer chose for now (the header names the alternatives).
- **Command dependencies**: a Command that needs a host is a `Command.Service` whose
  `toLayer` takes it; the root (`chromeCommands`, `document-root.ts`) or a widget's seat
  (`host/leaf-services.ts`) provides it.

**Still open from Milestone 1:**

- Outlet refusal is judged as the outlet's bar mounts (`StandBox`), after the home
  released the box, rather than in the seat's reading before; 3c, which owns where a
  thread can be drawn, moves it into the seat's reading.
- Keep `dom/layer-stack.ts` where native dialogs and authored shadow-root popovers need
  observation; keep `outside-keys.ts` (`relayedKeyboard`) while `partView` keeps its
  root.

### Milestone 2 — Retire orphaned document-pass stages and boot glue: done

The document pass, the repaint frame (`dom/repaint.ts`), the chrome's setup after the
draw and boot's startup sequence are gone. Each wait moved onto the committed element or
reading it needs, and each painter became a reading its view or host service follows.
_Gate 2, 21 Dec:_ closed. Trials showed that rebuilding a whole area removes thousands
of lines where porting each piece removed hundreds, and the maintainer chose Milestone
3; page search and the views' sync Scheduler move with 3a and 3b.

**Contracts later work builds on.** Each lives in its module's header; read it there.

- **Waits** (#10227, #10307): an interaction waits on the committed element or reading
  it needs, such as a reveal's `ready` (`dom/widget-elements.ts`), and never on
  whole-app presentation (`whenApplicationPresented`), which also waits for unrelated
  busy widgets and custom tasks.
- **Presentation** (#10466, `base/presentation.ts`): the page's presentation keeps only
  unfinished work. Each piece is held from the step that makes it until the draw that
  finishes it commits, so an old completion can't end its replacement's work
  (`host/widget-seat.ts`, `stands`).
- **Published readings** (D1–D4): a reading that must show once several owners have
  settled has one host Layer that reads it in the frame's pass and publishes it
  (`walkPublication`, `showWhereCommentGoes`).
- **Layers and flushes** (#10364): a Layer built before the root mounts hears no flush,
  and one supplied in the tree with `Component.provide` does. Work tied to an element
  binds where it mounts (`floating-panel.ts`, `bind`; `margin-rail.ts`, `RailMount`).
  The header of `application.ts` names the fact each remaining controller cycle would
  become as state.
- **Requirements** (#10286, `RootRequirements`): what each view, Command and widget
  under the root needs reaches `mountDocument`'s type, so a missing service fails to
  type-check; a widget asks only what `WidgetRequirements` names.
- **Sync Scheduler** (#10427): the panel's and the margin's Layers bring Effect UI's
  sync Scheduler, so typed words reach their draft in the task the user types in.
- **Faults** (#10415): Leaf's code reports a fault by logging it, and the document's
  logger is the only writer of the `Faults` queue (`base/effect-runtime.ts`).
- **Startup** (#10278, #10379): `runHeadScripts` owns the one wait before the page's
  scripts, and anchoring reads that they ran (`pageScriptsRan`). Only the page's first
  answer releases a presentation (`page-startup.ts`).
- **Revisions** (#10394, #10405, #10414, #10461): admission and install share one plan
  (`planRevision`), and the one hold reading (`midComposition`) asks the plan whether
  what the user works in stays `intact`. A hold's end reads `/api/state` afresh, since
  adopting an answer sets the page's clock. The comparison reads the asked base against
  the drawn page (`comparisonLoad`) and stands across a revision. History names a margin
  control by its row's and entry's keys (`focusKey`) and returns to it after
  presentation, by when the margin, which claims no presentation region, has drawn its
  rows.
- **Scroll boxes** (#10459): reach keeps one record per box that scrolls, held by its
  `data-lf-scroll` mark (`dom/reach.ts`).
- **What stays.** The root's `ReadingPlace` stays, and so do the arrival,
  reading-continuity, shadow-loading and layout watches (`dom/arrivals.ts`,
  `dom/shadow.ts`, `dom/scrolling.ts`), which hear what an author's script or a widget
  adds without a draw. The end-of-script reads (`dom/reach.ts`, `dom/root-headers.ts`,
  `margin-layout.ts`, `readings/passages.ts`, `anchor-placement.ts`, `host/delivery.ts`)
  serve calls made mid-script, which no draw's commit covers. Run no blanket
  `getService` sweep across modules unrelated to the area being rebuilt.

**Record.**

- **2a. Item 12 (Stage scheduler & orphaned glue): done.**
  1. Waits moved onto the committed element or reading (#10227, #10250).
  2. The thread stage went with every consumer on it (#10246, #10266, #10267).
  3. Boot and readiness: startup's waits (#10278) deleted `upgradeWidgets` and the
     hand-set `anchoringReady`; component requirements (#10286) deleted `mountRoot`'s
     cast and the casts that dropped requirements; E (#10307) deleted
     `presentedAfterDraw`; F (#10308) deleted the head press's `afterScript` hop; D1–D4
     (#10310, #10312, #10323, #10332, #10351) deleted `dom/repaint.ts`; C1 (#10364,
     #10369) deleted the chrome's `mountChrome` and boot's setup after the draw; C2
     (#10379) deleted boot's `startPage`, `presentPage` and `lf-presentation`; G
     (#10466) made a widget whose answer places a `Busy` hold the page until it has
     drawn the value it was given.
- **2b. Remaining Item 13/14 glue: done.** The comparison across a revision (#10394), a
  margin entry across a document replacement (#10405) and revision admission as one
  reading (#10414) deleted the comparison's switching off and on, the margin's own
  install handoff, the heartbeat's admission check and `whenNotTyping`.
- **2c. Native selector matching: done (#9755, #9774)**
  (`readings/authored-tree.ts`, `view`).
- **2d. What Milestone 1's largest ports left beside their views: done (#10365,
  #10366, #10380).** A drawing's picture is data (`drawingPicture`) and the root adopts
  no nodes; the ink follows only `inkAtom`; Capture area's view requires its pointer
  claim; the margin's homes write through `standStyles`; the panel's reader only finds
  cards (`cardReader`); the command reference's ↑ and ↓ issue `SayPlace`.
- **2e. What the kept list could still give up: done (#10415, #10427).** Faults go
  through the logger, arrival watches have one form, two script-end invalidations went,
  the panel is a Feature made from its controller's own props, and the aim and the
  comment surface read Draw mode, Capture area and Select mode from their owners.
- **Gate 2 cuts: done.** One record per scrolling box (#10459), presentation that keeps
  only unfinished work (#10466), and one plan for a revision's admission and install
  (#10461).

**Still open from Milestone 2:**

- The Page Map's disclosure press lands a frame after the press (`PressMapControl`,
  `nextRender`) on the first related entry the map shows, else on the disclosure. Its
  contributor publishes what the press reveals or hides only when it next draws, so an
  ask made at the press would land on an entry a closing press is about to hide; the
  landing needs the map to read the press's result first; the closing trace takes it
  with the page map.
- The margin's location keeper for an install in place (`margin-projection.ts`,
  `captureCurrentLocation`, `restoreCard`) holds only an open card: where the install
  hides the card's passage, it opens the card's thread in the floating panel with the
  user in it, and without it the card would close and the thread open nowhere. 3c
  retires it into the thread's destination (`records/thread/destination.ts`, `carry`). _Case:_
  `test_a_card_open_across_a_revision_opens_where_its_passage_stands[in-a-closed-tab-in-place]`.

### Milestone 3 — Rebuild each remaining chrome area whole

The maintainer chose on 21 Dec to rebuild every remaining area with no decision between
them, and to run work concurrently by default: landings are built side by side unless
there is a reason not to (execution rules below). The escalation triggers and zoomed-out
reviews below still stop dispatch. Each landing rebuilds its area around Effect UI state
and commands, moves every caller with it and deletes the owners it replaces, and
replaces its entry here with what now holds. Give no credit for code removed by leaving
behavior out.

Every landing keeps these rules:

- **One writer for each piece of state** (`browser/runtime/AGENTS.md`, "One writer for
  each fact"). The owner makes each transition through its own act, which any module
  may call. It exports no generic dispatch or setter for other modules to change its
  state through, and no other module writes back into it.
- **State and dependencies live where Effect UI puts them.** State only one view uses
  lives in its Model. App-wide state only the tree uses is a hosted provider
  (`Component.provide`, read with `reads`, changed with `$.send`;
  `ai-docs/src/90_ui/05_state/45_app-wide-providers.ts`). State that host code also
  reads or writes is an Atom that views read through `get` or `UiAtom.share`
  (`60_sharing-atoms.ts`). A stable service is acquired when the Layer that uses it is
  built. A lower runtime layer (`eslint.config.mjs`, `runtimeLayers`) that needs a
  higher one's capability declares the service, the higher layer provides it, and the
  root composes both. A replaceable capability is registered for its supplier's
  lifetime. No landing settles construction order with a controller kept in an atom (the
  panel trial's `readThreadsFrom`), a module-level mutable slot (`annotations/overlay.ts`,
  `standOverlay`; `records/thread/thread-keys.ts`, `threadAtPlace`) or a late
  `getService`. A fact lives in no other form (`browser/AGENTS.md`, "Renderers"): the
  maintainer holds this strictly, and each landing's PR names every module variable,
  handed-on restorer (`application.ts`, `patchLocations`) or DOM-attribute fact left in
  its area, and why.
- **A request is state or an act.** A view asks by changing state its target reads, or
  by calling the target's act. A request that must arrive again while the state stands
  still, such as a second press of the search key, goes through `PubSub.unbounded` and
  `Stream.fromPubSub`, as `records/views.ts` does. Neither a counter atom nor a
  hand-rolled listener set carries one.
- **Work runs from an owner that outlives it.** A Command is issued from the instance
  that outlives its effect (`ai-docs/src/90_ui/01_basics/40_command-results.ts`). A
  navigation that can replace the view that started it, such as Show on page from the
  panel, runs in one surviving owner shared by every entry point, in a `FiberHandle`
  or one `mode: "switch"` Command of that owner. A newer navigation supersedes it, and
  a superseded one can no longer commit a handover, focus or history step. Interrupting
  an `Effect.promise` doesn't stop its DOM work, so each such step checks it is still
  current.
- **A view is keyed by the lifetime of the record it edits or shows.** An update to
  the same record keeps the reader's place and unsent words; a reset the user asks for,
  such as reopening a list at its top, may change the key. A key never holds a value an
  arriving event changes for the same record, such as a list's grouping. An editing
  session lives outside any field that can be replaced (pre-settled contract 2).
- **After a write, read by what needs the result.** Inside an `Atom.batch`, a write
  marks its readings stale only as far as invalidation has reached, and an explicit read
  can rebuild a node early, so a derived reading read mid-batch, or in a subscriber a
  commit runs, can be stale. Returning from a nested batch is not the outer commit
  (Effect 4.2.1, `AtomRegistry.ts` 1017–1034, 1072–1082, 1442–1477). An act that needs
  its own transition's result uses that value directly, a derived reading has no side
  effects, and a view or DOM effect that needs several owners' settled state tracks the
  committed reading. `createStateAtom` adds no derived hop of its own: it exposes its
  writable atom as a read-only type (`base/state-atom.ts`, #10486).

**Thread ownership.** 3c, 3d and 3d′ finish against one contract: each fact about a
thread's opening, drawing and landing is reported once, by the owner that knows it, and
one owner composes them. No owner adds a promise, resolver, callback slot or second
cancellation for a fact another reports, and no general landing service stands between
them.

| Fact                                                                         | Reported by                                                                                                                                                                | Read by                                                                                                                                             |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which thread is open, and the reader the user asked for                      | the opening (`records/thread/destination.ts`): routes `record`, views `release`, `leave`; the margin's entries `entriesChanged`                                            | every reader, travel                                                                                                                                |
| A reader can draw a thread now                                               | each reader for its own life: the primary (`attachPrimary`, `released`), seats (`outlets.ts`), the margin's card (`supplyCard`)                                            | the opening                                                                                                                                         |
| Where the open thread is drawn, and which reader stands it                   | the opening composes it (`drawn`, `openingMoves`); it chooses what becomes of the card's thread as the margin's entries change (`cardChoice`)                              | every view of the thread; travel's passive moves                                                                                                    |
| Which thread the user is at                                                  | the opening's readings, provided once (`ThreadsHere`, `records/thread/thread-keys.ts`)                                                                                     | `c` and a drawn thread's keys alike                                                                                                                 |
| The rail's homes committed (#6)                                              | the rail, from its own Mount as the draw that moved them commits, naming the homes; unchanged homes complete at once                                                       | what reads a row's box after a pass                                                                                                                 |
| A card's placement for a request (#5)                                        | the card, synchronously from its own flush, with the opening or placement request it satisfies (no PubSub hop: 3193b00f7e)                                                 | travel waits for its own request's placement or its replacement; the transcript takes each placement; geometry asks the mounted card to place again |
| Which navigation is current, and the right to focus, scroll and step history | travel (`features/anchor-travel.ts`, `navigations`): one `FiberHandle` runs each route, the next run interrupts it, and only the latest navigation's intent commits a step | every route; the opening, which places no thread while one runs (`reportTravel`); passive moves defer to one still landing (`travellingTo`)         |

A route is an Effect: its waits on readers, seats and arrivals interrupt with it, and a
reader's open takes a signal that ends with the route or the reader. A passive move runs
in travel's `switchMap`; one that opens the thread records the opening, which changes
the reading under it, so its route outlives the move in travel's scope. A repeated
placement at the same key is its own request, so a wait on its key alone, which
the last placement already satisfies, is no wait. Callers made before the root reach
travel's navigations through the root's services until they run inside Effect.

The landings, in order:

- **3a. Floating panel: done (#10488).** Each module of `panel/` writes its own state
  through named acts and each press runs its Command (`panel/presses.ts`); page search
  reads Select mode's own state (`PageSearch`); the root's views take the sync Scheduler
  once (`browser/leaf.ts`). `readThreadsFrom` and `destination.ts`'s Scheduler are 3c's.
- **3a′. Panel motion and arrival: done (#10493).** The box moves as the panel's state changes
  what it stands at, read before and after each draw of the root from the box's Mount
  (`panel/box-motion.ts`, `standBox`; `panel/panel.ts`, `PanelHost`'s
  `Renderer.onFlush`), and what the panel asks of the box is state the box reads, set
  by named acts (`held`, `sentFrom`). A view's arrival waits on the opening its own
  mount stands (`panel/panel-nodes.ts`, `standView`; `panel/panel-nav.ts`,
  `viewArrival`), Resume writing on the page box's Mount (`panel/field.ts`,
  `StandPageBox`), and the place in the list under a view is an atom panel-nav
  writes (`place`).
  Readers of `notifications.ts` take the atoms the service sets. Gone: the `boxMotion()`
  slot, the opening record, `arriving`, the `places` WeakMap, the page box's promise,
  the field's `leftReply`, the four pass-through hops and the panel's `PanelFlush`.
- **3b. Comment box: done (#10631).** The box's state lives in `annotations/composing/box.ts`
  alone, changed through its operations and read elsewhere as a `StateReading`. The draft
  store is the one copy of the box's words, mode and drawing (`boxDraftAtom`). What a
  gesture does to the box is `box-acts.ts`, where `c` goes is `comment-destination.ts`,
  and the selection gesture is `page-selection.ts`. `box-view.ts` draws the box and runs
  its events through one Command service (`boxActsLayer`). The aim, Design mode, Select
  mode, drawing, capture and page geometry are modules. The margin reaches them through
  `supplyMargin` (`annotations/overlay.ts`), which the overlay's own Layer writes. Where
  the user is among threads (`ThreadsHere`) and the page's field (`PageField`) are
  services the comment Layer acquires as it builds. Gone: `surface.ts`,
  `anchored-comment-box.ts`, `selection.ts`, the factories those modes were built by,
  their forward declarations in `application.ts`, and the `standOverlay` slot.
  CodeMirror stays behind `<leaf-text>` (`text-field.ts`), whose textarea-like host 25
  runtime modules and 150 test files address.
- **3c. Opening and moving a thread: done (#10667).** One opening
  (`records/thread/destination.ts`) holds the open thread and the reader asked for, and
  what each reader reports it can draw, each registered for its supplier's life: the
  margin's card (`supplyCard`, `MarginCard`: its entries, their geometry, the opener)
  and the page's primary reader (`attachPrimary`). Where the open thread is drawn is
  one reading of those (`drawn`), which decides the yield: a card stands its thread
  only while its passage is drawn. Anchor travel is the one navigation owner above it
  (`features/anchor-travel.ts`, `features/thread-routes.ts`): every route to a thread,
  Open in panel and Show on page (`moveThread`), Show in message, and the passive moves
  that carry a user in a thread, on the same part with their words and caret, to where
  it is drawn as the readers change, across a revision and a replaced primary reader
  too, each user navigation superseding the one before (`navigations`). The floating panel
  and the margin supply what they do as an arrival lands (`supplyClearance`,
  `supplyFocus`). `c` and a drawn thread's keys read the opening's own readings
  (`ThreadsHere`). A
  package's primary reader draws its parts in the page's tree (`ThreadPart`); one drawn
  inside a package's own shadow root went (Max, 22 Dec). Gone: `application.ts`'s
  two-way wiring, `readThreadsFrom`, travel's `travelling` map and intent counter, its
  navigation atom holding an `AbortController`, the routes' `Promise.race`, never-aborted
  passive signal and `runWait` slot, thread keys' `threadAtPlace` slot, the primary's open controller, the panel's and
  margin's location keepers with `patchLocations`, `continueReply` and
  `replyDestination`, the panel's reading landing, the primary reader's own roots, and the
  tests' own roots in the runtime (`mountChrome`, `afterDraw`) with the keyboard's relay
  for them.
- **3d. Margin overlay: done (#10675).** As its entries change, the margin reads how they
  stand for the card's thread (`margin-place.ts`, `readCard`), the opening chooses
  whether the thread stays, goes open elsewhere, closes or steps on
  (`records/thread/destination.ts`, `entriesChanged`), and the card is placed for that
  choice (`placeCard`). The trace is a reading of the pointer's row, focus, the card and
  the thread the user is in, painted from the margin's chrome Layer
  (`margin-projection.ts`, `trace`). Each landing of the card's placement reports one
  fact, with the request it answers (`margin-card.ts`, `landed`): its thread takes it in the task it lands in,
  and a route or the off-flow judge waits for its own request's placement or a
  later one's. Gone: `decideCardTransition`, the opening's `advance`,
  `refreshHighlight` and its closure state, and the card's route resolver
  (`pending`), its ask slot (`asked`), its placement slot and stream (`stood`,
  `placements`) and `standsAt`. The Send growth keeps its
  `SendFrame` route and frame reservation, since a step view transition snapshots the
  box after Send has emptied its field; the maintainer has the options.
- **3d′. Margin layout** (`annotation-overlay/margin-layout.ts`,
  `margin-carriers.ts`). The packing algorithm stays; its state carried between passes,
  its row registry and its observers move into one owner scoped to the rail.
- **3e. Versions: done (#10668).** `Versions` (`features/version.ts`) is a host service in
  the root's scope: state application asks it to admit each newer revision
  (`prepareActivation`), the state feed reads again as a held revision's hold ends
  (`rereads`), as it does once the user asks for the latest over what they hold
  (`showLatest`, `latestAsked`), and the page's startup and history take arrival and
  departure from it. What it needs of the chrome above it is the root's `RevisionHost`;
  the open thread and the reply in it are 3c's opening. Versions' presses call travel's
  acts. The comparison is off, loading or showing, with one writer (`compare`), and the
  picker reads its selection; its load is mounted in Versions' scope with the services
  the Layer acquired, and continuity's watchers and listeners end with that scope. Gone:
  `createVersionController` and its forward closures, `getService(StateFeed)` and the
  Layer that followed the hold, the `versionPicker` registry, the picker's bound
  comparison atom, the module-level revision cache, the comparison's import-time mount,
  late service lookups, `committed` and `stoodAt`, and continuity's late `UserInputs`.

Not rebuilt: the algorithms for authored readings (`readings/`), CodeMirror's editing,
floating placement, the selection gesture and search slicing. Their view lifetimes,
registrations and dependency wiring move with the landing whose interaction uses them.

**Closing trace.** At the last landing, trace what still stands between Leaf and the
Goal: the panel's walks and dialogs no landing above rebuilds (`navigation.ts`,
`on-list-walk.ts`, `go-to-sequence.ts`, `change-walk.ts`, `command-reference.ts`,
`page-map-dialog.ts`), key registration (`dom/keyboard/outside-keys.ts`,
`declareKeys`), the shared runtime helpers (`base/document-context.ts`,
`base/state-atom.ts`, `base/effect-runtime.ts`, `readings/effect-root.ts`,
`lib/effect-helpers.ts`), and the listeners `dom/focus.ts` and `dom/press.ts` start at
import, with the panel's state they hold or memo (`walkedCard` and `held` behind
`standsAt` and `holdPagePlace`, `iconUrls`, `loadingReading`, `pendingSeats` and the
Leaf icon's seat registry). For each surviving boundary, name the behavior it serves
that a user or a package in the tree relies on; the zoomed-out review reports any
without one before the transition is called complete.

## Out of scope

- **Item 15 widget Mount rewrites (`packages/`).** Bundled widgets already run as
  `defineWidget` Effect UI components; leave working widget `Mount`s, refs, and local
  state alone unless a concrete user bug requires changing them. One such bug stands:
  `lf-suggestion` builds its word emphasis (`lf-sug-ins`, `lf-sug-del`) as
  `StaticRange`s over its slots' text when its children or outcome change
  (`syncEmphasis`), so a nested widget that redraws its own markup afterwards, as
  `lf-options` does, leaves the ranges on detached text; main shows the insertion tint
  on those option labels only until something repaints them.
- **Item 18 (`Query.StreamService` / `Command.Service` transport rewrite).** In Effect
  4.2.1 an Atom built with `Atom.runtime` can follow a stream query via
  `changes(args)`, but it can skip intermediate values in a chunk and does not guarantee
  a same-task update, and a latest snapshot alone cannot account for each gesture's
  receipt. `StateFeed` (`host/state-feed.ts`) and `Delivery` (`host/delivery.ts`)
  already run as `Layer.effect` services over the canonical ledger
  (`records/pending/state.ts`). The prototype (`agent-a7d882d5fd25a19c4`) does not
  cover dependent-refusal recovery (`semantic-application.ts:1409–1439`). Reopen only
  for a concrete transport defect or an owner it demonstrably deletes.
- **Rewriting recent working ports (`lf-draft.ts`, `comment-marks.ts`, bounded
  `keepAlive` families):** `lf-draft.ts`'s four Mounts sit on distinct nodes and
  lifetimes (`#9656` was an undo fix); `Atom.family` + `Atom.keepAlive` keys are bounded
  per document (use `Atom.setIdleTTL` only if key churn reproduces); `CommentMarkSurface`
  is already a `Layer.effect`, and `browser/AGENTS.md` plus the ratchet stop new copies.
- **Back and Forward Router migration** until an Effect release ships
  `Effect-TS/effect#11909` (#9665).
- **Item 17 frame-pass and test-harness rewrite.**

## Execution rules and escalation triggers

- **One overview session and one fresh builder per operation.** When two subsystems
  each need a bridge only because the other still uses it, the overview session can try
  moving the operation and all its callers together in an isolated prototype before
  dispatch. Give one builder the whole approved change and retire the builder on merge.
- **Update the plan inside landing PRs.** A PR that lands an item or milestone updates
  its entry here in the same PR, in one line (outcome, contract home and PR number; the
  account goes in the commit message), so this file
  stays current on `main` with no standalone `Plan:` PRs; update it outside landing PRs
  only on maintainer decisions or gates. Judge each PR by the owner, writer or round
  trip it deletes, using large net line growth only to screen for an old owner kept
  beside a new one.
- **Design discipline, review severity, and rechecks.** No item builds an intermediate
  form that a later item must take apart. A request to a child is state the child reads
  (or an act of its own controls, keys, Subscriptions or parts), never a counter prop
  (`05_state/10_who-owns-the-state.ts`). Review findings cite file and line and hold
  merge only for what a user meets in ordinary use (a rarer fault gets a line; a cut no
  user notices goes in before landing). A recheck asks only whether each fix addresses
  its finding and broke nothing.
- **Fast PR CI, focused local verification, and `leaf-dev bench`.** Leave
  `.github/workflows/ci.yaml` unchanged. Builders run the focused browser tests for the
  subsystems they touched (`tests/AGENTS.md`, "Selecting checks") and answer for growth
  with `leaf-dev bench`, base beside head, on the generated pages and inputs the change
  can reach, fixing any new over-limit reading or raised order before landing (root
  `AGENTS.md`, "Responsiveness"). Tend does routine PR review; cross-harness Codex
  review is reserved for contract moves and the zoomed-out review below.
- **Concurrent by default.** Builders run side by side unless there is a reason not to
  (the maintainer, 21 Dec). A builder whose area needs a contract another builder is
  still writing starts from that builder's branch once the contract is written, and
  merges after it; it doesn't build against a guess at the contract. No two builders
  own one transition.
- **Stop and escalate to the maintainer immediately when any trigger fires:**
  1. **A settled contract becomes unsettled:** Any port that would reopen a recorded
     maintainer pick or merged contract (such as `#9669`'s forced thread return).
  2. **Framework friction or scanner edits:** Any missing Effect capability, proposed
     patch in `build/vendor.mjs`, new `Works around Effect:` entry, or edit to
     `dev/leaf_dev/commands/effect_census.*` in a builder PR. Require a minimal
     reproduction and the user-visible cost of keeping the existing owner.
  3. **Double ownership or weakened checks:** Any port that leaves two owners for one
     transition, weakens a behavioral test, or needs more than one corrective attempt on
     the same failing invariant.
  4. **Scope boundary:** Before dispatch, name the owner being deleted, every affected
     subsystem, surviving consumers and permitted shared-contract changes. Stop for
     overlap with another active builder or if landing needs a change outside that
     scope.
- **Zoomed-out review every $1,500 of spend.** The transition has no spending limit.
  Each time the overview, builder and review sessions have together spent about $1,500
  more since the last zoomed-out review, and at each gate, the overview session stops
  dispatching new builders and has a fresh reviewer in another harness judge the whole
  effort. Measure the spend from a recorded baseline with `accounts sessions`, which
  folds subagents into parents, omits Tend CI and prices unknown models at $0. Give the
  reviewer the Goal, base and head, and leave the overview session's verdicts out of the
  brief. The reviewer first chooses a completed port, follows an interaction as
  `browser/AGENTS.md`, "Renderers", describes, traces its service dependencies and
  checks a second action across the same boundary. Only then do they compare with the
  plan, the owners each merged PR added and deleted, the open PRs and the change in
  ratchet counts, and answer:
  1. Is Leaf closer to plain Effect UI, with fewer patches, and the remaining patches
     kept in their own modules?
  2. Is any work building a Leaf mechanism where Effect UI already has a form?
  3. Has a topic, constraint or file come up again, a sign that a hard cutover is being
     put off?
  4. Building toward the Goal from scratch, which constraints this work keeps would you
     drop, and what would dropping each cost?
  5. Is the remaining plan still the shortest way to the Goal?

  The answers go on the overview session's page. When they find the work on track,
  dispatch resumes. When any answer finds drift, dispatch stays paused and the finding
  goes to the maintainer as a decision before new work starts; open PRs continue unless
  the review names them. For each correction the maintainer accepts, put a case that
  exposes the problem in the owning plan entry and check it on the candidate head before
  closing the finding. If the behavior stays, explain what requires it and why a
  narrower solution failed.

## Completed items

- **1 (Composition root):** one root on `<body>` (#9300, #9318).
- **2 (Keyboard cutover):** reported `KeyScopeRows` fold, native modals, enrolled-root
  layer Mounts, keys heard as Effect UI hears them (#9218, #9379, #9589, #9590, #9595,
  #9596, #9627, #9661).
- **3 (Previews):** Page Map, media viewer, kit `PreviewCard` and `Tooltip`, the walks'
  step commands (#9258, #9307, #10232).
- **4 (Page readings):** `PageWalk`, `withSource`, `Reactivity` keys (#9342, #9424).
- **5 (Thread outlets):** `records/thread/outlets.ts` (#9420).
- **6 (Comment box):** fresh anchored comment box, keyed draft atom, editing sessions,
  one `CommentField` for every box (#9567, #9628, #9702, #9709).
- **7 (Focus & input counting):** `UserInputs` Layer, root node-focus preservation
  (#9427).
- **8 (Thread cards & forced-return contract):** one `ThreadCard`, forced return,
  opening as state, one reading of where the open thread is drawn, the margin's card
  under the document root (#9470, #9535, #9669, #9675, #9752, #9782, #9803, #9856).
- **9 (Margin rail and contribution controls):** the rail, marks, notes and contributed
  controls drawn by views on every surface (#9605, #9657, #9671, #9788, #9923, #9962,
  #10217).
- **10 (Floating panel):** the panel drawn by the document's root from its view (#9666,
  #9797, #9916, #10255).
- **11 (Chrome):** Design mode, key badges and chips, block controls, margin bars and
  faces, page modes, the closers, drawing and Capture area, the chrome slot, Commands'
  hosts through a Layer (#9604, #9606, #9614, #9986, #10033, #10046, #10063, #10076,
  #10077, #10094, #10113, #10121, #10132, #10144, #10152, #10237, #10244, #10262).
- **13 (Views, revision planning, & reload checkpoint):** `Views` service, caller-tree
  revision planning, single reload checkpoint (#9599, #9660, #9668).
- **15 A–H (Widget architecture):** `Seat`, `drawRoot`, `Component.lazy`,
  `WidgetOutput`, `StandIn`, keyed `lf-text-document`, `lf-board` card, `shadowStage`
  (#9237–#9634).
- **16 (Per-key bound data):** `host/data.ts` (#9190).
- **19 (Focus rings):** browser `:focus-visible` and `:has()` (#9476).
- **20 A–C (Startup app state):** `UserInputs`, sample traffic/head, `KeyValueStore`
  storage (#9512, #9531, #9560, #9600).

## Open maintainer decisions and upstream defects

- **Deferred:** whether the published site emits pre-JS static HTML for `docs/` and
  `leaf.page` (`dev/leaf_dev/commands/site/_build.py`).
- **Tracked upstream Effect issues:** `Effect-TS/effect#11759` is open. `#11584`,
  `#11760`, `#11909` and `#11931` (which restores scroll between same-URL history
  entries) are fixed on Effect's main and wait for a release after 4.2.1.
  Standalone-reproduced `Works around Effect:` entries go upstream in
  maintainer-approved batches (`browser/AGENTS.md`, "Renderers").
- **Unverified upstream Effect defect candidates:**
  - Deeper Effect Atom reading a stale parent in a diamond (4.2.x).
  - `HtmlSubscription.keySequences` delivering a key bound on two nested components to
    the inner one regardless of focus.
  - `Atom.kvs` reading its key only once and storing its default under a missing key
    (`state/storage.ts`, `preference`).
  - `open(true)` drawing a non-modal dialog through `show()`, which steals focus on load
    (`internal/dom.ts`, `showDialog`; `lf-sample` sets the `open` attribute instead).
  - `Renderer.onFlush` firing on every tree write, forcing a FLIP `Mount` in a one-tree
    app to measure on unrelated draws (`lf-board.ts`'s `MoveCards` caches each card's
    last box instead; `#9685` hit the same cost measuring diff boxes on every flush).
