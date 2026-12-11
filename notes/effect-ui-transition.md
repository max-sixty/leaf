# Effect UI transition

This is the shared plan for moving Leaf's browser runtime and bundled packages onto
idiomatic Effect UI (Effect 4.2.1). The implementer builds from it and the watch reviews
each PR against it. `browser/AGENTS.md`, "Renderers", holds the rules a port meets and
the `Works around Effect:` ledger.

## Goal

Leaf becomes an ordinary Effect UI app, written as the guides in
`node_modules/effect/ai-docs/src/90_ui/` write the same job, with far fewer patches; a
patch that remains lives in its own module rather than running through the app. Faced
with a problem, ask how to make it idiomatic rather than how to patch it. Changes to
bundled widgets cost nothing toward this goal; whether the design works in Leaf is what
matters.

## Destination

The move is finished when:

- `uv run leaf-dev effect-census` reports nothing. Its inventory,
  `notes/effect-ui-census.tsv`, lists the owners and bridges of the old architecture it
  recognizes in `browser/runtime/`: roots an imperative owner mounts, imperative code that reads or
  follows atoms to drive a view, draw waits and focus repair, runtimes and scopes run by
  hand, document-pass stages, internal event buses, setter-wired services, listener sets,
  and the module state named in the generator's `named` list. The bundled-widgets item
  extends it to `packages/` when it starts.
- One Effect UI root draws each document, the authored `<body>` and Leaf's chrome as
  siblings under `<html>` (proof on branch `agent-a4e22811c44628da3`), and opening a
  surface adds no root. Each `<lf-age>`'s small root is the one exception.
- What stays imperative is the list under "Kept outside Effect UI", each boundary in a
  module of its own.

## How the work proceeds

- **The census measures progress.** CI regenerates it on every PR, from any session,
  refuses a PR that adds sites of an enforced class against its base, and prints growth
  in the reviewed classes for its reviewer. A PR that retires entries rewrites the
  inventory with `--write`, so its diff shows what it retired. A line count only screens for an old
  path kept beside a new one.
- **A transition PR moves one interaction whole**: the user's act, the state it changes
  and what it draws, all in Effect UI, retiring the census entries that decided it
  before. A view moved while its owner still decides what it draws retires nothing and
  doesn't land.
- **Tests are the behavior contract.** A port keeps the tests of the area it touches
  passing. Where a test asserts a mechanism the port removes rather than what the user
  gets, the PR rewrites it to the outcome and names the behavior in its commit
  (`AGENTS.md`, "Stage"). Known cases: `contributionEntries()` in
  `tests/runtime/effect-widget.test.mjs`, the `invalidateDom` count in
  `project-data.test.mjs`, and `claimedThreadsAtom` in `thread-surfaces.test.mjs`. An
  item's _Test first_ names a guarantee no test checks yet; its PR adds the test before
  changing the code.
- **The implementer chooses the form** from the guides and builds the first unblocked
  item without sending a plan. It asks the watch first only to claim that Effect UI can't do
  something, with a source line or a probe, or when an item needs a trade-off a user
  would see.
- **The watch reviews each transition PR** for the entries it retires, ownership moved
  rather than removed (a rename, or a registry relocated where the census can't see
  it), changed tests, and idiom against the guides, and sends findings with file and
  line and an order: before merge or follow-up. The implementer opens a transition PR as
  a draft, which GitHub won't merge, tells the watch, and marks it ready once the watch
  has cleared its head. Before pushing to a ready PR it converts it back to draft
  (`gh pr ready --undo`), and marks it ready again once the watch clears the new head;
  Tend pushes no fixes to another author's PR. A PR from
  any session that edits the census's `KEPT` or `named` lists, or whose inventory diff
  retires entries, says for each whether the code was deleted or only reclassified.
- **The maintainer decides** trade-offs a user would see, on the watch's page.
- **This file changes** when an item finishes (delete it), the order changes or a
  decision is made. The watch lands each maintainer decision here the day it is made, in
  a PR of its own ahead of its other work, so both implementers build from it. It holds
  no inventories, since the census does. Before the destination is declared, a fresh
  read-only session audits what ships, following the entry points through
  `browser/runtime/`, `browser/widgets/`, `packages/` and `build/vendor.mjs` and the
  `Works around Effect:` ledger, given only the Goal and Destination.

## Kept outside Effect UI

Each boundary covers only the operations it names and stays until the platform or Effect
UI meets its requirement. The rest of each module it names moves with the item that
moves its owner. The census's `KEPT` list exempts a boundary only where the census would
otherwise count it.

