# Effect UI transition

Shared finish-line plan for moving Leaf's remaining imperative chrome surfaces onto
Effect UI (Effect 4.2.1) and retiring the orphaned document-pass scheduler.
`browser/AGENTS.md`, "Renderers", defines the split between views (`Html.component`) and
host services (`Layer.effect` / `Layer.effectDiscard` or a cohesive `Mount`), and owns
the `Works around Effect:` ledger.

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
  chrome surfaces, retiring the mutable `mountChrome` roots (`floating-panel.ts`;
  1a retired `input.ts`'s two, 1b `margin-card.ts`'s). Two roots stay outside the document tree by
  design: `<lf-age>` (`BrowserHost.defineElement`) and `primary-reader.ts:partView`
  (mounted with its own root for tooltip/shadow-root scoping; its `mountChrome`,
  `relayedKeyboard`, and `afterDraw` boundary stays).
- The document-pass stage scheduler is retired (2a, step 2). Region completion and
  supersession (`base/presentation.ts`, `host/presentation-claims.ts`, used by
  `host/widget-seat.ts`, `host/pending-tasks.ts` and a package's reader, `threads.ts`)
  must still let a gesture wait for its own widgets and a render check wait for
  the whole page. Replacing or disconnecting a widget must release its old work
  without letting an old completion clear its replacement's work.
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

- The document root mounts on `<body>`, not `<html>`.
- Leaf serves what its views draw and keeps the custom-element `pending-task` promise
  (static export waits on `pending-task`; page scripts that write code call `dressCode`).
- Keyboard `?` lists only commands that work where it opened; Leaf dialogs are native
  modals (`records/dialog-opening.ts`); one Mount per enrolled root hears page layers.
- Each surface draws a fresh anchored comment box (`annotations/composing/anchored-comment-box.ts`).
- `leaf page check --render` checks once the tree draws with no busy widget and again
  one frame later.
- Reloads keep exact place via `prepaint.ts` `lfCheckpoint` (typed words return into
  fields with `id` or Leaf's editors, otherwise move once to the page draft). Back and
  Forward stay whole in `records/history.ts` until `Effect-TS/effect#11909`, a Router
  step that leaves scrolling to the app, ships (#9665).
- Each widget draws its own `<tag>` via `drawRoot`, draws its own Copy and spoken
  prefix, and keeps no Leaf part on `<tag>`.
- Forced thread return (#9669): the opening records which thread and optional reader the
  user asked for; seats and the margin report where the page can draw the thread; a
  thread Leaf placed in the panel returns once the page can draw it, carrying reply and
  focus without moving the user, retiring `returnToPage` and `yieldPreview`.
- Single-tree document rendering (`<template id="lf-source">`) stays.
- 16 Dec: Effect places the margin's rows: the rail binds each row once and places it
  in its home (bound children), not a seat per row the layout moves rows out of.

## Pre-settled contracts and sequencing

Settle shared contracts and triage in-flight PRs before dispatching parallel builders:

1. **Keyed lifetimes inside `Layer.effect` host services.** Follow `browser/AGENTS.md`,
   "Renderers"; when a host service owns per-key browser resources, use Effect's
   `FiberMap` or `RcMap` instead of a manual map of finalizers.
2. **Serial proofs before parallel fan-out (actual owner deletion required).** Each
   serial proof must demonstrate an imperative owner disappearing, with its consumers
   working and the replacement simpler to explain—never an intermediate layer that adds
   hundreds of lines while keeping every chrome root alive. All three have landed: the
   comment box (1a), thread opening as state (#9752) and one reading of where the open
   thread is drawn (#9782, the maintainer's pick of 15 Dec).
3. **Editing session lifetime independent of any single field.** Caret, undo history,
   an upload and dictation live in the draft's session (`records/editor-sessions.ts`);
   save-refusal and `pagehide` resend stay on the document (`records/drafts.ts`).

## Milestones, failure modes, and gates

Item numbers match existing comments in `browser/runtime/` so references stay valid.
Do not add milestones, items, or census classes without maintainer approval.

### Milestone 1 — Retire the four mutable `mountChrome` roots: done

Every chrome surface is drawn by views under the document's one root, in the order
`ChromeRoot` draws them, and every layer Leaf closes lands the user by one form. Gate 1
reviewed it on 18 Dec; its four leftovers and the outside audit's three corrections
have landed. "Completed items" below lists the PRs.

**Contracts later work builds on.** Each lives in its module's header; read it there.

- **The placement contract** (`paintHomes`; `readings/target-paint-geometry.ts`,
  `features/margin-bars.ts`). A view draws and owns every node of a paint set and
  places each box in its home; host code only measures and writes styles onto the nodes
  the view registers.
- **The landing form** (`handOn`, `records/dialog-opening.ts`). The update marks the
  layer closing, its draw closes it, and a Command the update issues hands the user on
  once that draw has committed. A landing on what the draw puts up is
  `HtmlCommand.focus`. Host code that closes a layer uses `leaveCommand`.
- **Where the user is** (`dom/focus.ts`, `onCurrentLocation`, `blurred`): readers hear
  only a script's last move, once the script ends (#10114).
- **The chrome slot** (`document-root.ts`): `ChromeRoot`'s child order is the contract.
- **Thread opening and where it is drawn** (`records/thread/destination.ts`): the
  opening is state; `drawnAtom` derives where each open thread is drawn; `carry`
  follows the user across a move Leaf makes.
- **One field per comment box** (`records/comment-field.ts`), with its editing session
  (`records/editor-sessions.ts`).
- **Contributed controls** (`features/contribution-controls.ts`): each surface's view
  draws every attribute; a focus a contribution asks is state each surface lands from
  its own Command once its draw commits (`landAsked`).
- **Page modes** (`dom/page-modes.ts`): one provider owns every transition, a form the
  maintainer chose for now (the header names the alternatives).
- **Command dependencies**: a Command that needs a host is a `Command.Service` whose
  `toLayer` takes it; the root (`chromeCommands`, `document-root.ts`) or a widget's
  seat (`host/leaf-services.ts`) provides it.

**Still open from Milestone 1:**

- Outlet refusal is judged as the outlet's bar mounts (`StandBox`), after the home
  released the box, rather than in the seat's reading before.
- About's Show on page carries the element to show and the press's intent through a
  message, an event, a message of the root's and a Command's args (`elementRef`,
  `callbackRef`: `panel/page-inspection.ts`, `ReadyToShow`, `RequestedShow`;
  `document-root.ts`, `ShowRequested`, `ShowOnPage`). Gate 2 weighs keeping both in a
  host record of the opening, as a `Leaving` is kept, so the messages name only the
  opening and `ShowOnPage` reads the record.
- Keep `dom/layer-stack.ts` where native dialogs and authored shadow-root popovers need
  observation; keep `outside-keys.ts` (`relayedKeyboard`) while `partView` keeps its
  root.

### Milestone 2 — Retire orphaned document-pass stages and boot glue

- **2a. Item 12 (Stage scheduler & orphaned glue).** Steps 1 to 3 are done: the
  document pass, the repaint frame, the chrome's setup after the draw and boot's startup
  sequence are gone. The end-of-script reads that stay (`dom/reach.ts`,
  `dom/root-headers.ts`, `margin-layout.ts`, `readings/passages.ts`,
  `anchor-placement.ts`, `host/delivery.ts`) serve calls made mid-script, which no
  draw's commit covers, as a refused gesture's error waits for every answer listener
  (`host/delivery.ts`). Keep region and rendering completion (`base/presentation.ts`;
  `host/presentation-claims.ts` consumed by `host/widget-seat.ts`;
  `host/pending-tasks.ts`) and root `ReadingPlace`. Whole-app presentation
  (`whenApplicationPresented`) waits for the whole publication, unrelated busy widgets
  and custom tasks included, so it never stands in where an ordinary interaction waits.
  Do not run a blanket `getService` sweep across runtime modules unrelated to these
  surfaces.
  1. **Each wait moves onto the committed element or reading it needs: done
     (#10227).** Each surface lands its own send once it has drawn the sent turn
     (`records/thread/card.ts`, `CardWork`; `records/thread/reply-landing.ts`). The
     count of changes since the version the user last saw waits only for the page's
     first showing (`host/since-seen.ts`, #10250).
  2. **The thread stage goes with every consumer on it: done (#10246, #10266,
     #10267).** Placement follows the state it places and places again from the draws
     that can move an anchor (`records/thread/anchor-placement.ts`, `placeAgain`). A
     package's reader paints in its own Mount (`threads.ts`, `PrimaryReader`;
     `records/thread/presentation.ts`, `paintReader`) and its region stands until its
     parts have drawn. ⌘Z lands from `UndoKeys` (`records/undo.ts`, `LandUndo`) and a
     resolution from the view that took its press (`records/thread/folding.ts`,
     `LandResolution`); a route waits on its own reading (`records/thread/destination.ts`,
     `seatDraws`). A contributed control's asked focus lands from the surface that draws
     it (`features/contribution-controls.ts`).
     - Left: the Page Map's disclosure press lands on the first related entry the map
       shows a frame after the press, else on the disclosure (`PressMapControl`,
       `nextRender`). Its contributor publishes what the press reveals or hides when it
       next draws, after the press, so an ask made at the press lands on a related
       entry a closing press is about to hide; the landing needs the map to read the
       press's result first.
  3. **Boot and readiness.** Keep an explicit owner for the wait before authored
     scripts run (`records/leaf-root.ts`, `runHeadScripts`), anchoring before upgrade,
     lazy rendering and region completion. Its entries land in this order; D's five PRs
     are done:
     - **Startup's waits: done (#10278).** The page's script runner owns the one wait
       before the page's scripts and the fact that they have run (`runHeadScripts`;
       `state/page-source.ts`, `pageScriptsRan`): it waits for whole-app presentation,
       which counts a seat only once the draw that shows its widget has committed, runs
       the scripts, and says they have run. Anchoring is a reading of that fact
       (`readings/anchor-resolution.ts`, `anchoringIsReady`); placement follows
       nothing until it opens, and places every anchor as it does
       (`records/thread/anchor-placement.ts`, `followed`). The coverage stamp
       (`records/projection/presentation.ts`) is written once the draw it waits for has
       committed, since the publication queues the root's flush ahead of the wait's
       answer. It deleted `upgradeWidgets` with its two waits, the hand-set
       `anchoringReady` with boot's writes, its rollback and its `placeAgain`,
       placement's own checks of anchoring, and the `afterDraw`s before the page's
       scripts and the stamp. The rest of the sequence is the page's startup (C2).
     - **Component requirements reach `mountDocument`: done (#10286).** Each component
       the document's root draws carries what it needs to the root's type
       (`RootRequirements`, `document-root.ts`), and `mountRoot` takes it from its
       caller's context (`readings/effect-root.ts`), so a page whose application leaves
       out a service any view, Command or widget under the root needs fails to
       type-check at `mountDocument`, as leaving out `chromeCommands`, `SettleThreads`
       from the panel view's Layer, that whole Layer, or Leaf's services from a widget's
       seat does. A widget may ask only what `WidgetRequirements` names
       (`effect-widget.ts`), and its seat names those its own Layer provides
       (`SeatedWidget`, `host/widget-seat.ts`). A Feature's implementation may leave to
       the tree only what the authored nodes it draws ask and shared state
       (`TreeProvided`), and the entry module picks each Feature's implementation for the
       page: the overlay's margin or none (`annotations/margin-chrome.ts`), and Leaf's
       icon or an export's hidden one. Only a package reader's parts take the
       document's context outside the tree (`mountChrome`). It deleted `mountRoot`'s
       cast, `mountDocument`'s hand-kept list, the casts and annotations that dropped
       requirements (`contents`, `drawRoot`, `drawNodes`, `drawSource`, `withKeys`,
       `BlockControls`, `clockWords`, `tooltip` and the panel's and packages' views),
       and the chrome's and the authored drawer's branches on the page's mode.
     - **E. Reveal and travel land on what the reveal drew: done (#10307).** A reveal's
       `ready` waits on what it opened and nothing else on the page
       (`dom/widget-elements.ts`, `reveal`): a widget-drawn `<details>`'s `toggle`, a
       widget's view Leaf showed until the holder draws it (`records/views.ts`,
       `Views.reveal`, waited on from the `reveals` stream its widget follows inside the
       tree, as a switch's restore is, `drawing`), then the regions of the widgets
       holding the target (`whenWidgetsPresented`). Travel lands as `ready` settles
       (`features/anchor-travel.ts`), so it lands while an unrelated widget or
       `pending-task` is still busy. It deleted `presentedAfterDraw`, the last ordinary
       interaction that waited on whole-app presentation, and travel's two `afterDraw`
       hops. A widget with no `id` is waited on only for its draw, since no reveal can
       name its seat's region.
     - **F. The panel's head-press hold: done (#10308, C1).** A head-line control that
       grows the thread view holds the view's height in its own command, as every hold
       of the view does: `holdThread` writes it at once, before the draw the press
       causes, and `syncRoom` stays the one writer of the view's height
       (`panel/box-motion-controller.ts`, header; `panel/panel-thread-controller.ts`,
       `showNews`, `resolving`). It deleted the `afterScript` hop, which for every
       click the browser dispatches ran before the views' handlers, `holdThread`'s
       `immediate` mode and, in C1, the press's own hold, which those commands' holds
       repeated.
     - **D. `dom/repaint.ts`: done.** Each painter that boot handed `mountRepaint`
       became a reading that its view or host service follows, which deleted
       `mountRepaint`, `repaint` and the painter lists, before C1, in five PRs, D3 in
       two:
       - **D1. Key chips measure where they're drawn: done (#10310).** Each layer of chips
         measures for itself from its one Mount (`readings/key-badges/command-hints.ts`,
         `PlaceChips`; `readings/key-badges/hints.ts`, `placeHints`, `HintMeasure`): it
         follows its routes or its map's state, and measures again, in the frame's
         pass, once each draw of the document's tree has committed
         (`Renderer.onFlush`), as a scroll settles, and as the window or the page's
         layout changes. A measurement's own draw is measured once and writes nothing,
         since the readings it writes compare by value. The application provides what
         the layers ask of the chrome it makes (`CommandHintsHost`, `goToLayer`,
         `pickerLayer`). It deleted the Go-to, Select-mode and command painters, the
         hint sessions' boot listeners (`mount`) and the repaints the chips asked for
         their own measuring.
       - **D2. Current location as a reading: done (#10312).** A host Layer stamps the
         question the user is in (`records/questions/view.ts`, `stampQuestionHere`):
         it follows the reading of that question (`questionNodeHere`) and stamps it in
         the frame's pass as the reading moves, as the walk hears the page change and as
         the window resizes.
         The margin's rows read their selection through `get`, and its trace follows
         where the user is, as drawn, from the margin's Layer
         (`annotations/annotation-overlay/margin-projection.ts`, `selections`,
         `follows`). The thread a press holds stays on the press record, and the
         press's end moves an invalidation its reading follows
         (`records/thread/focus.ts`, `currentLocationThreadId`). A lookup by id within
         a thread's view follows what the walk tells of the drawing there
         (`readings/passages.ts`, `elementByIdWith`), so a seat's view switch in a
         thread card moves the stamp. It deleted the location and margin-selection
         painters, the `selections` store with `paintSelectedMarginEntries`, the
         press's repaint, `RepaintMarks`, `answerAll`'s repaints, the question view's
         `markHere` and `currentLocationIn`, the margin's leave-cluster refresh and
         `createCommentTarget`.
       - **D3. The field's Go-to and mode words, and the search's marks, as readings:
         done (#10323).** The field reads Go-to's words as a reading
         (`panel/page-keys/go-to-sequence.ts`, `goToWords`), which the panel's seat gives
         way to (`transport/notifications.ts`, `Notifications.layer`), and the mode's
         words from the keyboard's reading (`modeSays`). The search's marks are a Layer
         that follows its matches as each slice adds to them, the match it stands on and
         its opening (`annotations/composing/select-mode.ts`, `searchMarks`), and the
         open search finds its matches again as the walk hears the page change
         (`searchLayer`). The command reference publishes the chosen command's place as
         state, which its walk reads (`referencePlace`). It deleted
         `paintSearchMatches`, the Go-to and mode words of `paintStatusContext` and its
         store, `setNoticeContext`, the hint session's repaints for the Go-to words and
         its `offered`, and the field's `modeStands`.
         - **Its second PR, the walk's position: done (#10332).** Every walk's reader
           reads what it counts through `get`, so where the walk stands is a reading
           (`records/walk-position.ts`, `walkPosition`), which commands read as it
           stands. One host Layer publishes it for the panel in the frame's pass
           (`walkPublication`, `shownWalk`): it follows the reading, reads it afresh in
           the frame's pass and publishes it there, so a gesture that moves where the
           user is in several steps, as a resolve's state and then the landing its draw
           issues, or a widget's walk stop let go before the next one stands, shows its
           end. The same owner retires a walk whose reading is null as it publishes, so a
           walk the user left stays retired and a null within a gesture retires nothing.
           The walk's cursor (`records/current-target.ts`, `walkCursorHolds`, which
           follows a scroll settling and a resize while the user is parked) and a
           widget's walk-stop place (`WalkStop`) are state the readings follow, and the
           command reference's pips follow its search as it narrows. It deleted
           `paintStatusContext` with `statusContextAtom` and `status-context.ts`
           (`modeSays` reads the keyboard's reading in `dom/keyboard/shown-keys.ts`),
           its slot in `liveRepaintPainters`, `walkPosition`'s retirement on reading,
           and the walks' repaints: `retireWalk`'s, `stepTo`'s, `WalkStop`'s, the parked
           cursor's, the command reference's two and the page search's five.
       - **D4. The comment key's hint and the box at rest as readings: done (#10351).**
         Where `c` goes is one reading of its destination through `get`
         (`annotations/composing/surface.ts`, `reach`), which the keys' chips and Go-to's
         `c` read, and what shows it is another (`shown`): the box `c` enters with the
         keys that make the press, and the target the box would rest beside. One host
         Layer publishes it (`showWhereCommentGoes`): it follows that reading, reads it
         afresh in the frame's pass and publishes it there, as the one writer of the
         box's hint (`records/comment-field.ts`, `publishInputHint`) and of the box at
         rest, which it places beside a target the user can see and watches while the
         reading names it (`dom/geometry.ts`, `whenChanges`). The floating box's
         placement is state the reading follows, and a thread's reply box is read with
         what is drawn in the thread (`records/thread/landing.ts`, `threadInput`). An
         export publishes nothing, since its keys leave `c` unbound. It deleted
         `dom/repaint.ts` with `mountRepaint`, `repaint`, both
         painter lists and the 27 `repaint()` calls, `commentHint`, the question view's
         pump (`items.mount()`), `repaintAsPageChanges` and the selection's repaint
         guard (`reflectSelection`).
     - **C1. The chrome's controllers join the root's Layer: done (#10364, #10369).**
       The application makes the chrome's controllers before the root draws, and its
       Layer holds what each hears in the root's scope (`application.ts`, `layer`): the
       document's and window's listeners, the keys it offers and its rows of the page's
       controls, which the root lets go of as its scope closes
       (`tests/runtime/application-scope.test.mjs`). A controller a Layer reaches is a
       service the application provides from the controller it made: the response
       surface's, Select mode's, the On Me walk's, Go-to's and the reactions'; the
       panel and Leaf's icon are Features the application makes from the panel's
       controller (`panel/panel-host.ts`, `panelFeatures`). A port a lower module
       names, such as `CommandHintsHost`, the application fills from the controllers
       themselves. A Layer built before the root mounts hears no flush
       (`effect/src/ui/internal/flushes.ts`). A Layer supplied inside the tree with
       `Component.provide` can observe subsequent flushes. Work tied to a particular
       element binds where it mounts, as for the panel's box (`floating-panel.ts`,
       `bind`; `PanelHost`) and the margin's layout (`margin-rail.ts`, `RailMount`). The keys Leaf hears in
       capture are the root's own, after the readers of the user's inputs
       (`document-root.ts`, `rootLayers`). The controllers' build-time cycles stay as
       closures in `application.ts`, whose header names each with the fact a redesign
       would turn into state both read. `walkPublication` and `showWhereCommentGoes`
       publish the reading as the round of the frame's pass that runs them finds it:
       resolving onto the next thread and a widget's walk stop let go before the next
       stands each show their end. It deleted `mountChrome`, the panel's substitute
       props, `drawPanel` with the host it published, the acts' publisher assigned from
       outside, boot's setup after the draw (its `.mount()` and `declare*` calls and
       the export's second `mountDocument`), the comment box's readiness flag
       (`anchoredCommentBoxStands`), the Layers' thunks, the picker's second paint
       (`paintPicker`), the panel's head-press hold and the listeners the controllers
       added that nothing released.
     - **C2. The startup sequence joins the root: done (#10379).** The document's root
       starts the page once it has drawn it and let go of what the body held as parsed:
       it builds the startup's Layer in its own scope (`document-root.ts`,
       `mountDocument`; `page-startup.ts`), which installs the arrival, upgrades the
       page, starts the state feed and presents. The page's first answer releases the
       first presentation: the application's phase has left `waiting`, with a reading
       adopted or an answer that brought none (offline, refused, faulted), and no
       application runs (`stateApplying`, which `StateApplication` sets before adoption
       publishes), and then whole-app presentation has the page drawn. A later answer, a
       reconnect's or a return's to a hidden page, is the feed's alone: it reads, applies
       and closes the reading's return, and nothing presents again. The startup waits on
       the root's draw, the regions seats and readers claim, and the feed's answers, none
       of which waits on it; the arrivals it waits on once presented include the work
       `afterPresentation` holds, which the stamp has released. Presentation is a fact
       (`readings/presentation.ts`, `presentedAtom`) comment notes read through `get`,
       and lf-toc measures through `afterPresentation`. The reactions are made with the
       commands they post by (`reactions.ts`, `commands`), the comment box offers them on
       a live page, and the blanket answers are rows a Layer holds
       (`records/questions/view.ts`, `bulkAnswers`). It deleted `startFeed`'s `present`
       with its seven calls, the clock's retry and the return presentations among them,
       boot's `startPage` and `presentPage`, `lf-presentation` with its two dispatches
       and its listeners, the reader snapshot's hand-run build, `buildReactBox` with the
       `reactionCommands` atom, and `buildBulkAnswers`.
     - **G. A consumer's answer a flush later: done (#10466).** A widget that answers a
       value it is given, such as its producer's output or the render check's copy of
       its state (`host/widget-seat.ts`, `replayWidgets`), with a Command whose answer
       places a `Busy` holds the page until it has drawn the value. Its seat stands
       behind from the step that changes its reading until its place reports, after the
       draw of the reading has committed, that it has nothing more to draw (`settle`).
       Effect UI starts Commands in the order they were issued, so the widget's answer
       has placed the `Busy` by that report. Cases:
       `data-subscriptions.test.mjs`, a consumer that answers a flush later;
       `effect-widget.test.mjs`, the replay among 60 widgets whose answers start a step
       later.
  - _Failure modes:_ Ordering races between revision arrival, lazy widget loading,
    anchor resolution, and `leaf page check --render` readiness (`pageReadiness`,
    `rendered`), or `shift_watch` regressions when a stage collapses.
- **2b. Remaining Item 13/14 glue:** Each change here deletes an owner or fixes a
  continuity defect; a conversion that deletes neither stays out.
  - **The comparison across a revision: done (#10394).** The comparison is a reading of
    the base the user asks for and of the page as the root has drawn it
    (`features/version.ts`, `comparisonLoad`; `state/page-source.ts`, `pageSourceDrawn`,
    which the root's flush writes, `records/leaf-root.ts`, `SourceDrawn`). A revision
    leaves it standing: the comparison reads the drawn revision again, and its marks and
    the gaps' stand-ins stand until the new reading replaces them, so a user on a
    stand-in the revision keeps stays on it, and a change's open card stays open on the
    same change as read again. The base has two writers, the user's ask and a load that
    fails. A revision's region presents once the root says it has drawn
    the revision's source. It deleted the revision's switching the comparison off and
    back on, the `Atom.fn` with its `comparing` writes, the admission guard that held
    every composition while a comparison stood, and the revision's `afterDraw`.
  - **2b-2. A margin entry across a document replacement: done (#10405).** The history
    record names a control the margin draws for a page element by its row's key and its
    entry's key and owner (`records/carry.ts`, `focusKey`; `margin-rail.ts`,
    `data-lf-margin-row`), so a reload, a revision that replaces the document and Back
    or Forward within the page bring the user back to it where the margin shows it. A
    control the reload no longer shows, a removed target's or an option a reload folds
    behind More, lands at the reading place, as any lost focus does. The return relies
    on running after presentation, by which the margin has drawn its rows; the margin
    claims no presentation region. It deleted the margin's own handoff of a user on a
    margin control across an install in place, since the chrome stands through the
    install and the rail puts back a user its draw dropped (`margin-rail.ts`,
    `Restore`). _Case:_ a user on Accept, Reject, More, an option, a marker or in a
    card, by keyboard and pointer in both engines, as the install rewords the targets,
    reorders the rows, adds a row above, or removes the row or the passage.
  - The margin's location keeper for an install in place (`margin-projection.ts`,
    `captureCurrentLocation`, `restoreCard`) holds only an open card now: it opens the
    card's thread in the floating panel, with the user in it, where the install hides
    the passage, as in a closed tab. Nothing else does: without it the card closes and
    the thread opens nowhere. It retires once the thread's destination gives the panel
    a card's thread whose passage an install hides (`records/thread/destination.ts`,
    `carry`). _Case:_
    `test_a_card_open_across_a_revision_opens_where_its_passage_stands[in-a-closed-tab-in-place]`.
  - **2b-3. Revision admission as one reading: done (#10414).** A candidate revision's
    hold is one reading: what the user is doing that it would replace
    (`annotations/composing/engagement.ts`, `midComposition`, which reads focus, the
    page's selection, drafts and a reply's field through `get`), unresolved delivery
    and, for a fresh document, the user typing (`dom/focus.ts`, `typing`). Admission
    reads that reading at the commit, and while it holds, the version controller's Layer
    follows it (`features/version.ts`, `heldBy`, `installAsHoldEnds`). So a held
    revision installs as the hold ends, not at the next tick, and one whose document
    failed to load tries again as the clock next ticks. A forced delivery reload waits
    on `typing` too (`transport/server-client.ts`). An IME composition needs no reading
    of its own, since Chromium and Firefox end it as focus leaves. It deleted the
    heartbeat's admission check, `whenNotTyping` with `typingEndReaders` and the
    composition variable, and `cancelReloadWait`.
  - **`dom/shadow.ts`'s loading, `dom/arrivals.ts`'s `watchArrivals` and
    `watchReadingContinuity` stay.** `watchArrivals` serves four authored-content owners
    (native content, media, root headers, reach) and the shadow stages
    (`watchArrivalsIn`), `watchReadingContinuity` the thread card, message parts, held
    news and the since-seen count, and the shadow loading answers the anchor reading's
    stages (`liveStages`); nothing shown replaces them. `dom/scrolling.ts`'s
    `watchLayout` keeps its `watchOwner` release so any scrolled box is tracked without
    a view owning it.
  - _Test first:_ Views in holders without an `id`; words drawn from data name the
    snapshot they show across a keyed revision.
- **2c. Native selector matching: done (#9755, #9774).** The authored tree matches each
  holder's declared `views.members` natively as it walks it (`readings/authored-tree.ts`,
  `view`).
- **2d. What Milestone 1's largest ports left beside their views: done (#10365, #10366,
  #10380).** The maintainer approved its cuts on 19 Dec. Each removed a supporting
  mechanism its new owner made unnecessary, with no visible change, and Gate 2 checks
  they went:
  - **The drawing thumbnail: done (#10366).** A drawing's picture is data: the ink's
    frozen geometry and the crop as the URL of its image
    (`annotations/composing/drawing-context.ts`, `drawingPicture`), made once for each
    drawing by the box's drawing reading, which revokes the URL as it lets the picture
    go (`anchored-comment-box.ts`, `drawingShelf`). The canvas each box draws paints it
    from a Mount (`records/comment-field.ts`, `PaintDrawing`), so a box drawn afresh
    shows the same crop. The root adopts no nodes.
  - **Editing sessions' fields: done (#10366).** A field holds its session's `RcMap`
    entry in its Mount's scope (`records/editor-sessions.ts`, `attach`;
    `records/comment-field.ts`, `AttachEditor`), and hands the session on as that scope
    closes. An upload holds the session while it runs, and engagement is a `FiberMap`
    entry keyed by the session.
  - **An owner's keep: done (#10380).** An owner keeps a session in its own scope
    (`records/editor-sessions.ts`, `keep`): the comment surface keeps the comment's for
    the root's life (`annotations/composing/surface.ts`, `layer`), and the floating
    panel the page draft's (`panel/panel-host.ts`, `panelFeatures`). _Case:_ undo
    and dictation in a draft survive the box moving; uploads keep their owner.
  - **The ink's follower and Capture area's pointer: done (#10365).** The ink's
    placement follows the page moving under it only through `inkAtom`, which reads
    `inkMoved`, as a Stream with its final empty clear
    (`annotations/composing/drawing-ink.ts`, `PlaceInk`). Capture area's view requires
    the pointer claim (`annotations/composing/capture-area.ts`, `pointed`), so a page
    whose application leaves it out fails to type-check at `mountDocument`.
  - **The margin's homes: done (#10365).** The rail's frames and carriers and every
    set of paint write what host code measures through one writer
    (`readings/target-paint-geometry.ts`, `standStyles`): `paintHomes` builds on it, and
    the margin's homes are one instance of it (`margin-carriers.ts`, `StandHome`).
    Their geometry calculations stay distinct.
  - **The floating panel's reader: done (#10380).** The panel's view draws its card of
    each thread itself, and On Me's messages watch their own parts
    (`records/thread/message-part.ts`, `MeasureParts`), so the panel registers a reader
    that only finds those cards (`records/thread/primary-reader.ts`, `cardReader`), the
    lookup a package's reader builds its parts on. Its registration carries how it opens
    threads and hands the conversation on as a package's reader takes its place
    (`records/thread/presentation.ts`, `registerChromeThreadPresentation`).
  - **The command reference's step: done (#10380).** ↑ and ↓ issue a Command that has
    the panel say the chosen command's place (`panel/page-keys/command-reference.ts`,
    `SayPlace`), so ↓ at the end says it again. The search publishes that place as its
    draws commit (`WireSearch`, `referencePlace`), which the walk follows as the search
    narrows or a step moves the choice, and a step begins its walk once the search has
    published the command it chose. _Case:_ `?`, ↓, narrowing the search, and ↓ pressed
    again at the end, which says the place again.
- **2e. What the kept list could still give up.** The maintainer approved its cuts on
  20 Dec. Each removes a mechanism its owner or Effect already makes unnecessary, with
  no visible change, and Gate 2 checks they went:
  - **Faults' shortcut: done (#10415).** Leaf's own code reports a fault by logging it
    (`base/effect-runtime.ts`), so the document's logger is the only writer of the
    `Faults` queue: a package reader's failed paint from its Mount (`threads.ts`,
    `PrimaryReader`) and the comparison's defect with the document's Layer
    (`features/version.ts`, `comparisonLoad`). A presentation ticket ends by its
    resolve, a newer ticket or its renderer's disconnect, and never fails
    (`base/presentation.ts`). The queue and the logger's delayed check stay one per
    document, since Notifications takes its runners before ServerClient exists.
  - **Arrival watchers' unused modes: done (#10415).** A watch has one form, `arrive` and
    `leave` (`dom/arrivals.ts`, `watchArrivals`), and the thread card follows its held
    news with the parts' watch (`records/thread/message-part.ts`, `watchHeldParts`).
    The watches stay: they hear what an author's script or a widget adds without a
    draw, as Effect UI's `VirtualList` does with a `MutationObserver`.
  - **Two script-end invalidations: done (#10415).** Registering or withdrawing a row moves
    the page controls' reading at once, and touch controls register theirs in one
    `Atom.batch` (`base/page-controls.ts`, `panel/page-keys/touch-controls.ts`); every
    row's field reads through `get` or is a constant, so neither presentation nor the
    rail tells the rows anything. The margin's keys read where the user is, the folds,
    the open options and the rail's entries, and the walk reads its rows as its key is
    pressed, so nothing invalidates them as rows move or near the window
    (`annotations/annotation-overlay/margin-roving.ts`).
  - **The panel's props pointer: done (#10427).** The panel's view, Leaf's icon and the
    panel's flush are made from the controller's own props atom (`panel/panel-host.ts`,
    `panelFeatures`), and the panel is a Feature the root draws in its slot
    (`FloatingPanel`, `document-root.ts`), which the entry module provides with the
    application's Layer, as it does the margin's chrome (`leaf.ts`). Like the margin's
    chrome, its Layer brings Effect UI's sync Scheduler, so what the user types in the
    field reaches its draft in the task they type in. The panel keeps the page draft's
    editing session for the root's life (`keep(PAGE_DRAFT)`).
  - **Two controller cycles that only forward a reading: done (#10427).** The aim and the
    comment surface read whether Draw mode, Capture area and Select mode's map stand
    from their owners (`annotations/composing/drawing.ts`, `drawModeStands`;
    `capture-area.ts`, `captureStands`; `select-mode.ts`, `choosingTarget`). Every
    action that moves focus must still clear a covering panel first. A subscriber
    first hears a change when the outer batch ends. A surviving view can issue
    `HtmlCommand.focus` in its update to land after that update's render commits.
  - _Not cut in 2e:_ reach's end-of-script reads (`dom/reach.ts`). A native scroll
    can happen without a draw, so the scroll listener still matters. The read in
    `dom/root-headers.ts` coalesces a batch's arrivals. A page script's header
    still needs the watch even if each view gains its own Mount.

_Gate 2: closed 21 Dec._ Rebuilding a whole area removes thousands of lines where
porting each piece removed hundreds. Two trials rebuilt an area each on `6d061e5bff`:
the floating panel removed 1,930 browser code lines and the comment box 1,278
(excluding comments and blanks), against 134 for replacing the panel's main
controller alone. They removed what the individual ports kept: the options a factory
was handed because each module was built by whoever needed it (the panel's
factories took 137, the comment box's 101), the second copies of state those
hand-offs forced, and events relayed view by view. Page search and the views' sync
Scheduler move with 3a and 3b. The individual cuts landed:

- **Measure a scroll box: done (#10459).** Reach keeps one record for each box that
  scrolls, and one function reads and writes what the boxes wear, as the script that
  asked for it ends (`dom/reach.ts`, header). A hold or its end, Leaf's scroll or the
  browser's, a widget's layout signal, a change in what a box holds, its size and the
  styles around it all ask for it. The box's `data-lf-scroll` mark holds it. A box that
  scrolls without being a region carries the mark alone; only a region's name or a bound
  mounts `ReadingRegion` (`readings/reading-regions.ts`, `asReadingRegion`). It deleted
  reach's other tables of boxes, four of its five end-of-script requests, its reading a
  frame later, the hold the Mount took beside the mark's (`reachSurface`), reach's count
  of the regions on a body, and the layers that held a region part for the board, a
  diagram's drawing and the trace timeline's scroller.
- **Present a widget update: done (#10466).** The page's presentation keeps only
  unfinished work (`base/presentation.ts`): an owner holds each piece from the step
  that makes it until the draw that finishes it has committed, so a replacement's work
  and its predecessor's are two pieces and an old completion can't end the new one. A
  seat's one reading of whether it stands drawn at what it reads (`host/widget-seat.ts`,
  `makeSeatLayer`, `stands`) holds its region and is what the data version waits on
  (`host/data.ts`, `joinDataDelivery`). The seat falls behind in the step that changes
  its reading, a reading that comes back to what it drew owes nothing, and it stands
  level once its place has reported after the draw committed (G above). A held reading
  follows the page's first answer as state (`readings/presentation.ts`,
  `stateAppliedAtom`; `effect-widget.ts`, `HoldReading`). It deleted the coordinator's
  publications, seal, region records, tickets and departure microtask, `onBegin` and
  `sealed`, the producer's hold as it publishes, the replay's `afterDraw` hop, the
  first answer's `applied` event, and the data version's own record of what each seat
  drew.
- **Install a held revision: done (#10461).** A revision's admission and its install
  share one plan (`records/leaf-root.ts`, `planRevision`). Admission makes the plan
  against the page as it stands, the hold asks it whether what the user works in stands
  through the draw as they have it (`intact`), and the install draws it. So a revision
  waits while its draw would replace the field the user types in, wherever the field
  stands: in the page's own tree, in a declared shadow root, or in a block Leaf draws
  whole from its markup. A prepared revision is its admission, which answers the install
  or, while the revision waits, null (`features/version.ts`, `prepareActivation`). The
  end of a hold reads `/api/state` afresh: adopting an answer sets the page's clock by
  it, so admitting the answer in hand again would move the clock back by the length of
  the hold. It deleted admission's own walk and matching for each node (`retains`,
  `findPath`, the `kept` family) and the walk of the revision's document at every
  admission.

### Milestone 3 — Rebuild each remaining chrome area whole

The maintainer chose on 21 Dec to rebuild every remaining area, one landing after
another, with no decision between them; the escalation triggers and zoomed-out reviews
below still stop dispatch. Each landing rebuilds its area around Effect UI state and
commands, moves every caller with it and deletes the owners it replaces, and replaces
its entry here with what now holds. Give no credit for code removed by leaving
behavior out.

Every landing keeps these rules:

- **One writer for each piece of state.** A module owns the state it writes. Others
  read it as an atom or a read-only reading, and change it only by calling the owner's
  act. A mounted, optional or replaceable capability, such as a thread destination or
  the overlay, may still be passed or registered with a lifetime; permission to write
  another owner's state may not.
- **A view is keyed by the lifetime of the record it edits or shows.** An update to
  the same record keeps the reader's place and unsent words. A key never holds a value
  an arriving event changes for the same record, such as a list's grouping.
- **After a write, read by what needs the result.** `Atom.batch` rebuilds stale nodes
  only once the outermost batch commits, so a two-hop derived reading read right after
  a nested batch returns can still hold the old value (Effect 4.2.1,
  `AtomRegistry.ts` 1072–1084 and 1442–1481). An act that needs its own transition's
  result uses that value directly. A view or DOM effect that needs several owners'
  settled state tracks the committed reading.

The landings, in order:

- **3a. Floating panel** (`panel/`), from the trial `bf2d4ae1e9`. Each panel module
  exports the facts and acts it owns, in place of the controller every factory was
  handed. Before landing, cut the `Emit → Heard → HearPanel` forwarding layer, and
  settle the representation of a search request that 3b also uses. Calls the
  maintainer may reverse: `?` lists the panel's commands in a new order and Fold
  moves in menu search; the list box keeps growing and shrinking with its content (a
  fixed viewport would remove 58 lines); comments and list search keep sharing one
  field (a field of its own would remove a net 28–48). Its checks include page search
  over a half-written reply, caret and undo after Escape in the panel, and a widget in
  a thread message (`test_package_answer_summary_waits_for_widget_completion`).
- **3b. Comment box** (`annotations/composing/`), from the trial `735870df62` rebased
  onto 3a. Each piece of the box's state is private to the module that writes it,
  readers get a read-only `StateReading`, and the box's second copy of the draft
  store's record goes.
- **3c. Thread opening, end to end** (`records/thread/`). The thread destination owns
  which thread was asked for and which reader shows it. The margin supplies which
  cards stand and where, presentation supplies the registered readers, and anchor
  travel keeps revealing, clearing a covering panel, focus and history as ordered
  effects that a later navigation supersedes. It removes the wiring that runs both
  ways between them in `application.ts` (`threadFocusTarget`, `scrollToThread`,
  `revealThread`, `arrive`, `primaryPresentation`, `primaryChanged`, `openInPanel`,
  `clearFor`, `arriveEditor`). Proof: open a margin card, move the thread into the
  panel, select words in a reply and choose Show on page, then Undo, Back, a resize
  that changes which reader is available, and a second navigation started during the
  first. It precedes 3d so that the margin's rebuild reads the destination 3c leaves
  rather than its present interface, a call the maintainer may reverse.
- **3d. Margin overlay** (`annotation-overlay/`, with the margin card and projection),
  reading 3c's destination. `syncOpener`, `refreshHighlight` and `followCard` each
  make a decision the user needs (carrying the opener across a replaced node; choosing
  among hover, focus and the current trace; whether a reader stays, advances, yields
  or closes), so they move rather than go.
- **3e. Versions and travel** (`features/version.ts`'s controller,
  `features/anchor-travel.ts`) and the hand-offs 3c and 3d leave in `application.ts`.

Not rebuilt: `readings/`, CodeMirror's editor internals, floating placement, the
selection gesture and search slicing, whose forms a rebuild wouldn't change.

## Out of scope

- **Item 15 widget Mount rewrites (`packages/`).** Bundled widgets already run as
  `defineWidget` Effect UI components; leave working widget `Mount`s, refs, and local
  state alone unless a concrete user bug requires changing them. One such bug stands:
  `lf-suggestion` builds its word emphasis (`lf-sug-ins`, `lf-sug-del`) as
  `StaticRange`s over its slots' text when its children or outcome change
  (`syncEmphasis`), so a nested widget that redraws its own markup afterwards, as
  `lf-options` does, leaves the ranges on detached text; main shows the insertion tint
  on those option labels only until something repaints them.
- **Item 18 (`Query.StreamService` / `Command.Service` transport rewrite).** The
  Effect UI guide uses `Query.StreamService` + `Command.Service`. In Effect 4.2.1
  an Atom built with `Atom.runtime` can follow a stream query via `changes(args)`.
  It can skip intermediate values in a chunk and does not guarantee a same-task
  update. A latest snapshot alone cannot account for each gesture's receipt.
  `StateFeed` (`host/state-feed.ts`) and `Delivery` (`host/delivery.ts`) already run
  as `Layer.effect` services over the canonical ledger (`records/pending/state.ts`).
  The prototype (`agent-a7d882d5fd25a19c4`) does not cover dependent-refusal recovery
  (`semantic-application.ts:1409–1439`). Reopen only for a concrete transport defect or
  an owner it demonstrably deletes.
- **Rewriting recent working ports (`lf-draft.ts`, `comment-marks.ts`, bounded
  `keepAlive` families):** `lf-draft.ts`'s four Mounts sit on distinct nodes and
  lifetimes (`#9656` was an undo fix); `Atom.family` + `Atom.keepAlive` keys are bounded
  per document (use `Atom.setIdleTTL` only if key churn reproduces); `CommentMarkSurface`
  is already a `Layer.effect`, and `browser/AGENTS.md` plus the ratchet stop new copies.
- **Back and Forward Router migration** while blocked on `Effect-TS/effect#11909` (#9665).
- **Item 17 frame-pass and test-harness rewrite.**

## Execution rules and escalation triggers

- **One overview session and one fresh builder per operation.** When two
  subsystems each need a bridge only because the other still uses it, the
  overview session can try moving the operation and all its callers together
  in an isolated prototype before dispatch. Give one builder the whole approved
  change and retire the builder on merge.
- **Update the plan inside landing PRs (no standalone `Plan:` PRs).** A PR
  that lands an item or milestone updates its entry here in the same PR (outcome,
  contract home, and PR number) so this file stays current on `main` without standalone
  `Plan:`-only PRs; update outside landing PRs only on maintainer decisions or gates.
  Judge each PR by the owner, writer, or round trip it deletes (use large net line
  growth only to screen for an old owner kept beside a new one).
- **Design discipline, review severity, and rechecks.** No item builds an intermediate
  form that a later item must take apart. A request to a child is state the child reads
  (or an act of its own controls, keys, Subscriptions, or parts), never a counter prop
  (`05_state/10_who-owns-the-state.ts`). Review findings cite file and line and hold
  merge only for what a user meets in ordinary use (a rarer fault gets a line; a cut no
  user notices goes in before landing). A recheck asks only whether each fix addresses
  its finding and broke nothing.
- **Fast PR CI, focused local verification, and `leaf-dev bench`.** Leave
  `.github/workflows/ci.yaml` unchanged. Builders run the focused browser tests for the
  subsystems they touched locally (`tests/AGENTS.md`, "Selecting checks"), answer for
  growth with `leaf-dev bench` base beside head on the generated pages and inputs the
  change can reach (fixing any new over-limit reading or raised order before landing,
  per root `AGENTS.md`, "Responsiveness"), rely on Tend for routine PR review, and reserve
  cross-harness Codex review for contract moves and the zoomed-out review below.
- **Stop and escalate to the maintainer immediately when any trigger fires:**
  1. **Before the second dependent port:** Do not dispatch parallel builders on a shared
     interaction until the first interaction works end-to-end on the candidate head, its
     old owner is deleted, and existing consumers pass.
  2. **A settled contract becomes unsettled:** Any port that would reopen a recorded
     maintainer pick or merged contract (such as `#9669`'s forced thread return).
  3. **Framework friction or scanner edits:** Any missing Effect capability, proposed
     patch in `build/vendor.mjs`, new `Works around Effect:` entry, or edit to
     `dev/leaf_dev/commands/effect_census.*` in a builder PR. Require a minimal
     reproduction and the user-visible cost of keeping the existing owner.
  4. **Double ownership or weakened checks:** Any port that leaves two owners for one
     transition, weakens a behavioral test, or needs more than one corrective attempt on
     the same failing invariant.
  5. **Scope boundary:** Before dispatch, name the owner being deleted, every
     affected subsystem, surviving consumers and permitted shared-contract changes.
     Stop for overlap with another active builder or if landing needs a change
     outside that scope.
- **Zoomed-out review every $1,500 of spend.** The transition has no spending limit.
  Instead, each time the overview, builder and review sessions have together spent
  about $1,500 more since the last zoomed-out review (measured incrementally from a
  recorded starting baseline via `accounts sessions` — noting it folds subagents into
  parents, omits Tend CI, and prices unknown models at $0), and at each gate, the
  overview session stops dispatching new builders and has a fresh reviewer in another
  harness judge the whole effort. Give the reviewer the Goal, base and head first.
  Have them choose a completed port and follow an interaction as `browser/AGENTS.md`,
  "Renderers", describes. Trace its service dependencies too. Check a second action
  across the same boundary before showing them the plan. Then compare with the
  plan, the owners each merged PR added and deleted, the open PRs and the change
  in ratchet counts. Leave the overview session's verdicts out of the brief.
  The reviewer answers:
  1. Is Leaf closer to plain Effect UI, with fewer patches, and the remaining patches
     kept in their own modules?
  2. Is any work building a Leaf mechanism where Effect UI already has a form?
  3. Has a topic, constraint or file come up again, a sign that a hard cutover is being
     put off?
  4. Building toward the Goal from scratch, which constraints this work keeps would you
     drop, and what would dropping each cost?
  5. Is the remaining plan still the shortest way to the Goal?

  The answers go on the overview session's page. When they find the work on track,
  dispatch resumes. When any answer finds drift, dispatch stays paused, and the finding
  goes to the maintainer as a decision before new work starts. Open PRs continue unless
  the review names them.

  For each correction the maintainer accepts at this review, put a case that
  exposes the problem in the owning plan entry. Check it on the candidate head
  before closing the finding. If the behavior stays, explain what requires it
  and why a narrower solution failed.

## Completed items

- **1 (Composition root):** one root on `<body>` (#9300, #9318).
- **2 (Keyboard cutover):** reported `KeyScopeRows` fold, native modals, enrolled-root
  layer Mounts, keys heard on the document as Effect UI hears them (#9218, #9379,
  #9589, #9590, #9595, #9596, #9627, #9661).
- **3 (Previews):** Page Map, media viewer, kit `PreviewCard` and `Tooltip` (#9258, #9307),
  the walks' step commands (#10232).
- **4 (Page readings):** `PageWalk`, `withSource`, `Reactivity` keys (#9342, #9424).
- **5 (Thread outlets):** `records/thread/outlets.ts` (#9420).
- **6 (Comment box):** fresh anchored comment box (#9567), refused reply returning words ahead
  of subsequent typing (#9628), keyed draft atom (#9702), editing sessions (#9709),
  one `CommentField` for every box.
- **7 (Focus & input counting):** `UserInputs` Layer, root node-focus preservation (#9427).
- **8 (Thread cards & forced-return contract):** one `ThreadCard`, held-news reducer,
  forced-return test and contract (#9470, #9535, #9669, #9675), thread opening as
  state (#9752), one reading of where the open thread is drawn (#9782), the margin's
  card under the document root with no counter prop on `ThreadCard` (#9803), a seated
  thread's continuity out of the document pass (#9856).
- **9 (Margin rail and contribution controls):** `annotationInventory` (#9605),
  `CommentMarks` (#9657), marks opening their threads (#9788), notes, picture proxies
  and message links drawn by views (#9671), the margin rail drawn by views (#9923),
  contributed controls drawn by views on every surface (#9962), with every attribute
  they wear (#10217).
- **10 (Floating panel):** document root tab title (#9666); the panel's view draws the
  reading's thread, with one settlement (#9797); On Me's parts, the panel's presses and
  landings in its view, and the document's root drawing the panel; the panel's arrival
  asks the document pass for nothing (#9916); Threads' notice lands from its view
  (#10255).
- **11 (Chrome):** Design mode (#9604), key badges (#9606), block controls (#9614),
  margin bars (#9986), page modes (#10033), every margin entry's face (#10076), the focus proof with the dialog opening
  (#10046), the writing beacon, the floating box's grip and its wait for room (#10063),
  drawing and Capture area (#10077), reactions' margin form (#10094), the rest of the
  closers (#10113, #10121, #10132), the key chips (#10144), the chrome slot (#10152), the
  margin card's Close (#10237), Design mode's aim label (#10244), Commands' hosts through
  a Layer (#10262).
- **13 (Views, revision planning, & reload checkpoint):** `Views` service, caller-tree
  revision planning, and single reload checkpoint (#9599, #9660, #9668).
- **15 A–H (Widget architecture):** `Seat`, `drawRoot`, `Component.lazy`, `WidgetOutput`,
  `StandIn`, keyed `lf-text-document`, `lf-board` card, `shadowStage` (#9237–#9634).
- **16 (Per-key bound data):** `host/data.ts` (#9190).
- **19 (Focus rings):** browser `:focus-visible` and `:has()` (#9476).
- **20 A–C (Startup app state):** `UserInputs`, sample traffic/head, `KeyValueStore`
  storage (#9512, #9531, #9560, #9600).

## Open maintainer decisions and upstream defects

- **Deferred:** whether the published site emits pre-JS static HTML for `docs/` and
  `leaf.page` (`dev/leaf_dev/commands/site/_build.py`).
- **Tracked upstream Effect issues:** `Effect-TS/effect#11584`, `#11759`, `#11760`,
  `#11909`, and `#11931` (merged, not yet released), which restores scroll between
  same-URL history entries. Standalone-reproduced `Works around Effect:` entries go
  upstream in maintainer-approved batches (`browser/AGENTS.md`, "Renderers").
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
