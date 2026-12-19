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
- The document-pass stage scheduler (`base/presentation.ts`, line 222 onward) retires
  once its remaining stages leave. Region completion and supersession
  (`base/presentation.ts:1–203`, `host/presentation-claims.ts`, used by
  `host/state-application.ts`, `host/widget-seat.ts`, and `host/pending-tasks.ts`) stay
  unless an Effect primitive replaces every guarantee they provide.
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
   hundreds of lines while keeping every chrome root alive:
   - **Comment box (`1a`):** done (#9702, #9709, and the `CommentField` cutover; see
     1a below).
   - **Thread opening, availability, and focus restoration:** done (#9752). The
     opening is state in `records/thread/destination.ts` (the header is the contract);
     seats (`seatedThreadsAtom`), the margin (`stands`) and the primary (`takes`) report
     where a thread can be drawn. It deleted `returnToPage` with its `lastResort` list,
     `held` flag and `returning`/`returnAgain` loop, the thread pass's call to it, and
     the margin's `yieldPreview` and room flip.
   - **One reading of where the open thread is drawn:** the maintainer's pick (15 Dec):
     "One serial step: card and panel both draw from one reading. Where each open
     thread is drawn becomes one derived atom, from the opening and the page's reports.
     In one PR the card and the panel both draw their thread from it, closing and
     resolving change it, and the mover goes, along with the card's and panel's own
     copies of the thread. Then the rest of 1b and 1c run side by side, and 1b takes a
     seated thread's continuity out of the document pass." Done (#9782): the opening (owned,
     written by a route as it commits to a reader and by the views' own acts:
     `release`, `advance`) and `drawnAtom` (derived: primary, seat or card, and whether
     Leaf `placed` it), in `records/thread/destination.ts`, whose header is the
     contract. The card draws the reading's thread at its own place (row, index), the
     panel's view draws it too (1c), and the primary's view of a thread the reading
     moves to the page stands until the user has landed there (`handedOn`). One host service (`carry`, `Atom.toStream` +
     `Stream.switchMap`) lands a user whom a move Leaf makes into or out of the primary
     carries across. It deleted `placement`, `move` and the `latest`/`moving` chain,
     `cardIntent` as the owner of the card's thread, routes writing the panel's trail,
     the margin's `holds`, `dismissPrimary` with the primary's `request.page` and
     `request.last` and its declines, and the panel's missing-thread closer.
3. **Editing session lifetime independent of any single field.** Caret, undo history,
   an upload and dictation live in the draft's session (`records/editor-sessions.ts`);
   save-refusal and `pagehide` resend stay on the document (`records/drafts.ts`).
4. **In-flight PR disposition (reconcile deleted `notes/effect-ui-census.tsv` on every
   open branch against `main`):**
   - `#9659` (`item6-box`) and `#9692` (`item6-reply`): superseded by 1a's cutover.

## Milestones, failure modes, and gates

Item numbers match existing comments in `browser/runtime/` so references stay valid.
Do not add milestones, items, or census classes without maintainer approval.

### Milestone 1 — Retire the four mutable `mountChrome` roots (serial proof, then surface PRs)