- **The failed-load path and the earliest input** (`prepaint.ts`, `bootstrap.ts`,
  `base/document-inputs.ts`): when the entry module fails to load, the page still shows,
  with a failure notice, and keeps the words typed into it; input before the root draws
  is kept for it. The running app's code that rides in these scripts (keyboard
  predicates, restoring controls, the general store, root styling) moves with the
  composition root.
- **Raw-event capture, blocking a default and measuring before a change** in a
  gesture's input task (`dom/press.ts`, `dom/scrolling.ts`, `dom/motion.ts`,
  `dom/geometry.ts`): an event's path through shadow trees is gone once its handler
  returns, and a measurement after a change can't recover the layout before it. Their
  observers, frame loops and animation cleanup belong in their owners' Mounts, Commands
  (`effect/src/ui/html/HtmlCommand.ts`) and frame Subscriptions
  (`HtmlSubscription.ts`).
- **The `showModal`/`showPopover` wrappers** (`dom/layer-stack.ts`, the two wrappers
  only), for modals and popovers Leaf didn't open: a key pressed in a modal inside a
  closed shadow tree reaches the document with no sign of the modal, so a page shortcut
  would act behind it. A modal that markup opens (`command="show-modal"`) inside a closed
  shadow tree is still missed. The rest of the layer stack moves with the `?` reference.
- **Copy and screen-reader words for content Leaf didn't draw** (`records/code-copy.ts`
  `watchArrivals`, `records/native-content.ts` `watchQuietWords`): each of Leaf's views
  draws its own Copy control and spoken words, and the page-wide observers stay for the
  `pre > code`, `data-lf-copy` and `data-lf-quiet` that page scripts and third-party
  widgets add.
- **Shadow `::part` repair** (`dom/css-anchors.ts` `keepParts`), watching only the
  elements Leaf named: when a widget rewrites the `part` of an element chrome is anchored
  to, Leaf puts the name back before paint. A widget that replaces the element loses the
  anchor.

## Order

Each item moves the interactions named and retires the census entries in the modules
named. Items marked _parallel_ depend on nothing before them but the one root, and run
in the second implementer's session, Markdown as data first.

1. **One root.** Land the proof: the root over `<html>` draws `<body>` and `.lf-chrome`,
   and About this page draws as its lazy child. It retires the page tree's own mount and
   `replaceChildren`, the body special case in `features/version.ts`, both
   `document.body.after(chromeRoot)` calls, and About's root and its open handoff. The
   imperative `chromeRoot` rides inside the drawn chrome through `Adopt` until each
   surface moves. About's dialog opens with `h.dialog.modal(open)` so its Stories see
   it.
2. **Composition root.** #9076 moved `mounted()`, the presentation-failure setter and
   three buses. Every owner the runtime still builds at import or runs by hand becomes
   a Layer the one root provides (`Component.provide`), and background work runs in
   Effect scopes: `base/effect-runtime.ts`, `readings/effect-root.ts`
   (`documentContexts`), `state/context.ts`, `state/registry.ts`, `state/presence.ts`,
   `transport/`, the background owners in `host/`, and the running app's code in the
   boot scripts (see "Kept outside Effect UI"). `FetchHttpClient` passes a
   provided `RequestInit` such as `keepalive: true` to `fetch`
   (`effect/src/http/FetchHttpClient.ts:120-142`), and a probe delivered a `pagehide`
   draft that way in Chromium and Firefox, so delivery moves too. _Test first:_ a
   gesture's Commands run in the task that handles it. _Guides:_
   `01_basics/10_entry-module.ts`, `02_composition/20_providing-layers.ts`.
