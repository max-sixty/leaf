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
  chrome surfaces, retiring the four mutable `mountChrome` roots (`input.ts` ×2,
  `thread-preview.ts`, `floating-panel.ts`). Two roots stay outside the document tree by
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
- Each surface draws a fresh comment bar (`annotations/composing/comment-bar.ts`).
- `leaf page check --render` checks once the tree draws with no busy widget and again
  one frame later.
- Reloads keep exact place via `prepaint.ts` `lfCheckpoint` (typed words return into
  fields with `id` or Leaf's editors, otherwise move once to the page draft). Back and
  Forward stay whole in `records/history.ts` until `Effect-TS/effect#11899` ships (#9665).
- Each widget draws its own `<tag>` via `drawRoot`, draws its own Copy and spoken
  prefix, and keeps no Leaf part on `<tag>`.
- Forced thread return (#9669): the opening records which thread and optional reader the
  user asked for; seats and the margin report where the page can draw the thread; a
  thread Leaf placed in the panel returns once the page can draw it, carrying reply and
  focus without moving the user, retiring `returnToPage` and `yieldPreview`.
- Single-tree document rendering (`<template id="lf-source">`) stays; `records/views.ts`'s
  regex selector matcher retires in 2c via native `Element.matches`.
- `dom/css-anchors.ts`'s `keepParts` retires with floating placement.

## Pre-settled contracts and sequencing

Settle shared contracts and triage in-flight PRs before dispatching parallel builders:

1. **Keyed lifetimes inside `Layer.effect` host services.** Follow `browser/AGENTS.md`,
   "Renderers"; when a host service owns per-key browser resources, use Effect's
   `FiberMap` or `RcMap` instead of a manual map of finalizers.
2. **Serial proofs before parallel fan-out (actual owner deletion required).** Each
   serial proof must demonstrate an imperative owner disappearing, with its consumers
   working and the replacement simpler to explain—never an intermediate layer that adds
   hundreds of lines while keeping every chrome root alive:
   - **Comment box (`1a`, before downstream consumers):** settle the keyed draft `Atom`
     reading first so views never read mutable `loadDraft(context)` (`records/drafts.ts`)
     and mirror updates via `watchDraft`, resolve `HoldsUpload` without a `headless-mount`
     or dummy element read (proved by a real reply paste through settlement), and retire
     `input.ts`'s two `mountChrome` roots, `wireInput`, and `card.ts:488`.
   - **Thread opening, availability, and focus restoration (before `1b`/`1c` fan-out):**
     margin (`1b`) and floating panel (`1c`) form a cycle with `destination.ts`,
     `records/thread/presentation.ts:287–307`, and `margin-projection.ts:1193–1199,1241–1245`.
     Before `1b` and `1c` run in parallel, a dedicated serial proof PR settles `#9669`'s
     opening/availability state and proves one two-way thread move—covering explicit
     commands (`test_threads_in_panel.py:367–386,695–718`), reopening
     (`test_card_placement.py:507–546`), and resize while typing forcing card → panel →
     card with focus, caret, and undo intact (`test_card_placement.py:441–482`, noting
     shift tracking is disabled at line 43).
3. **Editing session lifetime independent of any single field.** Keep caret, undo
   history, and dictation in the session (`records/thread/replies.ts:139–168,226–306`),
   and keep save-refusal and `pagehide` resend on the document (`records/drafts.ts:604–668`).
   Retire `wireInput` only when its last caller leaves (`selection.ts:731`,
   `field-controller.ts:667`, `message-edit.ts:514`, `replies.ts:507` — whose reply node
   `card.ts:461–488` and `primary-reader.ts:589–614` seat — and `widget-api.ts:104`).
4. **In-flight PR disposition (reconcile deleted `notes/effect-ui-census.tsv` on every
   open branch against `main`):**
   - `#9659` (`item6-box`, draft) and `#9692` (`item6-reply`, draft): **paused** pending
     `1a`'s keyed draft `Atom` reading, an idiomatic `HoldsUpload` lifetime without
     `headless-mount`, and a cohesive plan that retires `input.ts`'s roots and `wireInput`
     instead of adding +1,400 net TS lines and three more sub-ports.
   - `#9671` (`item9-controls`, draft): removed both `elementRef()` sites (`fc27d0fcc8`);
     sequence under Milestone `1b` once the serial proofs land.

## Milestones, failure modes, and gates

Item numbers match existing comments in `browser/runtime/` so references stay valid.
Do not add milestones, items, or census classes without maintainer approval.

### Milestone 1 — Retire the four mutable `mountChrome` roots (serial proof, then surface PRs)

Build in dependency order so no PR introduces temporary adapters or dual owners:

- **1a. Item 6 (Comment box component):** The keyed draft reading is settled (#9702):
  views read `draftAtom(ctx)` (`records/drafts.ts`), which deleted the listener table
  (`tellDraft`), `readActiveDraft` and its page-wide invalidation, and `watchDraft`
  now subscribes to it. Editing sessions are settled (#9709): one `EditorSessions`
  Layer (`records/editor-sessions.ts`, the contract's home) holds each draft's session
  in an `RcMap`, keyed by the draft (`reply:<t>`), the composer's key, or a field
  naming none: the field presenting it, the caret and history the next field takes
  up, the upload (a fiber holding `holdRendering`), dictation, and engagement (one
  holder per session, read as `engagedAtom`). It deleted `replies.ts`'s `ReplyState`
  carry, `holdReplyCompositions`, `restoreReplyEditing` and its focus and press-away
  listeners, `selection.ts`'s `session` carry and upload hand-over, and `input.ts`'s
  dictation atoms and `land`/`handOver`/`takeOver`; thread presentation continues a
  displaced reply from the session (`holdReplies`). A box names its session on itself
  and its Send (`data-lf-session`, `sessionAt`). `wireInput` attaches at connection
  (`attach` gives back the detach), as `CommentField`'s `AttachEditor` Mount will.
  Revision capture (`captureDraftEditing`, `restoreDraftEditing`,
  `draftEditingDestination`) stays in `draft-editors.ts` for the view PR: it carries
  scroll and a Resume-writing destination for editors no session presents, including
  `draft().watch`'s plain textareas. Keep `#9628`'s refused-reply regression tests
  (`tests/browser/drafts/test_sending.py:609–699`) passing. Move the comment box
  (`BoxHint`, `CompositionFrame`, replies, and rewrites keyed by comment) under the
  root, retiring the two `mountChrome` roots in `annotations/composing/input.ts` and
  `message-edit.ts` editor copies. Collapsed
  comment-bar presses get Leaf's tooltip via `actionPress` (Item 3), outlet refusal is
  judged in the seat's reading before the home releases the box, and the port sequences
  against Item 2's popovers (`selection.ts` options). Delete `wireInput` once
  `selection.ts`, `field-controller.ts`, `message-edit.ts`, `card.ts:488`
  (`replaceChildren(reply.node)`), and `primary-reader.ts` leave it.
  - _Failure modes:_ Losing typed words on surface move or refused send; breaking IME
    composition; dropping `pagehide` resend or unload prompts when a failed save
    outlives its editor; breaking Tab-into vs. Tab-within an empty reply. Note
    `test_reply_sessions.py:36` disables `shift_watch` by default; verify shifts too.
  - _Test first:_ A failed save that outlives its editor keeps retrying and keeps the
    unload prompt and `pagehide` resend; an actual reply image paste settles its upload
    hold; Tab into an empty reply is distinguished from Tab within it.
- **1b. Item 9 (Margin rail, anchor controls/notes, contribution controls) & Item 8's
  tail:** Have `CommentMarks` open threads through `ThreadActions` on marked-word
  presses (ignoring default-prevented clicks and clicks on controls; keyboard activation
  reads its own point; stops an active glide) so `composing/surface.ts` drops `markAt`.
  Move the margin rail, anchor controls/notes, and contribution controls into views
  reading `annotationInventory` (#9605) and reporting card placement availability
  (#9669), retiring `thread-preview.ts`'s `mountChrome(FloatingCard)` root and
  `margin-projection.ts` imperative DOM writes. With thread seats and `primary-reader`,
  scope `primary-reader.ts`'s `release` to its own card/parts (preventing the 210 px
  seat jump and held-news double-press on Shelf) and replace `inline.ts`'s `Reach` /
  `FocusAsked` counter prop with `surfaceFocusTarget`.
  - _Failure modes:_ Regressing margin card `max-height` fitting (`thread-preview.ts`
    `transcriptOf` / `floating.ts`), scroll-following, or same-frame resize placement
    (`test_card_placement.py:42` disables `shift_watch` by default).
  - _Test first:_ `More`'s `aria-controls` names a labelled group; a contribution
    control works inside a message.
- **1c. Item 10 (Floating panel, status, and sample commands — depends on 1a for `card.ts:488`):**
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
  `host/sample-child.ts` commands. Share one settlement operation between the panel head
  line's Resolve/Reopen and `ThreadCard`'s `SettleThread`, preserving held height,
  held-news release, and next-thread/Back landing. Retires the panel's `mountChrome`
  root and `tests/write_watch.js`'s `panelBodyKeyFlip`.
- **1d. Item 11 & Item 2's rest (Popovers and remaining chrome):** Move reactions and
  selection options onto kit `Popover`, remaining chrome surfaces (`drawing-*`,
  `region-capture`, `writing-beacon`, `surface-grip`, `floating.ts`, `dom/page-modes.ts`
  provider), and retire focus suppression counters (`dom/focus-layers.ts`, `dom/focus.ts`:
  `closing`, `landingLayer`, `deferredLanding`, `withoutFocusIn`, `withoutFocusEvents`)
  as their last callers leave, landing focus via the fold's close order or native dialog
  return. Keep `dom/layer-stack.ts` where native dialogs and authored shadow-root
  popovers need observation; keep `outside-keys.ts` (`relayedKeyboard`) while `partView`
  keeps its root. Verify Chromium + Firefox keyboard journeys locally before merge.
  - _Test first:_ A window resize places chrome in the same frame; badge and legend work
    stays near the viewport; margin bars follow their block as it scrolls.

_Gate 1:_ Once the serial proof lands, and again when Milestone 1 finishes, run the
zoomed-out review below; work continues unless it finds drift.

### Milestone 2 — Retire orphaned document-pass stages and boot glue

- **2a. Item 12 (Stage scheduler & orphaned glue):** Once Milestone 1 removes the last
  imperative callers of `documentStage` / `documentPass` (`application.ts:562`,
  `records/thread/presentation.ts:208`), retire the stage scheduler
  (`base/presentation.ts:222+`), `state/semantic-state.ts`'s stages and whole-page waits
  (keeping region attachment at `semantic-state.ts:88–89`),
  `readings/anchor-resolution.ts`'s `anchoringReady`,
  `host/state-application.ts`'s document-stage place hold, `dom/repaint.ts`,
  `readings/presentation.ts`'s orphaned waits, `afterDraw`/`afterScript` callers outside
  `partView`, and `browser/leaf.ts`'s imperative boot runners. Keep region and rendering
  completion (`base/presentation.ts:1–203`, `host/presentation-claims.ts:32–91` consumed
  by `host/widget-seat.ts:506–548`, `host/pending-tasks.ts`), root `ReadingPlace`, and
  an explicit owner for `records/leaf-root.ts:153–168`'s wait before authored scripts
  run. The `data-version` mark and `shift_watch` take the `Busy` report directly rather
  than reading `aria-busy` back off the DOM. Do not run a blanket `getService` sweep
  across runtime modules unrelated to these surfaces.
  - _Failure modes:_ Ordering races between revision arrival, lazy widget loading,
    anchor resolution, and `leaf page check --render` readiness (`pageReadiness`,
    `rendered`), or `shift_watch` regressions when a stage collapses.
- **2b. Remaining Item 13/14 glue:** Move version comparison (`features/version.ts`,
  `features/version-comparison.ts`, `panel/change-walk.ts`) onto one `Command.Service`
  (`mode: "switch"`) with fetches (including `dom/shadow.ts`) over `HttpClient`; move
  revision admission (`annotations/composing/engagement.ts`) onto `draftOf`/reply-draft
  atoms and `UserInputs.edited` so heartbeat rechecks and `whenNotTyping` retire; build
  the `Faults` queue in the runtime Layer (`base/effect-runtime.ts`) once `reportFault`
  has no non-Effect caller. Move `reading-regions.ts` listeners to a root provider, and
  retire `watchReadingContinuity` and `dom/reach.ts`'s `watchArrivals` once unused
  (`dom/scrolling.ts`'s `watchLayout` keeps its `watchOwner` release so any scrolled box
  is tracked without a view owning it).
  - _Test first:_ Views in holders without an `id`; each part of `lfCheckpoint` (line,
    open thread, reply at caret, focus, selection); words drawn from data name the
    snapshot they show across a keyed revision.
- **2c. Replace `records/views.ts`'s regex CSS selector matcher with native
  `Element.matches`:** `browser/registry.json:125` promises arbitrary CSS selectors for
  `views.members` (exercised by `.view` in `tests/runtime/package-readiness.test.mjs:27`),
  so keep the public registry schema intact. Delete `matchesSimpleSelector` and
  `matchesSourceSelector` in `records/views.ts:154–217` (64 lines) by evaluating
  `views.members` with native `Element.matches` during
  `readings/authored-tree.ts:263–277,321–338` and carrying membership into
  `records/views.ts:230–245` and `host/widget-seat.ts:386–387,864–876`, preserving live
  DOM matching and generated holders.

_Gate 2:_ Run the zoomed-out review when Milestone 2 finishes.

## Out of scope

- **Item 15 widget Mount rewrites (`packages/`).** Bundled widgets already run as
  `defineWidget` Effect UI components; leave working widget `Mount`s, refs, and local
  state alone unless a concrete user bug requires changing them.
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
- **Back and Forward Router migration** while blocked on `Effect-TS/effect#11899` (#9665).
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
  change can reach (fixing any new `!` or raised order before landing, per root
  `AGENTS.md`, "Responsiveness"), rely on Tend for routine PR review, and reserve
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
  harness judge the whole effort. Its
  brief holds the Goal above in full, the PRs merged since the last review with the
  owners each deleted and added, the ratchet counts then and now, and the open PRs. It
  leaves out the overview session's own account and verdicts. The reviewer answers:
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

## Completed items

- **1 (Composition root):** one root on `<body>` (#9300, #9318).
- **2 (Keyboard cutover):** reported `KeyScopeRows` fold, native modals, enrolled-root
  layer Mounts, keys heard on the document as Effect UI hears them (#9218, #9379,
  #9589, #9590, #9595, #9596, #9627, #9661).
- **3 (Previews):** Page Map, media viewer, kit `PreviewCard` and `Tooltip` (#9258, #9307).
- **4 (Page readings):** `PageWalk`, `withSource`, `Reactivity` keys (#9342, #9424).
- **5 (Thread outlets):** `records/thread/outlets.ts` (#9420).
- **6 (Partial — comment bar, refused reply, draft atom & editing sessions):** fresh
  comment bar (#9567), refused reply returning words ahead of subsequent typing
  (#9628), keyed draft atom (#9702), editing sessions (#9709).
- **7 (Focus & input counting):** `UserInputs` Layer, root node-focus preservation (#9427).
- **8 (Thread cards & forced-return contract):** one `ThreadCard`, held-news reducer,
  forced-return test and contract (#9470, #9535, #9669, #9675).
- **9 (Partial — inventory & marks):** `annotationInventory` (#9605), `CommentMarks`
  (#9657).
- **10 (Partial — tab title):** document root tab title (#9666).
- **11 (Partial chrome):** Design mode (#9604), key badges (#9606), block controls (#9614).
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
  `#11899`. Standalone-reproduced `Works around Effect:` entries go upstream in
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