Build in dependency order so no PR introduces temporary adapters or dual owners. The
zoomed-out review of 16 Dec set the order from 1b's rail on, which the maintainer let
stand: the rail (1b, F2); then contributions in messages and the Page Map as views
(1b, F3); the panel's arrival without the document pass, with Threads' search landing
from the view (#9916, done); then 1d.
Each document-pass stage goes in the PR that removes its last user.

- **1a. Item 6 (Comment box component): done.** Every comment box draws one
  `CommentField` (`records/comment-field.ts`, the contract's home), keyed
  by its draft: the options group's Another option (through widget-api's
  `CommentField`), a thread's reply (`ReplyBox`, `records/thread/reply-box.ts`) in a card,
  the panel and the primary reader's reply part, the panel's page box, the anchored comment box
  (`annotations/composing/anchored-comment-box.ts`) and a message's rewrite (`message-edit.ts`,
  its Save in the message's head). The field reads its draft through `draftAtom`
  (#9702) and presents the draft's editing session through one Mount (`AttachEditor`),
  which `EditorSessions` (#9709, `records/editor-sessions.ts`) carries caret, history,
  an upload and dictation across; edits go to the owner as `Edited`, which saves them
  with what it keeps beside the words; box errors are keyed by draft
  (`transport/errors.ts`); the editor registry (`registerDraftEditor`,
  `records/draft-editors.ts`) stays the one owner of Resume-writing destinations and
  revision continuity. It deleted `wireInput`, `input.ts`'s two `mountChrome` roots,
  `records/composition-input.ts` (`InputSync`), `mirrorDraft`, `createReplyView`,
  `CardWork`'s reply and `card.ts`'s `replaceChildren(reply.node)`, the panel's
  `replyOutlet`/`pageEditor` nodes and `activeEditor` adoption, `ThreadView`'s reply
  `Adopt`, `attachRewriteEditor` and its editor copies, `CompositionFrame`'s `nodes`
  path, and `OptionAddition` with its `AddField` Mount. Still open from 1a: outlet
  refusal is judged as the outlet's bar mounts (`StandBox`), after the home released
  the box, rather than in the seat's reading before.
- **1b. Item 9 (Margin rail and contribution controls) & Item 8's tail: done.** A commented
  block's note, a picture's "Respond to…" proxies and a message's links to missing
  sections are views already (#9671; the headers of `annotations/comment-notes.ts`,
  `annotations/visual-actions.ts` and `records/thread/message-links.ts`).
  `CommentMarkSurface` hears the page's click and opens a marked passage's thread on a
  plain press of its words through `ThreadActions` (`annotations/comment-marks.ts`),
  asking `composing/surface.ts` what the click means (`pageClick`, which answers Design
  mode's itself); `markAt` is gone (#9788). Move the margin rail and contribution
  controls into views reading `annotationInventory` (#9605) and reporting card placement availability
  (#9669; today the facade's `stands`, which the card view then reports itself,
  drawing the thread `drawnAtom` puts in the card, `records/thread/destination.ts`),
  retiring `margin-projection.ts` imperative DOM writes. The margin's thread card is
  drawn under `ChromeRoot` as the margin's chrome, a feature the overlay implements
  (`annotations/margin-chrome.ts`), placed by one Mount on the card that holds its
  placement session (`CardMount`, `margin-card.ts`); `stands` reads the live
  inventory and window, and a route waits for the card to stand beside a row the
  margin has yet to draw; a surface puts the user on its card itself, the seat through
  `surfaceFocusTarget` and the card as it draws a margin move's thread (#9803). With thread seats and `primary-reader`,
  scope `primary-reader.ts`'s `release` to its own card/parts (preventing the 210 px
  seat jump and held-news double-press on Shelf; it shows only its own places now, #9856).
  A seated thread's continuity, the user and the reply they write carried between a
  card and a seat, left the document pass (#9856): `carry`
  (`records/thread/destination.ts`) follows the open thread from the card into a seat
  as it follows moves into or out of the primary, and a seat taking or letting go of
  another thread, or of the open thread beside where it is drawn, sends on the user who
  stood on it or wrote its reply, the user first, by an ordinary route (`seatWork`); a
  reply whose thread leaves the log ends with
  it (`endGoneReplies`, `records/thread/replies.ts`). It deleted `holdReplies`,
  `holdThreadPlace`, `carryingThreadPlace` and the pass's wait for the margin's commit.
  The thread stage keeps placement and the primary reader's paint.
  The rail is drawn (F2): `MarginRail` binds one `MarginRow` per inventory entry
  (`annotations/annotation-overlay/margin-rail.ts`, the contract's home) and places each
  in its home, the root lane, a pane's lane, a header's cut frames or a carrier, which
  it draws from the homes the margin's layout publishes after each pass
  (`marginHomesAtom`, `margin-carriers.ts`'s `LaneHome`); measurements, offsets and
  native scrolling stay in the layout, which writes where each frame and carrier stands
  on the box the rail draws for it (`standHome`), and a pass is laid out
  (`lf-margin-layout`) once the rail has drawn any homes it published. A row draws every control it holds, a
  contributed one included (`contributedControl`), and one Mount per row registers it with
  layout and roving. Which options stand open is a reading (`openOptions`); the card
  follows its thread from a host service in the chrome's layer (`followCard`); a gesture
  whose own draw puts its target up posts a landing that only its row reads and runs
  after its commit, and a row puts a user its draw dropped back on what stands in its
  place. Contributed controls follow one contract (`features/contribution-controls.ts`,
  header): each surface registers the control it draws; a focus asked for an entry lands
  on the control a surface stands for it; a user on an entry's control follows the
  entry as its target moves, between the page and a thread or within the page. It
  deleted `renderNow`'s
  drawing, `presentCluster`, `paintMarker`, `presentReading`, `materializeReadingItem`,
  `readingMarginEntries`, `hosts`, `drawnFrom`, `walkPlace`, `margin-cluster-view.ts`,
  the `lfEntry`, `lfChoice`, `lfTakeFocus` and `lfFirstSpilledOption` expandos and the
  rail's `lfTarget`, the property `onclick` handlers, `overlay.paint` in the annotations
  stage, `renderAnnotations`, `refreshAfterFold` and `Fold.changed`, `marginDrawn`, both
  rail `holdFocus` sites, `presentContributionReading`, the entry identity and overflow
  attributes, the rail's adoption of shared native controls and the contributions'
  commit promise (`watchContributions`' returned draw).
  Contributed controls are views on every surface (F3, #9962): the Page Map's rows
  (since #9258), the rail's, and the group a widget in a thread message draws right
  after itself, from its seat (`features/inline-contributions.ts`, `InlineContributions`,
  which `host/widget-seat.ts`'s `Seat` draws beside the widget), naming the widget and
  drawing the controls of the contributions whose source it is and whose target stands
  in a thread. Each surface's view draws every attribute of its controls (Gate 1's
  leftovers, below), and one Mount on each control runs the life the contribution owner
  keeps for every surface (`standContributionControl`). Where the user goes as a
  contribution's controls change is one decision (`features/contribution-controls.ts`,
  header, `owedPlace`): a pending focus request outranks following the entry to its
  control where its target moved, which outranks the surface's own restore. The
  annotations stage, the rail's hold while the page prints and widget measurement read
  one print reading (`lib/paper.ts`). It deleted the retained-node directory
  (`contributionControls`, `materializeContributionControls`,
  `createContributionControl`, `clearContributionControls`), the inline seat's
  imperative `present` and its call in the annotations stage, the inline seat's
  `lfTarget` expando, the contribution notification pump (`watchContributions`,
  `presentingContributions`), the rail's and the Page Map's own tracking of a control,
  and the stage's own print listener.
  - _Failure modes:_ Regressing margin card `max-height` fitting (`margin-card.ts`
    `transcriptOf` / `floating.ts`), scroll-following, or same-frame resize placement
    (`test_card_placement.py:42` disables `shift_watch` by default).
  - _Test first:_ `More`'s `aria-controls` names a labelled group; a contribution
    control works inside a message.
- **1c. Item 10 (Floating panel, status, and sample commands):**
  **Feasibility proof first:** `floating-panel.ts:682–716` intercepts clicks before
  Effect's capture handler to measure pre-click geometry for `box-motion-controller.ts:582–638`.
  Effect installs capture on its container (`effect/src/ui/html/internal/dom.ts:821`), so
  moving the panel under `<body>` flips capture order. Prove capture order and
  `claimReleaseClick` (`field-controller.ts:857–874`, `dom/press.ts` — a click
  continuing a run must press no control drawn since the run began) against
  `test_render_floating_panel.py` (`test_a_fold_pressed_in_a_thread_s_view_stays_under_the_press`
  at `:2473`, `test_closing_a_fold_keeps_its_press_and_the_head_in_place` at `:2552`,
  `test_a_double_click_on_the_way_back_goes_back_once` at `:5287`, and
  `test_the_field_s_ring_stands_over_what_covers_its_words` at `:7060`) before porting
  the rest of
  `floating-panel.ts`, `page-status.ts`, menu rows (`base/page-controls.ts`), and
  `host/sample-child.ts` commands. Retires the panel's `mountChrome` root and
  `tests/write_watch.js`'s `panelBodyKeyFlip`.
  - **Done: the panel's view draws the reading's thread, with one settlement (#9797).**
    The panel's store holds what its own acts leave; the thread whose view stands over
    its lists is composed from the reading as the store is read (`panel/panel-state.ts`,
    `composed`, the contract's home): the thread `drawnAtom` puts in the primary while
    the panel is the primary, or the one that arrived in the view that the reading has
    moved to the page until the page takes the move on (`handedOn` changes since the
    arrival). A thread arriving through a route or the panel's own send is a fresh
    opening and takes the lists standing under it (`arrive`), so its going closes them
    as a `Close` does; the panel's
    acts that take the view away let go of it through `leave`
    (`records/thread/destination.ts`), which closes one the reading puts in the primary
    and hands on one it has moved to the page, so Back during a move no longer closes
    the thread, and record the reading they let go of (`left`), so an act in a batch
    reads its result before the reading catches up. One operation settles a thread as a
    press of its settlement means (`records/thread/card.ts`, `settle`): a card's press
    and the head line's run it through `ResolutionPress`, which reads the panel's card and
    landing from `PanelThread` (`settling`), and the field end's Reopen calls it with
    the same reading. It deleted `followReading`, the trail's stored thread level, the
    panel's own settlement and its `PressedSettlement` event, and `arriveAt`.
  - **Done: On Me draws its asked messages in the panel's tree (PR B).** Each asked or
    carried message draws once as a part of its thread (`records/thread/message-part.ts`,
    `MessagePart`, the contract's home) in the On-list view, every part acting by one set
    of commands (`partCommands`), and the On Me list measures each thread's news once
    across every part it draws (`MeasureParts`, the parts place, with the one movement
    test `partsMove`, the watch on held parts and the handling of arrivals in them the
    primary reader shares), showing what a thread holds as it takes up a thread or a
    new message of one. A primary reader measures only the
    threads its outlets offer or it draws, and a thread it stops measuring leaves the
    parts place. It deleted `ChromeOutlets`, `chromeParts`,
    On Me's empty outlets and their reports, `seatOnItems`/`presentQueue`,
    `HoldCardSeat`'s outlet observer, the `.lf-fp-asked:empty` waits and the views'
    `drawsThreads`; a package's reader keeps its own root for parts it places
    (`partView`).
  - **Done: the panel hears its presses wherever its root stands.** The judge of a run
    of clicks decides at the press's `mousedown` and refuses its click through
    `claimReleaseClick`, which `dom/press.ts` enforces on the document; the view-height
    holds read where a click, a key's included, stood from a document capture listener
    and judge it once the draw has committed, from the stage's bubbling click
    (`box-motion-controller.ts`, `pressAt`, `judgePress`). Neither depends on the
    order of the root's listeners. It deleted `Opening.pressed`, the `beforeClick`
    hand-off and the panel's click listener with its `stopImmediatePropagation`.
  - **Done: the panel's landings happen in the view (C1).** The focus landings the
    panel made a microtask after a draw (`whenCommitted`) moved from 2a's `afterDraw`
    callers into 1c: the view decides every landing in the draw that shows its target
    (`panel/floating-panel.ts`, the header's rule). Moving the root alone doesn't retire
    `panelBodyKeyFlip`: the document's root draws each place focus passes through in a
    task as the panel's root did; a landing in the draw passes through none.
  - **Done: the document's root draws the panel (C2).** `ChromeRoot` draws
    `FloatingPanel` (`panel/panel-host.ts`), which the controller binds to and draws
    from its props atom (`drawPanel`); the keep and the work after a draw of new props
    run around each flush of the root (`PanelFlush`), so `mountChrome` lost `keep`,
    `latest` and `keepAcross`. What waited on the panel's draw (`whenCommitted`) waits
    on the mount of what the draw puts up: the view's (`Opening.shown`) for a view's
    arrival, the page's box for Resume writing. Design mode reads its first aim from
    its legend's mount, and a rewrite ↑ opens is entered as the draw that shows it
    commits. A move to nowhere counts once the script that made it ends
    (`dom/focus.ts`, `blurred`, the maintainer's pick), so Chromium's blur of a node a
    draw removes tells no reader the user was nowhere when the draw lands them on
    another, and the write watch credits no flip: `panelBodyKeyFlip` is retired.
  - **Done: the panel asks the document pass for nothing, and Threads' search lands
    from the view (#9916).** A view's arrival completes once the view stands, unless a newer
    opening has replaced it (`panel/floating-panel.ts`, `arrival`), and a thread
    opening there shows what the panel's card holds back (`showOpened`); a list takes
    its room as the draw that shows it commits. A route asking the panel's reader for a
    thread, the panel's own opening of one, a list it opens and history's put-away wait
    on the one arrival they start, and the sample command on the arrival of what it
    shows. Threads' search opening where Threads stood lands in its field as the view
    draws it open (`panel/panel-view.ts`, `onPropsChange`); the page's search, asked
    for from outside the view, keeps its act (`PageSearchAsked`). It deleted the
    panel's `present` with its `present({ release: true })` calls and second
    `holdRoom`, the sample command's second wait and its own hand-off to a package's
    reader, the pass a sent reply asked for, `focusSearch` and `SearchOpened`, the
    reply landing no opening of the panel's own asked for, and `MeasureParts`' first
    `follow`, which `changes` already starts with.
- **1d. Item 11 & Item 2's rest (Popovers and remaining chrome):** seven PRs, A to G,
  in this order: A, B, the focus proof (F's first part), C beside the reduced D, E, the
  rest of F, then G, then Gate 1. None starts beside the rail, and none beside another
  outside that pairing, since A and C cross the rail's disclosure, outline and
  outside-dismiss. Each verifies Chromium and Firefox keyboard journeys locally before
  merge.
  - **A. Margin bars: done (#9986).** `MarginBars` (`features/margin-bars.ts`, the
    header is the contract), which `ChromeRoot` draws, draws the at-work bars, the change
    bars and gaps, the outline and ring, the change card and the gaps' stand-ins from
    readings: the inventory's at-work targets, the comparison, the outline the rail
    writes (`outlineChange`) and, in its Model, the gap whose stand-in holds focus. The
    card closes on Escape at its place (`KeyScopeRows`, scope `change-card`) and on a
    press away (`onPressAway`, in a Subscription the view holds while the card stands).
    Each stand-in is keyed by its gap and stands on the view's own details shelf, its
    element naming it (`relatedNote`); the walk finds it by the id its key gives it
    (`removalProxy`). It deleted `createMarginBars` with its maps, slots and
    listeners, the annotations stage's `marginBars.work`, `leaf.ts`'s `marginBarLayer`
    append, the comparison subscription, `proxies` and `proxied`, the card's
    `declareKeys`, the details shelf's `shelve`, `unshelve` and own shelf node, and
    `anchorAt`.
  - **Placement contract for paint over targets (settled by A, binding C and G):** a view
    draws and owns every node of a paint set, its stands, cut frames, carriers and
    boxes, from the homes the set publishes, binding each box once (`Component.childMany`,
    `Component.child`) and placing it in its home as the rail places its rows; host code
    only measures and writes styles onto the nodes the view registers, and never
    inserts, moves or removes one (`paintHomes`, `readings/target-paint-geometry.ts`).
    The set draws its stands for the view (`drawStands`) and stands each frame and box
    through its own Mount (`Stand`), and writes the rest of what a pass read for a box
    with its placement (an item's `style`). A box's node stands once the view has drawn
    the homes, not when `place` returns, so the legend places its tags as each tag's
    Mount stands, as the rail lays out after `homesDrawn`, and a layer of key chips draws
    a seat the reading has just brought at the layer's corner, where its Mount measures
    it once the draw has committed and places it in the same frame (`chipSeats`).
  - **B. Page modes: done (#10033).** One provider owns every transition
    (`dom/page-modes.ts`, the header is the contract): `enterPageMode` enters, nests
    and replaces, `leavePageMode` releases a mode that ended on its own, and
    `leavePageModes` leaves them for a reading or writing surface. What stands
    (`pageModeStands`) is each mode's answer to whether it is on. The provider reaches
    the surfaces that give way through one document service the application supplies
    (`PageModeSurfaces`, `Layer.succeed`): after a mode's stance it puts the panel's
    views and the margin's card away unless the mode keeps them, and stands floating
    comment boxes down on every entry and every reading or writing request, inline in
    the caller's task and batch, each by the surface's own close. The maintainer chose
    this form for now, though it may not be Effect's most idiomatic (the header names
    the alternatives). The comparison keeps
    its own state (`features/version.ts`) until 2b. It deleted `onPageModeEnter`,
    `onPageModesLeave`, `modeYields`, `leaveYields`, the module's `active` slot, Draw
    mode's and Design mode's own on state, Capture area's `opening` and Select mode's
    `closed`. Design mode's legend reads the aim again as the panel's cover moves
    (`watchCovers`), so turned on from the menu under full motion it names what a
    still pointer stands over once the card has gone.
  - **F, first part: the focus proof, with the dialog opening: done (#10046).** A view
    whose draw closes a layer lands the user from the update that closes it: the update
    marks the layer closing, its draw closes it, and a Command the update issues hands
    the user on once that draw has committed (`handOn`, `records/dialog-opening.ts`, the
    header is the contract). That update issues the close's one landing, and a close
    drawn inside an outer close's draw issues none, so the outer landing wins; the rule
    binds each closer that becomes a view. The browser's own return as the draw closes
    a native dialog reaches the readers of where the user is as a `return`
    (`dom/focus.ts`, `leftClosedLayer`), and a landing on the node it returned to is no
    second move, so a dismissal lands once across draws; a press whose act takes the
    user on lands them again, as a Page Map thread row's opening does after the close
    lands them on the thread's marker. The Page Map, the image viewer and the command
    reference land so. The `layer-returns` lint admits a hand-back in `handOn`'s `land`,
    since it can't tell a Command issued for a gesture from one issued for a reading or
    a mount. Every reader of where the user is hears a move once the script that made it
    ends, and only that script's last move (`dom/focus.ts`, `onCurrentLocation`, #10114),
    so a let-go's passing focus on the block where Tab will start reaches no reader
    and needs no mute, and a reader keeps no wait of its own for a move to settle; a
    reading through `get` still moves inside the `focus()`. No platform call sets where
    Tab starts without a focus in Chromium. Tests:
    `journeys/margin/test_page_map.py` (the map over a cluster's unfolded options, a
    thread row, an opener gone), `journeys/controls/test_focus.py`. It deleted the
    dialogs' `closeLayer` and `layerLanding`, and the let-go's `withoutFocusEvents`
    with its counter, the panel's and the margin's own waits for a move to settle. The margin's card-plus-map nesting gets
    its proof where D and F's rest cut it over.
  - **C. Drawing and Capture area: done (#10077).** `DrawingInk`
    (`annotations/composing/drawing-ink.ts`, the header is the contract), which
    `ChromeRoot` draws, draws the sent, the drafted and the live ink from one reading
    (`inkAtom`): the threads where placement stands them, the drafts holding drawings
    (`heldDrawings`, now module state in `anchored-comment-box.ts`) and the stroke being
    drawn (`liveStroke`, which the drawing controller alone sets). Each mark draws its
    strokes in their own frame (a `viewBox`, `vector-effect: non-scaling-stroke`), so a
    mark is drawn again only as its drawing changes; one Mount stands each box over its
    frame by `paintHomes`, sized by the frame's scale and turned by its transform. The
    page's pointer while Draw mode or Capture area stands is one document-lifetime
    `Layer.effect` (`pointerClaimLayer`, `annotations/composing/pointer-claim.ts`): the
    press record, pointer capture, the compatibility clicks, Capture area's touch claim
    and the root's mode attributes; Draw mode's strokes hear their events as each
    dispatches, Capture area's view through a Subscription. Capture area is a view
    (`CaptureArea`, `annotations/composing/capture-area.ts`) whose Model is the area,
    whose keys are its own `KeyScopeRows`, which focuses its overlay in its draw and
    closes in the focus proof's form (`handOn`, now generic over the layer's element):
    Escape lands back where it opened, an attachment in the comment box it opens.
    Design mode's legend draws its boxes and tags by `paintHomes` from a reading of the
    page's addressables. It deleted `createDrawingInk` with its retained-node maps,
    `drawingPaint` and its layer append, the thread stage's ink paint and its reading of
    drafts' drawings (a stroke claims no thread pass), `postedDrawings`
    (`drawing-paint.ts`), the controller's `paintDrawings`, `shiftDrawingPaint`, `mount`
    and `destroy`, page geometry's `shiftDrawings`, `region-selector.ts` with its
    hand-built overlay, `closeLayer` close and `done` promise, `createCaptureArea`'s
    document listeners and `declareKeys`, the two press records and claim copies, the
    legend's `legendPainter` boxes and `.lf-in` class, and margin bars' own stand Mount
    and stands drawing.
  - **D, reduced: done (#10063).** The writing beacon is a view the margin's chrome draws
    while the user's keys type into a floating box (`WritingBeacon`,
    `annotations/annotation-overlay/writing-beacon.ts`, the header is the contract),
    wearing its entry's face (`entryFace`); one Mount on it follows the caret from box
    to box, measures where the box stands, writes where the beacon stands as styles and
    tells the view which way it points. The floating comment box's view draws its grip,
    as the card's does, and `surfaceGrip` hears the grip its surface's view draws and
    builds none. Whether the floating box waits for room is state its
    placement alone sets and the box draws (`boxWithheld`,
    `annotations/composing/anchored-comment-box.ts`); the user it held as it hid goes
    back once a draw that shows it again has committed (`FloatingPlace`, `shown`). It
    deleted `createWritingBeacon`'s own node, its append into `chromeRoot`, its face
    painted by hand and its handlers, `surfaceGrip`'s own grip and the box's `append` of
    it, and the withhold's `closeLayer` with its `data-lf-withheld` writes. Every
    margin entry's face is a view's (`entryFace`), and `uv run leaf-dev margin-entries`
    draws each one Leaf draws, on a generated page, for review beside a base, where the
    feature gallery kept a catalogue of faces painted by hand (#10076). That deleted
    `paintFace`, `presentContributionEntry` and its `widget-api.ts` export.
  - **E. Reactions' margin form: done (#10094).** The reactions `e` raises in the margin
    are state the reactions alone write (`marginReactions`,
    `annotations/composing/anchored-comment-box.ts`), and one reading says where they
    stand (`standingReactions`): while they stand, the margin's `openOptions` shows their
    choices in place of the cluster's, the box stands aside, and one host service holds
    their contribution from that reading, never from the margin's, which reads the
    contribution (`marginReactionsLayer`, `annotations/reactions.ts`, the header is the
    contract). The fold the user left comes back as they go, with nothing to release.
    Their keys are a view the chrome draws while they are raised (`MarginReactions`);
    every close marks them closing, that draw takes the choices away and gives the fold
    and the box back, and the view hands the user back through `handOn` once it has
    committed (`handOn` takes a null layer for one another view draws). A user on a
    control the reactions covered goes back to it as the row draws it again
    (`returnToCovered`), after a press of a choice as after Escape, and a newer gesture
    on the cluster's options puts them away with no way back (`yieldReactions`). It
    deleted `marginRaise`, `openMarginEntryOptions` and its release, the
    `lf-margin-entry-options-closed` event, the annotations stage with its
    `DOCUMENT_STAGES` entry, `marginPainted` and `mountAnnotations`, `reactions.ts`'s
    two `closeLayer` calls with their opener record and `mount()`, the list's
    `declareKeys`, `setReact`'s repair branch and `pressControl`'s owner fold.
  - **F, the rest: done (#10113, #10121, #10132).** Every layer Leaf closes lands the
    user in the focus proof's form (`handOn`; `records/dialog-opening.ts`, the header is
    the contract). A view whose own update closes a layer issues the landing there: the
    dialogs the root draws, About this page (`panel/page-inspection.ts`), Capture area
    and the reactions. A close that code beside the view makes records where it hands
    the user on in its owner's record of what the layer stands for, which only host code
    reads (`Leaving`: back to the first of a list of places that takes focus, or onto
    the page beside where they were). The view hears only that the layer closed, from
    state it already reads, and issues its owner's Command (`leaveCommand`), which reads
    the record once the close's draw has committed, unless a newer gesture or the
    close's own act has placed the user: the margin's card (`cardPlace`, heard as its
    props show it gone), the comment box (`boxSubject`, which `ChromeRoot` hears put away
    through `BoxStands`) and Select mode (`pickerMode`, which `PickerKeys` hears close
    through `PickerStands`). A close drawn inside an
    outer close's draw issues no landing, so the outer landing wins by construction. The
    card's Close hands the user back to the entry it hung from as the rail draws it, and
    a fold's Escape to its toggle (`margin-rail.ts`, `landing`); the box's Escape hands
    them back to its subject, Select mode's way out to its opener and About's dismissal
    to its opener; About's Show on page lands them on the element shown, the press
    staying their latest intent on the control the close hands them back to. A native
    layer closes as the platform closes it, and every reader of where the user is hears
    its return as a `return` (`dom/focus.ts`, `leftClosedLayer`); inside a live sample
    `closeNativeLayer` withholds that return for the length of the close and hands a
    user who was in the layer back itself, which `layer-returns` admits
    (`dom/layer-stack.ts`). Across its three PRs F deleted `closeLayer` with its counter
    `closing`, `deferredLanding`, `landingLayer` and `layerLanding`; `publishReturn`;
    `withoutFocusIn` with its counter and its reads in the placement count and the focus
    handlers; every `closeLayer` call (the margin's four, the box's four, Select mode's,
    About's two and the layer stack's); `landOnEntry`, `landOnToggle` and
    `landingFromBox`; About's `CloseDialog` and its close inside `handoff`; `activate`'s
    Page Map half with `leavePageMap`, `mapControlPlaces` and the release's `letGoes`
    guard; the card's, the box's and Select mode's own landing records and Commands; the
    copies of the box's anchor (`boxTarget`, `boxAnchorAt`); and the lint's `closeLayer`
    and `layerLanding` admissions. Tests: `controls/test_focus.py`,
    `margin/test_page_map.py`, `test_page_inspection.py`.
  - **G, first part: the key chips: done (#10144).** Each layer of key chips is a view
    that binds a seat to each chip its reading holds and stands it in the home its
    placement publishes (`chipSeats`, `readings/key-badges/chip-seats.ts`, the header is
    the contract): the Go-to and Select mode maps' (`hintChips`,
    `readings/key-badges/hints.ts`) and the corner chips (`CommandChips`,
    `readings/key-badges/command-hints.ts`), which `ChromeRoot` draws after the margin's
    rows and the comment box they name. Each layer's one Mount places the chips the view
    drew once that draw has committed, by `paintHomes`, so a chip stands where it belongs
    in the frame that first shows it. A text box's frame draws the key it is lent at its
    corner, which its box reads and gives it (`lentFace`, `records/comment-field.ts`), and
    the corner chips' paint withholds it where something stands over it, when a chip
    takes its place. A taken hint's afterimage is drawn from the map's state (`taken`)
    and goes once it has faded. It deleted `paintSet` with its stands, entries and
    `dropStand`, the imperative `chipSeats` (`draw`, `seated`, `keepOnly`, `measure`,
    `place`, `clear`), `commandHintLayer` and its append in `leaf.ts`, the command hints'
    `mount`, `destroy` and the lent face's text and style writes with their restore
    (`wornBindingBadges`, `restoreBindingBadges`), the afterimage's hand-built ghost and
    `paintHintChip`, and `paintKeySequence` and `keySequenceElement`.
  - **G, the rest: the chrome slot: done (#10152).** `ChromeRoot` draws every chrome
    surface itself, in an order that is the contract (`document-root.ts`, the header): a
    surface anchored to another's boxes comes after it, so the corner chips follow the
    margin's rows and the comment box, and Go-to's chips the page's jumps. The live
    region is a view of the announcement `Notifications` last made, each in a node keyed
    by its number, so the same words said twice arrive twice (`LiveRegion`,
    `transport/notifications.ts`). The page status is a view on a live page
    (`PageStatus`, `panel/page-status.ts`): what it has told the user is its Model, a
    Subscription hears each reading, one Command (`TellStatus`) holds the error,
    announces and plays the pickup, and a Mount on the `.lf-dot` mark it draws loads the
    icon and paints the tab. The page's jumps are a view on a live page (`GoToJumps`,
    `panel/page-keys/go-to-sequence.ts`): a press is `SayRan` and `PressGoTo`, and
    `standPageJumps` writes only styles on the jumps a Mount registers. A press on an
    image the viewer opens is heard by a Subscription of `MediaKeys` while the chrome
    stands (`records/media.ts`). The measuring probes stand in `body` as Leaf's own
    (`data-lf-runtime`), and Design mode's legend hears none of Leaf's nodes come and go
    there. `markPageUpgraded` sets the atom the status reads. It deleted
    `base/chrome.ts` (`chromeRoot`, `chromeForeground`) with the root's `Adopt` of it,
    `liveEl` and `announceNow`, `mountPageStatus` with its module state and boot's
    hand-run `loadIcon`, `goToJumps` and the jumps built by hand with their listeners,
    media's module-level click listener with its `chromeRoot.isConnected` check, and the
    `lf-upgraded` event.
  - Keep `dom/layer-stack.ts` where native dialogs and authored shadow-root popovers
    need observation; keep `outside-keys.ts` (`relayedKeyboard`) while `partView` keeps
    its root.
  - _Test first:_ A window resize places chrome in the same frame; badge and legend work
    stays near the viewport; margin bars follow their block as it scrolls.
- **Gate 1's leftovers.** The maintainer picked these on 18 Dec from Gate 1's review:
  the places where host code still writes into what a view draws. They land one PR
  each, in this order:
  - **Contributed controls' attributes (1b, F3): done (#10217).** Each surface's view
    draws every attribute of its contributed controls and of the rail's own entries, as
    it draws their faces: the entry's identity, role, state, relations, name, keys and
    tooltip, and the receipt the surface shows on it (`entryAttributes`,
    `receiptAttributes`, `features/contribution-controls.ts`, the header is the
    contract), with the question its contribution's source asks among its key scopes
    (`question`, `features/contributions.ts`). The Mount on each control keeps the
    control standing for its entry, the entry a margin or inline control answers for
    (`recordEntry`) and the arrival its receipt plays in step on every control carrying
    it (`syncAgentArrival`), whose mark and delay are the one thing the module writes on
    a control. It deleted `presentContributionHost`, `presentContributionReceipts`, the
    controls' descriptions (`agentWorkflowDescriptions`) and the writers of their
    description, tooltip, workflow and turn, `withoutOffer`, the `KEY_SCOPE` writes on
    track, untrack and unregister, the writer in the rail's `PresentEntry` with its
    `writesSeat`, `receipts`, `awaitsUser` and `agent` args, the Page Map's
    `presentRow` and its row Mount's subscription to the agent's name, and the writing
    beacon's write of its entry.
  - **The walks' step counters (1d F, Item 3): done (#10232).** Each step of the Page
    Map's walk over its rows and of the panel's list walk is a Command its update
    issues, which lands the user on the stop it names (`LandOnRow`,
    `panel/page-map-dialog.ts`; `LandOnStop`, `panel/panel-view.ts`), and a step across
    a Versions row's columns is `HtmlCommand.focus`. So a step onto the stop the user
    stands on, as a second Home, lands them again. The Page Map's spoken position reads
    its rows from the sheet under the words in its search for as long as the walk
    stands, and the panel's roving stop follows the user onto the stop (`PanelWalk`).
    It deleted the Page Map's `walk` counter with its `Walk` Mount, and the panel's
    `walk` counter (`WalkStep`) with `PanelWalk`'s `walk` arg, its landing, its lookup
    of the list's ends, which no position read, and its copy of the list's stops, of
    which it reads only whether there are any. One counter remains.
    - Gate 2 weighs the command reference's `walked`, which `PlaceWalk` remembers
      (`panel/page-keys/command-reference.ts`). Its walk stands on the command ↑↓
      chooses, which only the Model holds while focus stays in the search, and follows
      the Model as the search narrows, so a step's Command can't read it later.
      Either the walk's position becomes state the panel reads from the reference (a
      report or an atom), which changes `records/walk-position.ts` for every walk, or
      `PlaceWalk` takes the chosen command as its target, and ↑ or ↓ pressed at an end
      no longer says the place again.
  - **The margin card's Close (1d F): done (#10237).** The card's, the comment box's and
    Select mode's closes keep their landing in host code alone, in the form 1d F's rest
    describes above (`leaveCommand`; `records/dialog-opening.ts`, the header is the
    contract). The rail's posted landing stays its own owner, for the controls a row's
    draw puts up (`margin-rail.ts`, `landing`). It deleted `LeavingSchema`, `Leave`
    with its live `leaving` argument, the card's `leaving` prop with its projection and
    equality term and `Closing`'s `landing`, and the two shares that carried a live
    landing to a view (`BoxLeaving`, `PickerLeaving`). One live payload this step found
    and left, for Gate 2 to weigh:
    - About's Show on page (`panel/page-inspection.ts`, `ReadyToShow` and
      `RequestedShow`; `document-root.ts`, `ShowRequested` and `ShowOnPage`) carries the
      element to show and the press's intent through a message, an event, a message of
      the root's and a Command's args (`elementRef`, `callbackRef`), and About's props
      carry its opening's intent. The fix keeps the element and the intent in a host
      record of the opening, as a `Leaving` is kept, so the messages and the event name
      only the opening and `ShowOnPage` reads the record.
  - **Design mode's aim label (1d C): done (#10244).** The name under the pointer is a
    view's (`AimLabel`, `annotations/design.ts`; the comment over it is the contract),
    drawn by the placement contract in a paint set of its own: the view binds the label
    once and draws it in its home, or unseen at the window's corner until a placement
    has measured it (`.lf-paint-unplaced`, where the key chips' seats wait too), and the
    layer's one Mount places it from where the aim stands once the draw that shows it
    has committed. The frames that cut it follow from what it stands over: the aimed box,
    what the scroller whose edge cut the corner holds (`held`), or the window, where the
    window's cut did (a stuck header, or a surface covering an item in the chrome).
    `inspected` carries the aim's placement (`paintAim`,
    `readings/target-paint.ts`), so a new placement under an unchanged name places the
    label again. It deleted `LabelAim` with its hand-built stand, label and text and
    class writes, `labelAim` with its moves and the aim's `aimed` record, the hand-built
    stand itself (`paintStand`, `standIn`, `standAt`, `standBox`, `makeFrame`) and
    `cutFrames`, and the count of the aim's placements (`placed`, `placements`).

These corrections to completed ports are done.

- **Threads notice (1c): done (#10255).** The panel's view handles a press of Threads'
  notice itself (`panel/panel-view.ts`, the header is the contract). It settles the list
  through `SettleThreads`, a `Command.Service` the panel's host provides beside the
  view's other services, from the rows the notice names and whether they all joined
  Resolved. It hears the settle's end (`Settled`) once the props that show those rows
  have reached it, and its Commands land the user on the first of them once that draw
  has committed. Focus moves to that row where the press carried the user into the list;
  otherwise only the walk's stop moves there, a target `PanelWalk` reads from the Model
  (`walkTo`). The baseline stays with the listing, and a press captures it again
  (`panel/threads-controller.ts`, `settle`). Successive joins settle and land with no
  floating-panel controller behind the host (`tests/runtime/panel-view.test.mjs`). It
  deleted `showJoined` with its read of focus, the `PressedJoined` event and its case in
  the controller, the store's `threadsSettle` counter with the `SettleThreads` action,
  the stage's `landingGen`, `landingKeys`, `landingCarried` and `landingCoarse`,
  `Joined`'s prop comparison, `PanelWalk`'s `landedJoin`, and `isInPanelList`.
- **Command dependencies (1d C and E): done (#10262).** Each Command that looked up
  its host at run time is a `Command.Service` whose `toLayer` takes the host as it is
  built, so a page whose application leaves the host out fails to type-check at
  `mountDocument` in `browser/leaf.ts`. The document's root provides the margin
  reactions' (`marginReactionCommands`, `annotations/reactions.ts`) and Capture area's
  (`captureAreaCommands`, `annotations/composing/capture-area.ts`) with the chrome's
  other Commands (`chromeCommands`, `document-root.ts`), from which `mountDocument`'s
  Layer type takes every host they need, `MarginReactionsHost` and `CapturePage` among
  them; `openDocumentLayer` takes no other requirement, so the compiler holds it. A
  widget's seat provides `PressMark` beside `ComposeThread` (`host/leaf-services.ts`):
  one Command presses the mark and, where no thread or put-away draft stands, opens the
  comment box. It deleted the `getService` lookups in the reactions' `Press` and
  `Leave`, Capture area's `Capture`, `Attach` and `Raise` and the mark's press, the
  reactions' `PutAway` (focus entering a field issues `Press`'s cancel, as Escape
  does), and the mark's `Compose` message with its second Command. During 2a's boot
  step (step 3), separately try omitting the view's entire Command Layer. That still
  compiles, since a component's requirements drop out on their way to the root in four
  places: `ChromeRoot`'s `R` is `any`, `contents` returns `never`, `drawRoot` drops a
  widget's child `R`, and `mountRoot` supplies `R` by a cast. Once those are fixed, the
  first view-level requirement the compiler checks is #10255's `SettleThreads`, in the
  panel view's own Layer, which today can be taken out of that Layer with no error.
- **Change notice (2a, #10227): done (#10250).** The count of changes since the
  version the user last saw waits only for the page's first showing, as `traverse` in
  `records/history.ts` does (`host/since-seen.ts`, the header is the contract). A
  return to a page already shown counts at once, even while a widget or a page's task
  is still drawing, and a load's arrival, its landing on the URL's fragment included,
  doesn't wait for the count. A return to a newer revision while a task the page
  announced with `pending-task` still draws says what changed
  (`tests/browser/startup/test_changes_in_place.py`). It deleted the count's wait for
  whole-app presentation (`whenApplicationPresented`).

_Gate 1:_ Once the serial proof lands, and again when Milestone 1 finishes, run the
zoomed-out review below; work continues unless it finds drift. 2a takes apart the
document pass's consumers, each by what it needs. Of the pass's three operations
(`state/semantic-state.ts`), `presentDocument` claims every stage,
`whenDocumentPresented` observes the pass already claimed once an atom batch drains,
and `whenApplicationPresented` waits for the whole publication, unrelated busy widgets
and custom tasks included (`base/presentation.ts`, `host/pending-tasks.ts`), so it never
stands in for `whenDocumentPresented` where an ordinary interaction waits. The
consumers left on `whenDocumentPresented`:

- `host/state-application.ts`, two waits on every state application: the first before
  a revision's landing, the second after data delivery and before place restoration,
  applied-state publication, pending accounting and news. A revision's landing and the
  place restored after its data stay separate.
- `records/undo.ts`: undo needs the withdrawal's drawing even where it doesn't travel.
- `records/thread/folding.ts`, two waits: the gesture's presentation before a
  resolution's landing starts, which waits for the log's answer where that came first,
  and the refusal's presentation before the way back to the thread.
- `records/thread/primary-reader.ts`: a package reader's reply part lands its send once
  the reader has painted the sent turn as a message part of its own.
- `check-api.ts`, which hands the wait to checks (`tests/browser/test_render_anchors.py`,
  `tests/runtime/document-stage.test.mjs`).

### Milestone 2 — Retire orphaned document-pass stages and boot glue

- **2a. Item 12 (Stage scheduler & orphaned glue):** Retires the stage scheduler
  (`base/presentation.ts`, `createDocumentPass`), `state/semantic-state.ts`'s stages
  and its document-pass waits (`presentDocument`, `whenDocumentPresented`), keeping
  region attachment (`attachApplicationPresentation`) and whole-app completion
  (`whenApplicationPresented`), `readings/anchor-resolution.ts`'s `anchoringReady`,
  `host/state-application.ts`'s document-stage place hold, `dom/repaint.ts`,
  `readings/presentation.ts`'s orphaned waits, the `afterDraw`/`afterScript` callers
  outside `partView` that stand in for a draw's commit, and `browser/leaf.ts`'s
  imperative boot runners. Keep end-of-script coalescing for browser observers and
  delivery, as a refused gesture's error waits for every answer listener
  (`host/delivery.ts`). Keep region and rendering completion
  (`base/presentation.ts`, `createPresentationCoordinator`; `host/presentation-claims.ts`
  consumed by `host/widget-seat.ts`; `host/pending-tasks.ts`) and root `ReadingPlace`.
  Do not run a blanket `getService` sweep across runtime modules unrelated to these
  surfaces. Its steps run in order, since a wait still on the pass when its last stage
  goes resolves before what it waits for has drawn:
  1. **Each independent wait moves onto the committed element or reading it needs.**
     _Done (#10227):_ each surface lands its own send once it has drawn the sent turn.
     The reply box reports where it stood as the user sent (`ReplyBox`, `Sent`;
     `records/thread/reply-landing.ts`, `readSendFoot`), and the thread's card keeps
     that landing in its Model and lands it in the run of its Mount that draws the
     reading it sent into (`records/thread/card.ts`, `CardWork`), where the floating
     panel's view already lands the panel's (`drawn`). The card draws a sent turn a
     flush after the send's commit, once its update has shown the reading
     (`Measured`), so only its own run knows the turn stands. The panel lets go of the
     room a press held as it hears the send (`ReplySent`), before the draw its landing
     scrolls in. It deleted the reply box's own landing with its `lands` mode, the
     card and seat sends' wait for the document pass, and the panel's queued room
     release.
  2. **The thread stage goes with every consumer still on it**, in two steps, since
     a wait still on the pass once the reader leaves it resolves before a package
     reader's parts commit.
     1. **Placement and read tracking leave the stage.** _Done (#10246):_ placement
        follows the application's state it places itself
        (`records/thread/anchor-placement.ts`, the header is the contract): the threads,
        the anchor the comment box is open on and the saved comment drafts, as a stream
        of the atom on Effect UI's sync Scheduler, placing against the page as it stands
        in the task that moved one, as `carry` and `PageWalk` follow theirs. So a draft
        saved in another tab, which nothing on the page draws before placement places
        it, gets its margin row (`tests/browser/drafts/test_shared_drafts.py`). Each
        move placement finds itself tells the page's geometry directly (`placed`, the
        Layer's; `pageShifted`), and a caller asking it to place again tells it once,
        itself. Read
        tracking reads the live collection, each body read in the version its view drew
        (`records/thread/read.ts`). Until step 2 below, the stage still has placement
        place every anchor again after it paints the reader, whether or not a reader
        painted (`placeAgain`): what a reader draws can hold an element an anchor names,
        as the floating panel's card of a thread holds its messages' elements, and the
        whole-pass claims that need a draw first, a revision's, a widget's, a shadow
        root's and data's, reach placement only through it. It deleted the stage
        handing placement its inputs (`placeThreads`), the reading's fields and atoms
        only placement read (draft, composing, saved, settled, outlets), the stage's
        pass as placement moved a thread an outlet offered, placement's `changes`
        PubSub and `hearPlacements`, and read tracking's `begin`, `present`, `abort` and
        committed threads.
     2. **The reader leaves the stage, and the pass goes with every wait on it.** The
        stage is the primary reader's prepare and paint and the `placeAgain` after it.
        The reader paints in its own Mount after the flush that drew its outlets
        (`threads.ts`, `PrimaryReader`, which holds `Renderer.onFlush`), and so does what
        asks it to find its outlets again: an `lf-layout` (`asksForPass`) and a part's
        news or reply changing (`primary-reader.ts`). The whole-pass claims that only
        make placement place again tell placement (`placeAgain`): a seat turning
        rendered (`host/widget-seat.ts`, `PresentDocument`), a shadow root joining
        (`readings/passages.ts`), a revision drawn (`features/version.ts`), data
        changed (`records/projection/data.ts`). The step settles:
        - **Each wait moves onto what it needs**: the waits on `whenDocumentPresented`
          (Gate 1's map, above), the claims that await the stage's own promise, and the
          receipts' "drawn". The claims are a route into a primary reader
          (`destination.ts`, `taken`, on `reader.update()`), anchor travel
          (`features/anchor-travel.ts`, `drawThread` and `arrive`'s `present`), version
          continuity (`features/version-continuity.ts`), a comment's send
          (`annotations/composing/selection.ts`), a widget's thread start and a refusal
          (`application.ts`, `startThread`, `settleRejected`), the state feed's three
          recoveries (`host/state-feed.ts`), startup and a saved draft's placement
          (`browser/leaf.ts`, `presentThread`), and a part's arrivals
          (`primary-reader.ts`, `followPartArrivals`). The receipts are a gesture's
          answer read and its thread kept gestured until a pass drew it
          (`records/pending/state.ts`, `present`; `state/semantic-application.ts`,
          `markDrawn`), as an applied reading and a refusal mark them. A site moves onto
          the root's drawn reading only where it needs the root's commit: a card draws
          a changed reading a flush after the commit that changed it
          (`records/thread/card.ts`, `Measured`), and a package's reader draws in roots
          of its own, so for them "the root drew it" isn't "it drew". One common wait
          doesn't become the proof for unrelated work again (Gate 1). Per wait:
          - `host/state-application.ts`'s two. A package's reader paints in the stage,
            and the waits carry the pass's failure: `passed()` rejects with the first
            paint failure, which `applyState` reports before it accounts the reading. A
            coordinator region wait never rejects, so on it a failed paint would leave
            `applyState` waiting inside its admission semaphore.
          - `records/undo.ts`. What ⌘Z shows and tints is drawn by whichever surface
            draws its place (a widget, a seat, a margin card, the panel, a package's
            reader), none of them the issuer (`UndoKeys`), so the issuer holds no Ref
            to land on.
          - `records/thread/folding.ts`'s two. Three surfaces hand in their landings as
            closures taken at the press: a card, the panel's head line, and the field
            end's Reopen, pressed outside any view. So no one view's update issues
            them, and the refusal's way back waits for the pass `settleRejected`
            claims. Once the views draw the gesture with no stage after them, that draw
            runs before any answer can arrive, so the landing can follow the surface's
            draw and then the answer, without `landGesture`'s two queued
            continuations.
          - A package reader's reply part (`primary-reader.ts`, `landPartSend`). The
            part holds only the box; its sent turn is a message part the reader paints,
            so it lands in the reader's run that paints the turn, as a card lands in
            `CardWork`.
        - **A package reader's parts keep the user's reading position as they grow**,
          as SOUL.md promises ("Incoming updates preserve their reading position").
          The applier's place hold (`host/state-application.ts`, `holdUserPlace`)
          covers what draws in the pass, and `ReadingPlace` (`readings/user-place.ts`)
          what the root draws; a reader's parts draw in roots of their own, outside
          both once the pass goes. So the reader's Mount holds the place around its
          paint, or the parts draw under `ReadingPlace`.
        - **Whole-app presentation doesn't resolve before a package reader's parts
          commit.** The stage's `thread` region stands until the widgets of the
          messages the reader drew present (`presentation.ts`, `whenWidgetsPresented`).
        - **Each deleted mechanism test names where its user-facing assertion moved**:
          `tests/runtime/document-stage.test.mjs`, the `createDocumentPass` cases of
          `framework-presentation.test.mjs` and `mount-chrome.test.mjs`,
          `tests/in_page/render_words_watch.ts` (`test_render_words_watch.py`), and the
          stage cases of `thread-presentation.test.mjs` and `effect-runtime.test.mjs`.

        Preserve the reader's order: prepare and paint the reader, have placement place
        again, then complete reader widgets. Preserve cancellation, current-generation
        checks, failure propagation and publication sealing (`state/semantic-state.ts`,
        `documentPassAtom`; `base/presentation.ts`, `stage`).

  3. **Boot and readiness.** Keep an explicit owner for the wait before authored
     scripts run (`records/leaf-root.ts`, `runHeadScripts`), anchoring before upgrade,
     lazy rendering and region completion.
  - _Callers left:_ the whole pass (`presentDocument`) by delivery's acceptance or
    refusal (`application.ts`, `invalidateDom`, called by `settleRejected` and
    `settlementChanged`), data projection (`records/projection/data.ts`), offline or
    unchanged state recovery (`host/state-feed.ts`), a revision's installation
    (`features/version.ts`, its `draw`), newly enrolled shadow content
    (`readings/passages.ts`), and a seat whose widget turns rendered
    (`host/widget-seat.ts`, `PresentDocument`); widget startup waits for whole-app
    presentation (`records/widget-loader.ts`). The thread stage alone
    (`records/thread/presentation.ts`, `present`) by a route before it lands in a
    primary reader (`destination.ts`, `taken`), a package's reader as it draws
    (`threads.ts`, `PrimaryReader`), the primary reader as its parts' news or reply
    change (`primary-reader.ts`), an `lf-layout` (`asksForPass`), a reader
    registering and leaving (`attachPresentation`), startup
    and a saved draft's placement (`browser/leaf.ts`, `presentThread`), and version
    continuity, anchor travel, the comment box and a widget's thread start through
    `refreshThread` (`application.ts`). The floating panel's view asks for none itself; its
    registration as the primary reader and the routes into it ask as any reader's
    and route's do (`attachPresentation`, `taken`).
  - _Contributed controls' hand-offs: done (#10267)._ A focus a contribution asks for
    an entry's control is state, one for the page, so a later ask replaces an earlier
    one (`requestControlFocus`, `askedFocus`; `features/contribution-controls.ts`, the
    header is the contract), and a control that goes while the user stands on it,
    after its target moved, asks for its entry the same way. Each surface's view reads
    the ask beside what its own draw shows and lands it from its own Command once that
    draw has committed, its own way (`landAsked`): the rail reads which row shows the
    asked control (`asked`), so an option a closed group hides takes the user once a
    draw opens the group, and the Page Map and an inline group read whether their draw
    stands it. It deleted the four `afterScript` hand-offs (a requested focus, its retry
    as a surface stands the control, and a following user's hand-offs from the control
    that goes and to the one that comes), the request map and `handing`, the surfaces'
    placement registry (`placeOnSurface`) and `focus`'s re-reading of every
    contribution reader.
    - Left: the Page Map's disclosure press lands on the first related entry the map
      shows a frame after the press, else on the disclosure (`PressMapControl`,
      `nextRender`). Its contributor publishes what the press reveals or hides when it
      next draws, after the press, so an ask made at the press lands on a related
      entry a closing press is about to hide; the landing needs the map to read the
      press's result first.
  - _Failure modes:_ Ordering races between revision arrival, lazy widget loading,
    anchor resolution, and `leaf page check --render` readiness (`pageReadiness`,
    `rendered`), or `shift_watch` regressions when a stage collapses.
- **2b. Remaining Item 13/14 glue:** Each change here deletes an owner or fixes a
  continuity defect; a conversion that deletes neither stays out.
  - The marked comparison already switches with `Atom.fn` and interruption
    (`features/version.ts`, `comparisonLoad`); the since-seen count reads its own
    (`changesSince`), and the count's notice starts the marked one with its press. A
    `Command.Service` in `mode: "switch"` switches per issuing component, so it
    replaces `comparisonLoad` only once the menu, the notice's press and a revision
    share one issuer; otherwise the owner stays. The comparison stays pending across a
    revision's installation (below).
  - Revision admission already reads `UserInputs.edited`
    (`annotations/composing/engagement.ts`). Its heartbeat rechecks retire only once
    selection, dragging, reply holds, pending delivery and IME release each reach
    admission another way, and `whenNotTyping` only once a delivery's reload, which
    waits on any focused text field (`transport/server-client.ts`), has another way to
    wait too.
  - The `Faults` queue joins the runtime Layer (`base/effect-runtime.ts`) once
    `reportFault` has no synchronous caller.
  - `dom/shadow.ts`'s loading, `dom/arrivals.ts`'s `watchArrivals` and
    `watchReadingContinuity` serve widget and authored-content lifetimes; they retire
    with those consumers or a shown replacement (`dom/scrolling.ts`'s `watchLayout`
    keeps its `watchOwner` release so any scrolled box is tracked without a view owning
    it).
  - _Test first:_ Views in holders without an `id`; each part of `lfCheckpoint` (line,
    open thread, reply at caret, focus, selection); words drawn from data name the
    snapshot they show across a keyed revision.
  - _Known defect:_ a revision that replaces the document (not one installed in place)
    drops a user on a margin entry, such as Accept, Reject or a thread option, to
    `body`, on main as well (6f4bf2e707).
  - _Known defect:_ a revision while comparing switches the comparison off and reloads
    it, so a user on a removal gap's stand-in lands on `body`, on main as well
    (2029ffc239); 2b keeps the comparison pending across the revision.
- **2c. Replace `records/views.ts`'s regex CSS selector matcher with native
  `Element.matches`: done (#9755).** The authored tree matches each holder's declared
  `views.members` on the authored element as it walks it and carries the answer on
  each child's `Source` (`view`, `readings/authored-tree.ts`), which the seat's
  `activeViewId` and loading view read and a revision compares; the drawn page keeps
  matching natively (`viewMembers`), generated holders included. It deleted
  `matchesSimpleSelector` and `matchesSourceSelector`. `lf-tabs`, `lf-deck`,
  `lf-trace-compare`, `lf-toc` and the layout-shell marks (`readings/declared-marks.ts`)
  read `view` too, in place of rules of their own, and the server's Layout reader
  (`layout_boxes`, `src/leaf/source/structure.py`) matches the declared selector as the
  walk does (#9774).

_Gate 2:_ Run the zoomed-out review when Milestone 2 finishes.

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
  idiomatic Effect UI guide form is `Query.StreamService` + `Command.Service`, but in
  Effect 4.2.1 an `Atom` cannot read a `Query`. `StateFeed` (`host/state-feed.ts:303`)
  and `Delivery` (`host/delivery.ts:340`) already run as `Layer.effect` services over
  the canonical ledger (`records/pending/state.ts`), and the prototype
  (`agent-a7d882d5fd25a19c4`) does not cover dependent-refusal recovery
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

- **One overview session; one fresh builder per subsystem PR.** Keep one overview
  session holding the map, dispatch one fresh builder session per cohesive subsystem PR,
  and retire the builder on merge.
- **Whole subsystems, updated inside landing PRs (no standalone `Plan:` PRs).** A PR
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
  subsystem they touched locally (`tests/AGENTS.md`, "Selecting checks"), answer for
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
  5. **Scope boundary:** Before dispatch, name the owner being deleted, surviving
     consumers, and permitted shared-contract changes; stop if another live subsystem
     must change to land it.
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
- **3 (Previews):** Page Map, media viewer, kit `PreviewCard` and `Tooltip` (#9258, #9307).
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
- **10 (Partial — tab title and the panel's thread):** document root tab title
  (#9666); the panel's view draws the reading's thread, with one settlement (#9797);
  the panel's arrival asks the document pass for nothing (#9916).
- **11 (Chrome):** Design mode (#9604), key badges (#9606), block controls (#9614),
  margin bars (#9986), page modes (#10033), the focus proof with the dialog opening
  (#10046), the writing beacon, the floating box's grip and its wait for room (#10063),
  drawing and Capture area (#10077), reactions' margin form (#10094), the rest of the
  closers (#10113, #10121, #10132), the key chips (#10144), the chrome slot (#10152).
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