3. **The `?` key reference, whole**: open it, Tab within it, dismiss a preview, Escape,
   and focus returns to where it was opened. `?` lists only what works where it was
   pressed (the maintainer's pick): help opened outside a scope omits its commands, and
   opened inside it lists them. Tests that assert the old listing, such as a closed
   palette's shortcuts (`tests/browser/navigation/test_command_reference.py`) or Resolve
   listed before focus enters a thread (`test_threads.py`), change to that outcome.
   Retires `CommandReference`'s root and props and commit path, and moves the layer
   stack (`dom/layer-stack.ts`, `dom/focus-layers.ts`) and keyboard scopes
   (`dom/keyboard/scopes.ts`, `register.ts`, `control-keys.ts`) into state the
   reference reads; each of their old paths retires with its last caller. Chrome,
   widgets and the shared controls of the UI kit that follows this item declare their
   keys through the same scopes. Fan out to other dialogs only once this works.
   _Guides:_ `05_state/30_popups-and-modals.ts`, `07_browser/20_document-events.ts`.
4. **Page Map, media viewer and previews**, on the `?` reference's form
   (`panel/page-map-dialog.ts`, `records/media.ts`, `annotations/preview.ts`,
   `preview-face.ts`). Only the previews wait on the preview-trigger decision.
5. **Readings the thread surfaces need**: `state/kept.ts` and its callers' caches,
   `readings/passages.ts`, `anchor-placement.ts`'s settle-on-read, the `invalidation()`
   counters and `documentChangesAtom`. A redraw costs work in proportion to what
   changed.
6. **Where a thread is drawn.** The maintainer chose the thread order: this item, then
   editing, then held news and focus, then the card, each landing alone. A thread opens
   where the user chose or Leaf forces, and which outlet draws it is state one owner
   holds. Retires `records/thread/surfaces.ts`' claims, `threads.ts` `primaryHosts`,
   `destination.ts`'s one-shot reads, and the panel's nomination round trip. A widget
   declares which outlet offers a thread (the maintainer approved that package change);
   the reference design is branch `proof-diff-direct-thread-cards`. _Guides:_
   `05_state/40_shared-state.ts`.
7. **Editing session.** The comment box, like replies, draws fresh on each surface and
   is restored from the last (the maintainer's pick); words, caret, undo and the next
   keystroke survive a move. Retires `annotations/composing/input.ts`, `selection.ts`'s
   import-time composer, `surface.ts`'s hand moves, `drafts.ts`' listener tables and
   `message-edit.ts`'s copies of editor state. Tests that assert the same element or zero
   blurs across a surface move change to words, caret and undo; the same assertions
   during an ordinary poll, where nothing moves, stay. _Test first:_ a move during an
   input-method conversion leaves the composed text in the new field exactly once; a
   failed save that outlives its editor keeps retrying and keeps the unload prompt and
   the `pagehide` resend; a refused Send returns its words without displacing the next
   draft; Tab into an empty reply is told from Tab within it.
8. **Held news and focus handoff.** A completion moves the user only if they made no
   newer input and still stand where it started; held news isn't released by a focus
   Leaf merely restores. Retires `held-news.ts`'s release race, `keepAcross`, `holdFocus`,
   `SeatFlush` and `dom/focus.ts`'s reader sets and suppression counters.
   `retainUserIntent` returns a predicate a completion checks (`dom/user-intent.ts:55`).
   _Test first:_ held news survives an incidental focus return; `handoff`,
   `restrictUserIntent` and history's per-entry input counts.
9. **Thread cards.** Moving a thread between a widget's outlet, the margin and the panel
   moves one child within the root. Retires `inline.ts`' splices and rescue,
   `ThreadView`, `ThreadCardView`'s root, `ResolvedThreads`, the card and reply handles,
   and the thread's document-pass stage. _Test first:_ a seat's Resolved disclosure opens
   for a resolved thread. _Guides:_ `02_composition/50_bound-children.ts`.
10. **Margin rail, anchor marks and contribution controls**, after their inputs
    (`annotation-overlay/margin-*.ts`, `features/annotation-inventory.ts`,
    `anchor-paint.ts`, `anchor-controls.ts`, `anchor-note-view.ts`,
    `features/contribution-controls.ts`, `inline-contributions.ts`). Comment highlights
    paint from a Mount, as `lf-suggestion`'s and `lf-text-document`'s already do; a probe
    painted, moved and removed one that way in three engines. _Test first:_ More's
    `aria-controls` names a labelled group; marks on shadow hosts; a contribution control
    inside a message.
11. **Floating panel and status** (`panel/floating-panel.ts`, `panel/*-controller.ts`,
    `panel-state.ts`, `page-status.ts`, `transport/notifications.ts`). A click that
    continues a run presses no control the panel drew since the run began.
12. **Remaining chrome surfaces**: drawing (`annotations/composing/drawing-*.ts`,
    `region-selector.ts`), the design legend, beacon and grip, block controls
    (`records/block-controls.ts`, `code-copy.ts`, `heading-links.ts`), margin bars,
    the version picker, floating placement (`annotation-overlay/floating.ts`,
    `preview-placement.ts`, `panel/page-geometry.ts`'s injected callbacks), and key
    badges, Go-to and search (`readings/key-badges/hints.ts`, `go-to-sequence.ts`,
    `annotations/composing/target-picker.ts`), with search highlights painted from a
    Mount. _Test first:_ a window resize places chrome in the same frame;
    badge and legend work stays near the window; bars follow their block as it scrolls.
13. **Document scheduler**, each stage retired with its last consumer:
    `base/presentation.ts`, `state/semantic-state.ts`'s stages and whole-page waits,
    `dom/repaint.ts`, `readings/presentation.ts`, `afterDraw`, `afterScript`, and
    `host/widget-seat.ts`'s readiness owners, with `leaf page check --render` taking the
    two-look capture the maintainer chose (10 Dec): capture once the tree has drawn
    and no widget holds its presentation open, look again a frame later, and say a
    finding may describe an unfinished draw when anything changed. The frame and resize
    counting and `holdRendering` go. A
    whole-page wait whose removal would change what the user sees goes to the maintainer
    with a before and after. _Test first:_ startup's landing waits for late geometry.
14. **History, views and the thread address** (`records/history.ts`,
    `records/thread/address.ts`, `records/views.ts`, `base/view-reveals.ts`). _Waits on_
    the Back-after-reload decision. _Test first:_ views in holders without an `id`.
15. _Parallel:_ **Registrations from Mounts and scroll reach**: the `watchArrivals`,
    `watchOwner` and `frameFor` callers outside the copy-and-quiet boundary,
    `readings/bounds.ts`, `readings/reading-regions.ts`, `dom/reach.ts`'s marks, and
    `makeSeatLayer`'s `let bound`, and `records/widget-loader.ts`'s `dressCode(scope)` after
    head scripts. _Test first:_ code blocks a head script creates are dressed before
    presentation; words drawn from data name the snapshot they show across a keyed
    revision. _Guides:_ `07_browser/10_mounts.ts`.
16. _Parallel:_ **Markdown as data** (`lib/markdown.ts` `paintMarkdown`). _Guides:_
    `09_server/30_markdown.ts`.
17. _Parallel:_ **Bundled widgets and `lf-suggestion`**: imperative DOM, read-back of
    drawn DOM, impure `init` and `view`, module tables and stateful Mounts in
    `packages/` and `browser/widgets/lf-suggestion.ts`, and the widget-to-Leaf channels
    that copy functions onto hosts. _Waits on_ the decision on who draws a widget's
    `<tag>` for the host-behavior part. _Test first:_ `lf-page-interface` fires at startup,
    on a page with no widget too; a comment on a datum whose key a revision reuses or
    makes ambiguous stays detached.
18. _Parallel:_ **Page scripts' scrolls without wrappers.** The maintainer chose (10 Dec)
    to stop wrapping page scripts' scroll calls in `dom/arrivals.ts`; when a script
    scrolls inside an animation frame, the edge cue shows a frame late. First PageUp
    reads the scroll offset at keydown, so a log a script just scrolled doesn't jump back
    in Firefox, and Go-to listens to the shadow scroller its slotted links scroll in.
    _Test first:_ both of those.
19. _Parallel:_ **No lifecycle replay.** The maintainer chose (10 Dec) to stop replaying
    `DOMContentLoaded` and `load` to authored scripts (`records/leaf-root.ts`
    `runHeadScripts`); a script checks `document.readyState`, as on any page, and
    `skills/leaf/references/page-behavior.md` says so.
20. _Parallel:_ **`<lf-age>` as an Effect UI element** (`age.ts`), published with
    `BrowserHost.defineElement` (`07_browser/60_publishing-web-components.ts`), so it
    upgrades in any template and shadow tree. Each age is a small root of its own, the
    one exception to one root per document.
21. **Frame pass and testing idioms**, last: `lib/frame-pass.ts`, packages' `nextRender`
    and `sizeObserver`, `js_lint.py`'s refusal of raw `requestAnimationFrame` and
    `ResizeObserver`, and tests that stub frames,
    timers or `Date.now` where `HtmlScene` and `TestClock` serve. _Test first:_ an
    endless animation never holds inspection open.

## Open maintainer decisions

- **Who draws a widget's `<tag>`** (blocks the host-behavior part of bundled widgets):
  `Seat` draws it, so packages climb with `.closest("lf-…")` and attach host listeners.
  `Seat` could relay host events and take host attributes as reports, or the component
  could draw its own root; both change the package interface.
- **Previews only on declared triggers** (blocks previews): the kit's `Tooltip` would
  own hover, focus, dismissal and placement; touch-hold and range previews would go, and
  an authored `title` would show the browser's tooltip.
- **Back after a full reload** (blocks history and views): restoring only the route,
  drafts, component state and browser scroll would drop `records/history.ts`'s
  reconstruction of the reading place, selection, caret and panel row.
- **Deferred:** whether the published site emits pre-JS static HTML for `docs/` and
  `leaf.page` (`dev/leaf_dev/commands/site/_build.py`).

## Upstream Effect defects

Tracked: `Effect-TS/effect#11584`, `#11759`, `#11760`; standalone-reproduced ledger
entries go out in maintainer-approved batches (`browser/AGENTS.md`, "Renderers").
Unverified candidates: a deeper Effect Atom reading a stale parent in a diamond
(4.2.x), and `HtmlSubscription.keySequences` giving two nested components' key to the
inner one whichever had focus.
