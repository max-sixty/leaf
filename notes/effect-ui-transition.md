# Effect UI transition

This is the shared plan for moving Leaf's browser runtime and bundled packages onto
idiomatic Effect UI (Effect 4.2.1). Builders build from it and the watch reviews each PR
against it. `browser/AGENTS.md`, "Renderers", holds the rules a port meets and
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
  recognizes in the runtime (`browser/runtime/` and `browser/leaf.ts`): roots an
  imperative owner mounts, imperative code that reads or follows atoms to drive a view,
  draw waits and focus repair, runtimes and scopes run by hand, document-pass stages,
  internal event buses, setter-wired services, listener sets, lookups into the document
  context, module state and stateful classes, and the owners named in the generator's
  `named` list, and the same in the bundled widgets in `packages/`. A form this plan
  names as the end state is not old architecture: the census lists it apart, and the
  move ends with nothing else listed (item 15, step F).
- One Effect UI root, mounted on the `<body>` the browser parsed, draws each document,
  with Leaf's chrome as the body's last child, and opening a surface adds no root. Each `<lf-age>`'s small root
  is the one exception.
- What stays outside the app is what "Before the entry module can run" lists.
- Each decision a user sees has one owner, and each edge adapter and vendor patch left
  names its consumer and reason. The census is the inventory, not this test: its DOM
  classes read only widget modules, and run over the runtime they find 1,292 DOM reads
  and 1,026 DOM writes (11 Dec).

## The ideal

Leaf as the guides alone would build it. Each item moves toward it, and none builds a
form it would have to take apart.

- **The server's reading** is one `Query.StreamService` folding what the server sends.
  Components list it in `queries`, and no Model or atom holds a copy: an atom can't
  read a query, so what a reader derives from the reading, such as threads or
  obligations, is a fold of the reading's value.
- **A gesture** is a `Command.Service` whose `optimistic` patch is live from issue
  (`04_data/30_stream-writes.ts`). Its run ends at the POST's answer or at a reading that
  holds its receipt, whichever comes first, and a refusal is a declared failure, so the
  patch drops as the refusal arrives. The patch leaves a reading that already holds its
  receipt alone, so an appended reply draws once. Leaf's readings are whole snapshots in
  one order, so the stream keeps the newest and drops an older one that arrives late,
  which takes the place of the guide's version overlay. Gestures run from a provider
  hosted on the root, since a run dies with the instance that issued it, and one
  document-owned Command in `mode: "queue"` keeps writes from different widgets in
  order.
- **The authored page** is data one view draws; each widget tag is a `Component.lazy`
  child that draws its own `<tag>`, and each view draws its own Copy controls and spoken
  prefixes.
- **App-wide state** lives in providers hosted on the root. Components read it with
  `reads`, change it with `$.send`, and report to it with `collects`, such as the key
  rows in force and which surfaces are open.
- **Threads**: each surface that seats threads binds its own cards with
  `Component.childMany`, keyed by thread, since Effect UI places a bound child only in
  its binder's own view. What a move between surfaces keeps lives in atoms keyed by
  thread in the document's registry.
- **Keys, focus and layers**: each place reports the commands it offers to a provider on
  the root, one fold of the reports picks the command each key runs, and a child of the
  provider subscribes to those keys with `keySequences`. Components take `focusin` and
  `focusout` payloads and move focus with `HtmlCommand.focus`. Native modal dialogs
  (`h.dialog.modal(open)`) and the kit's `Popover`, `Tooltip` and `PreviewCard` run
  Leaf's layers, one Mount on each root Leaf enrolls hears the page's own, and Escape
  and a platform close request ask for the same next step.
- **Browser APIs** run in Mounts on the component's own nodes. A native listener there
  reads what expires with its event, such as the composed path, as the kit's
  `Dismissal` does (`effect/src/ui/kit/Dismissal.ts:190-250`). `Renderer.onFlush` reads
  a box before and after a draw (`effect/src/ui/Renderer.ts:756-813`), since
  `HtmlCommand.measure` reads it only once the issuing update has drawn. History uses
  the Router's `restore`.
- **The user's place across a change from outside the tab** is held at the root, never
  per view: one Subscription on the document root holds it around each Effect UI flush
  from a reading's adoption to the frame it draws in (`readings/user-place.ts`,
  `ReadingPlace`), so every view a reading redraws, and every flush its views' Mounts
  start, keeps what the user reads, points at or types into without a hold of its own.
  A scroll or focus the change itself chooses stands.
- **Props, Models and messages are Schema data**, never callbacks or elements, so the
  message log replays, `Story.fromLog` works and history restores Models.
- **Leaf serves what its views draw, and keeps the custom-element promise** (the
  maintainer, 12 Dec): each view draws its own extras, a page script that writes code
  calls `dressCode` itself, and a producer keeps the `part` tokens it accepts. Two
  browser adapters stay, each in a Mount or Layer of its own: one Mount per root Leaf
  enrolls hears the page's own layers, since their events stay in their own tree, and a
  root Layer waits on the drawing a producer outside the tree announces with
  `pending-task`, before any Mount could run.
- **At the edges** stay the code that runs before the entry module ("Before the entry
  module can run") and the vendor patches.

## How the work proceeds

- **The census measures progress.** CI regenerates it on every PR, from any session,
  refuses a PR that adds sites of an enforced class against its base, and prints growth
  in the reviewed classes for its reviewer. A PR that retires entries rewrites the
  inventory with `--write`, so its diff shows what it retired. A line count only screens for an old
  path kept beside a new one.
- **An empty census isn't the destination by itself.** It doesn't see a function's own
  state outside a Mount, such as a factory's `let` its handlers change, unless its
  `named` list names it, and its growth check compares net totals per class, so a new
  site can offset a retired one (`effect_census.py`'s header says why). So a PR that retires
  entries also traces one gesture from entry through state to draw, and the watch
  checks the trace.
- **A transition PR moves one interaction whole**: the user's act, the state it changes
  and what it draws, all in Effect UI, retiring the census entries that decided it
  before. A view moved while its owner still decides what it draws retires nothing and
  doesn't land. The owners it moves read their services with `yield*` rather than
  `getService`, and their configuration from `DocumentConfig` rather than
  `state/context.ts`'s module constants; those bridges, and `state/registry.ts`'s module
  copy of the registry, go with their last caller.
- **Tests are the behavior contract.** A port keeps the tests of the area it touches
  passing. Where a test asserts a mechanism the port removes rather than what the user
  gets, the PR rewrites it to the outcome and names the behavior in its commit
  (`AGENTS.md`, "Stage"). Known cases: `contributionEntries()` in
  `tests/runtime/effect-widget.test.mjs`, the `invalidateDom` count in
  `project-data.test.mjs`, and `claimedThreadsAtom` in `thread-surfaces.test.mjs`. An
  item's _Test first_ names a guarantee no test checks yet; its PR adds the test before
  changing the code.
- **The builder chooses the form** from the guides and builds the first unblocked
  item without sending a plan. It asks the watch first only to claim that Effect UI can't do
  something, with a source line or a probe, or when an item needs a trade-off a user
  would see.
- **The watch reviews each transition PR** for the entries it retires, ownership moved
  rather than removed (a rename, or a registry relocated where the census can't see
  it), changed tests, and idiom against the guides, and sends findings with file and
  line and an order: before merge or follow-up. A finding holds the merge only for
  what a user meets in ordinary use; a rarer fault gets a line, and a cut no user would
  notice goes in before landing. A recheck asks only whether each fix does what its
  finding asked and whether it broke something (the maintainer, 11 Dec). The builder opens a transition PR as
  a draft, which GitHub won't merge, tells the watch, and marks it ready once the watch
  has cleared its head. Before pushing to a ready PR it converts it back to draft
  (`gh pr ready --undo`), and marks it ready again once the watch clears the new head;
  Tend pushes no fixes to another author's PR. A PR from
  any session that edits the census's `KEPT` or `named` lists, or whose inventory diff
  retires entries, says for each whether the code was deleted or only reclassified.
- **The maintainer decides** trade-offs a user would see, on the watch's page. Each
  choice put to the maintainer starts from the most idiomatic Effect UI form and says
  what stands between Leaf and it, telling Effect UI's own limits (cited at the source
  line, or probed) apart from Leaf's choices (an earlier pick, a rule, a guarantee),
  with what dropping each would cost a user.
- **This file changes** when an item finishes (its entry shrinks to one line naming
  where its contract now lives, so the numbers other text cites stay put), the order
  changes, a decision is made, or the way the work runs changes. The watch lands each
  such change here the day it is made, in a PR of its own ahead of its other work, so
  every session building from it does. It
  holds no inventories, since the census does. Before the destination is declared, a fresh
  read-only session audits what ships, following the entry points through
  `browser/runtime/`, `browser/widgets/`, `packages/` and `build/vendor.mjs` and the
  `Works around Effect:` ledger, given only the Goal and Destination.

## Before the entry module can run

Only code that must work when the entry module fails to load stays outside the app
(`prepaint.ts`, `bootstrap.ts`), since a module graph that fails to load can't report its
own failure. Each piece names what a reader would lose without it:

- **Readable failed content.** Delivery reveals the authored content, locked, with a
  failure notice and Reload; without it the reader of a failed page meets an empty body.
  Readers can follow links, open disclosures and select text. Fields stay disabled until
  a reload starts the page, since words typed there would vanish on recovery.
- **Recovery.** Once a server that can start the page answers, the page reloads itself,
  marked, since WebKit keeps an entry whose dependency failed to load failed for the
  document's life. Prepaint's own listener for whether the reader acted on the failed
  page keeps a reading place they have since left from winning on that reload.
- **Words carried across a failed reload.** The failed page shows the words the reload
  before it carried, for the reader to copy, and passes them on (`skills/leaf/SOUL.md`).
  That takes one checkpoint the reload reads, not a general store: the Navigation API's
  entry state carried the words through two failed loads in Chromium, Firefox and WebKit
  with `sessionStorage` blocked. Prepaint's storage factory and a sample's memory
  emulation go once the checkpoint replaces them, after checking the Router's renames,
  since Effect's Router writes `history.state`.
- **A sample's handshake.** A sample's host can't see into its frame, so bootstrap
  connects the port and sends a startup failure, which the host would otherwise wait on
  forever. That failure includes an entry module that fails to load, which prepaint
  reports as `lf-startup-fault`.
- **First-paint marks.** `data-lf-interactive` keeps startup styling and holds back
  transitions until the root draws, and `data-lf-sample-connecting` hides a sample until
  its settings apply. `data-lf-live`, which reserves the chrome's space, moves from
  bootstrap to delivery, which knows whether the page is live (item 20 A).
- **Which faults are the page's.** `window.lfDocumentLifetime` holds back a fault that a
  navigation away caused until the document is known to have stayed, for the failed
  page's reports and the running app's (`transport/layer-client.ts`) alike, so it is the
  one adapter both halves read.

_Ends:_ delivering readable HTML directly retires the reveal, though not the failure
report or recovery. The census's `KEPT` list exempts only the state this code reads.

## Order

Each item moves the interactions named and retires the census entries in the modules
named. The watch session builds each item through subagents, each in a worktree and
draft PR of its own and briefed with its item. A fresh reviewer in another harness
reviews each head that moves a contract between owners before the watch clears it,
since the watch also briefs the builder; the watch reads a smaller head itself, and Tend
reviews every head. The watch passes findings back and merges. Items marked
_parallel_ depend on nothing before them, and an item marked _after_ waits for the items
it names; the others run in order where each sets patterns the next copies. Two items run
at once where neither changes what the other's change relies on, such as how keys and the
panel reach a thread; a conflict that only touches the same lines is no bar (the
maintainer, 12 Dec).

1. **Composition root.** Done: one root on the parsed `<body>` draws the page and
   Leaf's chrome (`document-root.ts`), on the document's registry, scheduler and logger
   (`base/effect-runtime.ts`). Its remaining bridges leave with the items below.
2. **The keyboard, whole.** The `?` reference is done: the document root draws one keyed
   reference per opening, listing only what works where it was pressed (the maintainer's
   pick). The rest of the keyboard moves in one cutover of its state and every reader of
   it, after item 3's previews, whose modules it shares, the chrome's move into
   `<body>` (item 1), and item 8, whose thread cards report the thread's commands from
   their own state. The form below held on one journey through the real page in
   Chromium, Firefox and WebKit (branch `effect-ui-keyboard-proof`): a reply box, its
   thread, `?`, Escape or a platform close, and a tab strip outside Effect UI.

   _The form._ A place that offers commands, such as a thread, the panel or the page,
   reports them from its own state through `reads`. Each is data: its keys, its title,
   whether it can run now, and the address of the owner that runs it, never a callback
   or an element. A provider on the root folds the reports, from the place the reader is
   in outward, into the one command each key runs and the one step Escape takes next. A
   command that can't run now still keeps its key from the places around it.

   Where the reader is comes from Leaf's focus owner and one climb through the drawn
   ancestors' scope names: Effect UI collects reports in no stated order, and a thread
   drawn in a card stands elsewhere than the component that declares it. Only the places
   the reader is in report, and the few that answer from outside them: an open surface,
   the page, and a question whose keys work from the thread around it. So moving focus
   doesn't redraw every thread.

   A child subscribes to the folded keys with `HtmlKeyboard.shortcuts`, since
   `subscriptions` receives no `reads`. A press is a shared value apart from the
   reading, or each focus move would send the last press again. It returns to the owner
   through `reads.onChange`; the owner checks that it still offers the command and runs
   the same message as the control's click. `?`, tooltips, key badges, announcements and
   `aria-keyshortcuts` draw from the same result, so a control shows only a key that
   runs it. A tooltip reads its keys from the old register today (`TooltipReading` in
   `document-root.ts`, through `controlKeys` and `reachingNow`), and the cutover gives
   it the folded result instead. `?` keeps the result as it stood at opening, and the
   owner checks a command picked there too. The platform's close request asks for the
   same step as Escape, so the kit's `Dismissal` never picks an order of its own. Go-to
   keeps a Model of its own and its current rows, since a timed key sequence would
   change how it works.

   Leaf supplies Effect UI's `GlobalEvents`, which decides when Leaf hears a key. The
   focused control and the elements around it handle it first, then Leaf, then the
   page's listeners on the document and window, and one taker ends it. `<body>` holds
   Leaf's chrome, so for a key pressed there the source listens on the chrome. A field
   hands the shared keys on to the same listener once its editor has had them, since a
   field that answered Escape itself would be a second close order. Leaf's last Escape,
   which lets go of a control of the page's, waits until the page's listeners have had
   the key, so a popup open on that control closes first.

   A command whose availability can be read only from drawn elements gets it from the
   state that draws them: a thread's resolve, reopen, move, copy, reply and reactions
   from what draws their buttons, the margin cards' Tab order from their placement, and
   `comment.create` over a chart from the one target its badge, title and action share.

   _The cutover_ moves the state, every reader and every declaration together, in one
   pull request, the close order included, and deletes `dom/keyboard/register.ts`,
   `dispatch.ts`, `scopes.ts`, `control-keys.ts` and `close-requests.ts`, with the
   keyboard's part of `dom/layer-stack.ts` and `dom/focus-layers.ts`. Leaf's own
   dialogs (`?`, the Page Map, the image viewer and About) are native modals drawn with
   `h.dialog.modal(open)`, the guide's form where the browser owns modality, and its
   popovers become the kit's `Popover`. The kit's `Dialog` is a manual popover, which
   every engine makes inert while a page's own modal is open, so a dialog drawn with it
   couldn't be used over one. The kit's `Popover`, `Tooltip` and `PreviewCard` are
   manual popovers too and share that limit, as all of Leaf's chrome outside a page's
   open modal does; no page in the corpus opens one. One Mount on each root, the document's and
   each shadow root Leaf enrolls, hears the page's own layers and reports them to the
   same provider, and `dom/layer-stack.ts`'s `showModal` and `showPopover` wrappers go
   (the maintainer's 12 Dec choice). The old register's
   declarations never feed the new fold: their closures would be read ahead of a press
   and looked up again at it, and the two readings can differ. An owner still outside
   Effect UI, a widget's imperative code included, declares through one scoped adapter
   that carries its commands in and a press back out, and decides nothing. Each such
   owner drops the adapter with the item that moves it. A part of the chrome on a root
   of its own passes its reports and presses through one relay on that root, until the
   item that moves the part has the document root draw it (items 5, 6, 8, 9 and 10).
   The cutover also takes `panel/page-keys/touch-controls.ts`, which reads the register
   it deletes; the menu rows it fills (`base/page-controls.ts`) move with item 10.
   `page-keys/page.ts`, `panel/navigation.ts`,
   `panel/queue-walk.ts`, `records/undo.ts` and the image opener have no later item, so
   they move here, after the cutover.

   _Stop and return to the maintainer_ if the cutover needs a second place that decides
   which command wins, a table of callbacks read at a press, every thread reporting on
   each focus move, or a second order for what closes next. Each would rebuild the
   register this item removes.

   Each dialog the root draws belongs to the place it opened on: a committed move
   elsewhere ends the opening and the destination owns focus. Until the opening place's
   commands are state, each dialog hears that move itself (`records/dialog-opening.ts`).
   _Guides:_ `05_state/10_who-owns-the-state.ts`, `05_state/30_popups-and-modals.ts`,
   `07_browser/20_document-events.ts`.

3. **Previews** are done. The root draws the Page Map and the media viewer, one dialog
   per opening (`panel/page-map-dialog.ts` and `records/media.ts`, and
   `records/dialog-opening.ts` for what the dialogs share), and the card a link into the
   page or commented words open (`annotations/previews.ts`, the kit's `PreviewCard`). The
   view that draws a control draws the kit's `Tooltip` on it, and a widget's view places
   the same face at a part of its drawing (`lib/tooltip.ts`). A button still built by
   hand says its words in a `title`; items 5 to 11 replace each with the tooltip as its
   surface moves into a view.
4. **Readings the thread surfaces need.** Done: `readings/passages.ts`'s header and
   `PageWalk` hold the contract, and each drawn element names the Source it was drawn
   from (`withSource`, `readings/authored-tree.ts`). What the authored
   page and the widgets' data settle is a fold of the page's source, and the walk tells
   each reader what changed at what it read. A reading follows what it read by key
   through the document's `Reactivity` (`base/state-atom.ts`, `followKeys` and
   `invalidateKeys`). Each `invalidation()` counter left goes with the item that moves
   its owner, onto those keys or into a component's own state.

5. **Where a thread is drawn.** Done: `records/thread/outlets.ts`'s header holds the
   contract.
6. **Editing session**, _after_ item 8, whose replies it copies. The comment box can
   change surface while the user types, between its floating place and a widget's
   outlet. Each surface draws a fresh box (the maintainer, 13 Dec), since Effect UI
   places a node only in the view that draws it and a widget draws its own outlet. The
   comment's editor state and undo history live in an atom keyed by the comment, which
   the new box adopts and focuses as item 8's replies do. Text an input method is
   composing during a move stays as typed, and the user converts it again. The item
   retires `annotations/composing/input.ts`, `selection.ts`'s import-time composer,
   `surface.ts`'s hand moves (`composition.seat` and `restore`, the seat-unmount
   rescue), `markTransferring`, `drafts.ts`' listener tables and `message-edit.ts`'s
   copies of editor state. The same-element and zero-blur tests stay. _Test first:_ a
   move keeps the words, caret and undo history and leaves focus in the new box; a
   failed save that outlives its editor keeps retrying and keeps the unload prompt and
   the `pagehide` resend; a refused Send returns its words without displacing the next
   draft; Tab into an empty reply is told from Tab within it.
7. **Held news and focus handoff.** Done: the user stays on every node a draw keeps, as
   Effect UI keeps them (`readings/effect-root.ts`'s header), and a completion compares
   the input count the root's input Layer keeps (`dom/user-inputs.ts`). A widget whose
   draw removes the focused row hands the user on from its own code where it needs to,
   as `lf-diff` does. What remains goes with the items that move its owners: an
   imperative owner's `keep` and `holdFocus` with that owner, and `dom/focus.ts`'s
   state with its last user. Its reader sets empty as items 8 to 11 and 13 move their
   readers into components, its suppression counters go with item 2's rest
   (`dom/focus-layers.ts`), and its placement generation with the last owner's
   `holdFocus`. Showing held news stays a release its imperative callers await until
   item 8.
8. **Thread cards.** Seats and the margin card are done: a widget's outlet binds a
   `ThreadCard` for each thread it seats (`Component.childMany`), the margin card draws
   one for its thread, and what a move between surfaces keeps lives in atoms keyed by
   thread in the document's registry, which every root reads (`records/thread/card.ts`'s
   header). The panel's whole-thread part (`records/thread/primary-reader.ts`) is the
   next step, in a PR of its own: it still draws through `ThreadView`
   (`thread-card.ts`), which shares the answer's fit, New reply and the arrival unfold
   with the card (`records/thread/answers.ts`). Drawing `ThreadCard` there needs the
   card to take its head drawn apart (`drawThreadHead`), its reply placed apart
   (`reply.outlet`), the quote outlet, `landing` and `answersAtOnce`, and a scroller
   the panel's outlet gives rather than its transcript. It retires `ThreadView` and the
   root it mounts, `HeldNews` with `#shown`, its resolvers and the release race,
   `ViewOutlets.scroller`, the `CardOutlets` fields nothing reads (`line`,
   `endNewsMoves`, `standsAtEnd`, `onStep`, `onOpenInPanel`, `onDismiss`, `region`), and
   the attributes answers.ts writes on nodes `ThreadMessages` draws (`data-lf-awaits`,
   `data-lf-append-tail`), which the transcript draws instead. That step also moves
   two decisions still local to a card: the card's Mount decides what the card shows
   (`decide()` builds the whole next reading, held news and notice, and captures a
   live node in the notice's `open`; `Decided` publishes it and a route's `showHeld`
   clears it), where the idiomatic form has the Mount report only what it measures,
   whether the change would move what the user sees and the geometry it read, and
   `update` decide the held reading and its release; and the explicit fold choices
   (`ThreadMessages`, `model.folds`) and New reply's wait (`threadAnswers`) live in
   the card, where they belong in the per-thread atoms, since a move into the panel is
   where a user meets them lost. After it, a thread Leaf
   forced into the panel goes back to the page as the page can draw it again, retiring
   `returnToPage`'s last-resort list and its retry loop
   (`records/thread/destination.ts`), and the thread's document-pass stage goes with
   item 12. _Guides:_ `02_composition/50_bound-children.ts`.
9. **Margin rail, anchor marks and contribution controls**, after their inputs
   (`annotation-overlay/margin-*.ts`, `features/annotation-inventory.ts`,
   `anchor-paint.ts`, `anchor-controls.ts`, `anchor-note-view.ts`,
   `features/contribution-controls.ts`, `inline-contributions.ts`). The Page Map then reads
   the margin's entries and runs their acts from state, in place of the entries the
   annotations' pass writes for it (`presentPageMapEntries`) and the acts
   `application.ts` passes it (`pageMapActions`). Comment highlights paint from a Mount,
   as `lf-suggestion`'s and `lf-text-document`'s already do; a probe painted, moved and
   removed one that way in three engines. _Test first:_ More's
   `aria-controls` names a labelled group; marks on shadow hosts; a contribution control
   inside a message.
10. **Floating panel and status** (`panel/floating-panel.ts`, `panel/*-controller.ts`,
    `panel-state.ts`, `page-status.ts`, `transport/notifications.ts`), with the menu's
    rows (`base/page-controls.ts`) as reports to a provider on the root, and
    `host/sample-child.ts`'s `commands` as a root Subscription on the sample port's
    messages (`07_browser/20_document-events.ts`) once item 8 opens a thread from state.
    The panel's stored choices (`state/storage.ts`'s `userChoice`) become shared atoms
    over the root's `KeyValueStore` Layer that their writer sets, which retires the
    `lf-stored` event. The panel's field hands selected words to the comment box as a
    press is released. From a document listener its own Mount holds, it cancels the
    click the browser may send after a touch tap (`claimReleaseClick`, `dom/press.ts`),
    so that click doesn't press the control now under the finger.
    A click that continues a run presses no control the panel drew since the run began.
11. **Remaining chrome surfaces**: drawing (`annotations/composing/drawing-*.ts`,
    `region-selector.ts`), the design legend, beacon and grip, block controls
    (`records/block-controls.ts`, `code-copy.ts`, `heading-links.ts`), reactions
    (`annotations/reactions.ts`), margin bars,
    floating placement (`annotation-overlay/floating.ts`,
    `panel/page-geometry.ts`'s injected callbacks, `dom/css-anchors.ts`, and the margin
    card's fit writing its transcript's `max-height` share on a node the card draws,
    `thread-preview.ts`'s `transcriptOf()`, which becomes a prop the card draws), and key
    badges, Go-to and search (`readings/key-badges/hints.ts`, `go-to-sequence.ts`,
    `annotations/composing/target-picker.ts`), with search highlights painted from a
    Mount. `dom/page-modes.ts` becomes a provider on the root that these modes report
    to, since Draw, Design, target picking, page search and area capture are this item's
    surfaces. The view that draws an author's code block draws its Copy, and
    `code-copy.ts`'s page-wide discovery goes once item 15's widgets draw their own;
    `dom/css-anchors.ts`'s `keepParts` goes too (the maintainer's 12 Dec choice).
    _Test first:_ a window resize places chrome in the same frame;
    badge and legend work stays near the window; bars follow their block as it scrolls.
12. **Document scheduler**, each stage retired with its last consumer:
    `base/presentation.ts` (with the `Effect.runCallback` at its edge that runs a
    stage's Effect), `state/semantic-state.ts`'s stages and whole-page waits,
    `readings/anchor-resolution.ts`'s `anchoringReady`,
    `dom/repaint.ts`, `readings/presentation.ts`, `afterDraw`, `afterScript` and
    `host/presentation-claims.ts`, and `host/state-application.ts`'s own hold on the
    user's place, which spans only the document stages (the root's `ReadingPlace`
    holds the Effect UI flushes), with `leaf page check --render` taking the
    two-look capture the maintainer chose (10 Dec): capture once the tree has drawn
    and no widget is `aria-busy`, look again a frame later, and say a finding may describe
    an unfinished draw when anything changed. A widget still drawing reports it through
    Effect UI's collects, as `HoldPresentation` does, in the pass that mounts it; its seat
    draws the report as `aria-busy` on the widget's element, where the check reads it,
    since a browser `Root` gives no settled signal (`effect/src/ui/Renderer.ts:822-841`).
    The data-version mark and the shift watch take the report itself. The guides' form,
    where the widget draws `aria-busy` and nothing reads it
    (`04_data/10_component-queries.ts:110`), would leave both unaware of an unfinished
    draw, and reading the attribute back off the page would feed a drawn record into the
    next reading. The frame and resize counting and `holdRendering` go with item 17: the
    check's sweep, screens and thread readings wait on that counting (`rendered`) after
    each input they make, so until then the check waits through it before its two looks,
    and a drawing announced with `pending-task` holds it. Startup's hold on
    presenting the page until its widgets have drawn (`upgraded` and `presented`) goes
    with the widget-region claims, once thread and projection presentation stop waiting
    on a widget's region (items 4, 5 and 8). Dropped alone, it would show a reader
    nothing (a file-editor page counts as shown about 100 ms sooner, its text landing at
    the same moment) and delete about 20 lines, but thread placement would stop waiting
    for a widget's late drawing, or the seat would need a second kind of region. Any
    other whole-page wait whose removal would change what the user sees goes to the
    maintainer with a before and after. Static export keeps waiting on the drawing a producer
    announces with `pending-task` (the maintainer's 12 Dec choice), through the Layer
    the root provides (`host/pending-tasks.ts`), whose hold on the page moves off the
    stages this item retires, and off `holdRendering` with item 17. lf-sample's Mount
    mounts its sample through `mountSampleEffect`, which announces a frame in view with
    `pending-task` in the stack that brings it near (`widget-api.ts`, `acquireSample`);
    that `pending-task` goes with startup's wait. Leaf publishes new bound data at once
    and sets the page's data-version mark only once every widget whose tag declares
    inputs has finished its outstanding work, tasks included. Withdrawing that wait is
    the maintainer's call.
    Boot's hand-run Effects (`browser/leaf.ts`) go once its steps are Layers the entry
    launches (`01_basics/10_entry-module.ts:36-42`).
    _Test first:_ startup's landing waits for late geometry.
13. _After item 8:_ **History, views and the thread address** (`records/history.ts`,
    `records/thread/address.ts`, `records/views.ts`, `base/view-reveals.ts`), and the
    version comparison whole: its state and `comparisonLoad` in `features/version.ts`,
    `features/version-comparison.ts`, the version picker and the walk through changes
    (`panel/change-walk.ts`), as a `Command.Service` the root owns with `mode: "switch"`
    (`effect/src/ui/Command.ts:215`), once the picker, the return notice
    (`host/since-seen.ts`) and revision activation share its owner. Its fetches, the
    comparison's two reads, revision documents and the shadow rules (`dom/shadow.ts`,
    which thread messages also load, item 8), become Effects over the entry's
    `HttpClient` then. Revision activation reads the page's source and sets
    `pageSourceAtom` from that owner (`features/version.ts`), and passes the matcher's
    `drawnAnew` (`records/source-revision.ts`) the widget metadata that function reads
    with `readAtom`; a Markdown reading (`records/page-markdown.ts`) holds no widgets
    and passes none. Once the return notice is in components and held news in an atom
    keyed by thread (item 8), reading continuity's subscription
    (`watchReadingContinuity`)
    goes, with whichever of the two items lands second, and its atom is shared with the
    components that read it. Once the presentation coordinator
    (item 12) and the comparison offer their faults from Effect, `reportFault` has no
    caller outside a Layer, so the runtime's Layer builds the `Faults` queue itself
    (`base/effect-runtime.ts`) in place of `documentRuntimeFor`'s `Effect.runSync`. The
    maintainer chose (10 Dec) for Back and Forward to take Effect UI's Router restore: the
    URL, its thread, the window's scroll offset and the Models of re-created components,
    without focus, a selection or how far a card was read. `records/history.ts`'s
    per-entry record, its traversal restore and their Firefox and WebKit fixes go. Every
    reload, the reader's own or one Leaf forces (a Leaf update, a revision it can't patch
    in place, startup recovery), lands from one checkpoint the page writes as it leaves
    and only a reload reads: the line, the open thread, typed words, a reply at its caret,
    focus, the selection and open disclosures, which the per-entry record and the handoff
    for Leaf's own reloads each keep part of today. Prepaint's carrier of typed values
    holds the checkpoint's values, since only it works before the root starts. The
    maintainer chose (11 Dec) how far typed words carry. A failed page is readable but
    takes no typing until it recovers by reloading; links, disclosures and the
    selection still work. After a reload, or a draw that replaces the field they are in
    (`records/typed-words.ts`), typed words go back in place only
    into a field with an `id` or into Leaf's own editors, and other words move once to
    the page's draft, recorded with their line breaks as the reader types. A revision
    that would overwrite active writing waits, through `records/leaf-root.ts`'s
    `retains` check; other revisions apply at once. Leaf names no field by `name` across
    documents, replays no rich markup and keeps no caret encoding of its own. The
    carry of typed words, revision admission (`annotations/composing/engagement.ts`)
    and the interaction log read the controls the user changed and the fields that held
    a password from the root's input Layer (item 20). The rest
    of the handoff goes (`version-continuity.ts`'s `captureHandoff` and
    `keepReplySession`, `document-arrival.ts`'s `acceptHandoff`, `restorePointer`), with
    what only it keeps: an inner scroller's or bounded region's place, an open popover,
    the version comparison, the pointer's place and a resolved thread's reply session, which a
    reload Leaf forces then loses as the reader's own does. _Test first:_ views in holders without an `id`,
    and each part of the place a
    reader's own reload keeps (line, open thread, a reply at its caret, focus, selection)
    that no test covers yet.
14. _Parallel:_ **Registrations from Mounts**, the rest: the reading-region registry and
    the reader's region in `readings/reading-regions.ts` (`regions`, `byHost`, `byBody`,
    the transition and input listeners, the press listeners and the region ids they
    keep), which become state a root-hosted provider keeps once their readers (reading
    keys, continuity, landing, the margin) read it in components; the `watchArrivals`
    callers `records/native-content.ts` (links, folds and spoken prefixes a widget
    draws) and
    `dom/root-headers.ts`, which retire as each package's view draws those marks and
    holds its header from a Mount, after item 15. `dom/scrolling.ts`'s `watchLayout`
    keeps its `watchOwner` release, which hears a box leave the document between
    scrolls: it follows any box the reader scrolls, which no view need hold, and the
    release makes a box that leaves and returns a fresh one, so the reader's first
    scroll in it is theirs and the reading place they hold stays where they scrolled.
    Reach's one watch (`dom/reach.ts`) goes. Each view that draws a scroll surface holds
    it from its own Mount, as `asReadingRegion` does: the authored tree holds an element
    with the page's `lf-scroll` class, and a package holds a `data-lf-scroll` box its
    dependency builds. Markup a page script writes gets no sticky-header slots or
    continuation paint, since Leaf serves what its views draw (the maintainer's 12 Dec
    choice).
    _Test first:_ words drawn from data name the snapshot
    they show across a keyed revision. _Guides:_ `07_browser/10_mounts.ts`.
15. _Parallel:_ **Bundled widgets and `lf-suggestion`**: imperative DOM, read-back of
    drawn DOM, impure `init` and `view`, module tables and stateful Mounts in
    `packages/` and `browser/widgets/lf-suggestion.ts`, and the widget-to-Leaf channels
    that copy functions onto hosts or name an element in an event, as `lf-walk` names
    the stop `records/walk-position.ts` watches (`watchOwner`), which step B below
    replaces. Each widget draws its own Copy control and spoken prefix in its view, so
    `data-lf-copy`, `lfCopy`, `lfBar` (`effect-widget.ts`) and `data-lf-quiet`
    (`extending-leaf.md`) leave the package interface, and the page-wide watchers that
    draw from them go with items 11 and 14 (the maintainer's 12 Dec choice). The maintainer
    chose (11 Dec) the most idiomatic
    form for a widget's `<tag>`: each widget draws `<tag>` as the root of the
    `Component.lazy` child that `drawElement` places (`readings/authored-tree.ts`), with
    `.on` for ordinary events and a Mount on that root for `command`, capture-phase
    cancelling and the raw event. Effect UI replaces a lazy child's fallback when its
    code arrives, so until then the fallback shows the authored words inert, `<tag>`
    included, and nothing in the widget takes focus or typing. The widgets'
    `.closest("lf-…")` climbs to their own `<tag>` retire, and widgets
    without a generated sibling (`lf-options`, `lf-board`, `lf-suggestion`) flatten.
    A widget lives exactly as long as Leaf's view draws it (#9244; `extending-leaf.md`,
    "Connection and Effect lifetimes"). The seat holds readiness in its own lifecycle and places the module's own component as
    the lazy child. Where the module fails to load or the widget's code throws, a
    failure view stands in the child's place and reports the failure to the seat;
    `SeatRoot` tells the page once, from its own update, and the child's `onFailure`
    tells `SeatInner` when to try the widget again. A widget keeps unsent words in
    `draft(id, verb)` or `Kept`, outside the nodes Effect UI's failure fallback
    replaces. The failure view shows its drafts, but not words in `Kept`, since nothing
    tells Leaf which kept value holds words. A widget whose bound input fails stays
    drawn with no value for it.

    Effect UI lets nothing the seat places reach the widget's root, and the most
    idiomatic end form, which the maintainer chose (11 Dec), puts no Leaf part there. A
    part on every widget would carry output publication, failure routing and source
    delivery for jobs that are leaving the seat anyway. A Leaf part goes only where its
    Mount works on the box it decorates, as the kit's `ScrollArea` root part does: the
    reading region (`ReadingRegions`) on a box that scrolls or is bounded, applied by
    whoever draws that box, and the walk stop in step B.
    - **A. Delivery and output**: done; `host/widget-seat.ts`'s header holds the
      contract. What a widget tells Leaf lives in its seat's scope and depends on no
      element. A failure the widget's drawing stands beside is a `failure` its view
      states (`HostMarks`), not a service: only the
      view knows which value failed, so a late failure can't land on a newer one. Rows no
      comment can name one of fail the widget from its seat's Model, which the reader of
      the drawn rows still reaches by the widget's element (`refuseData`) until item 4's
      readings name the drawing. The seat's output producer ends with its
      Layer, and a producer a decision took off the page reads as publishing nothing,
      from the settlements its holder's seat draws retired slots from (`settlementOf`,
      `state/widget-reading.ts`); a producer a widget generates, which the page's Source
      doesn't hold, isn't retired by a slot around it. The seat's claims on the page's
      presentation (`host/presentation-claims.ts`) last as long as the seat, whatever a
      page script does with its element, and code dressing claims through a service the
      nearest seat provides, or the page outside every seat (`FinishDrawing`). The
      `pending-task` adapter (`host/pending-tasks.ts`) looks for no seat: each task
      holds a region of its own, named under the declared widget around it, and the data
      version while an element around it declares inputs.
    - **B. Drawn data and physical targets**: done. `records/projection/data.ts`
      holds what a datum's marks say and when a comment on it is outdated, by the digest
      of what its row shows, which the widget takes as the value arrives;
      `readings/references.ts` how a service finds its caller's own drawing from the
      seat's identity; `readings/widget-reveals.ts` how travel asks a widget to draw a
      place: a trip in the widget's member of a document atom family, keyed by its
      identity and drawing, which its seat's `WidgetReveal` shares. Readers find the
      rows a widget drew through the walk (`widgetData`), which keeps them as it keeps
      the rest of what the page draws: Effect UI hands nothing outside a view the nodes
      it draws, and a Mount on every row would start late on a large draw. What stands
      in for a key the widget hasn't drawn is its data's to say, in its `standIn` option
      (state/widget-output.ts, `StandIn`), which the seat hands Leaf with the data on
      `<tag>`. A cache of the rows the page once drew is ruled out, as a
      second copy of the widget's state that goes stale with the next value. What a
      widget calls a datum is its `datumLabel` option. A walking widget says each step's
      place by applying the walk-stop part to its stop (`records/walk-position.ts`).
    - **C. Authored occurrences, regions and focus**: done. Each drawn element, a
      widget's `<tag>` included, names the Source it was drawn from in one property
      written in the same commit (`withSource`), which the widget writes on its root
      with the rest of Leaf's attributes. A box gets its reading region from whoever
      draws it, read from the attributes Leaf computes for it, as a widget does for its
      root and its inner scroller. A visual widget says `layoutChanged` itself after
      each draw that moves its parts, through `declare` or a call of its own.
      Each diff's parse is derived from its data, kept under the readings it was parsed
      from for as long as they stand (`parsed`), which the view and the `standIn`
      option share: a copy in the Model would be a second source beside the props, and
      `standIn`, which reads only the data, would parse again.
    - **D. The tags**: done; `host/widget-seat.ts`'s header holds the contract. Each
      widget, its loading view and its failure view draw their own `<tag>` through
      `drawRoot`, with what the seat computes for it once, and a widget's Mount takes
      off the code dressing it applied through the release `dressCode` resolves to.
      Kept values are one `Atom.family` keyed by id, name and scope
      (`state/tab-store.ts`).
    - **E. The deck's opening**: `lf-deck`'s copy of the opening resolution
      (`views.ts`'s fragment, reload and saved selection) goes once the seat's
      `activeView` names a member only where the URL, the tab's saved view or the
      user's last switch names one, and each views widget opens its first member
      otherwise; the deck then reads no store. The tab store's other readers move with
      item 20.
    - **F. The census lists only old architecture**: each form this plan names as the
      end state moves out of the classes that list the old architecture, into classes
      listed apart. A Mount's work on the box it stands on, or on what a library it runs
      draws there, such as a chart drawing into its box or a widget measuring its own
      box, moves out of `dom-read` and `dom-write` into a class of its own. A Mount that
      reaches into nodes the view drew, through a tree read such as `querySelector` or
      `children`, still counts as old architecture, and so does what it writes there.
      The platform's parser on a detached `<template>` and step C's memos keyed by props
      move apart too.
    - **G. The dial's turn**: `packages/detail/widgets/dial.ts` draws its sizes and
      ghost marks from Source and reads obligations through `h.reads.obligations`, and
      the turn becomes a Model target that one Mount follows, holding the reader's
      place and running the glide around each flush. Its DOM copy of the fold rules
      goes. Reading times then count the authored words only.
    - **H. The open member by id**: the deck and the trace comparison hold the member
      they show by its id rather than its position, so a revision that keeps them drawn
      and reorders or removes members leaves the reader on their member, or on the next
      one where it's gone. Today, reordering cards A, B, C to A, C, B while the reader
      is on C shows B, and removing C shows no card.
    - **Then, by interaction.** Of the widgets' 929 census sites (13 Dec), about 250
      are a Mount's own-box work and 180 are memos and template parsing, which step F
      takes out of the count. The other 500 or so are old architecture:
      - the board card (about 20 sites), whose move takes `lf-options`' half of
        `AskOwner` with it;
      - reaching into what `drawSource` drew (66), which needs a way to reach a node
        `drawSource` draws, since `DrawOverrides` gives none;
      - the text document's listing (95), once a standalone reproduction settles
        whether Effect UI's text update, which replaces a text node's whole content and
        so moves a selection inside it to the node's start, is Effect UI's to fix
        ("Upstream Effect defects");
      - the chart's focus ring (36), focus repair (36), editors a Mount builds (30),
        suggestion emphasis (21), the deck's swipe (15), stepping by key (12), search
        counts (11), options (9), counter ids (8), which `h.id` replaces, and the
        trace's `settle`, a memo whose work belongs in `onPropsChange`;
      - visual parts (`lfParts`, 22 sites in the chart, diagram, timeline and trace),
        whose successor this plan settles before they move: what a widget tells Leaf
        depends on no element (step A), and Leaf asks the widget to reveal, find or
        focus a part.

    _Test first:_ `lf-page-interface` fires at startup, on a page with no widget too; a
    comment on a datum whose key a revision reuses or makes ambiguous stays detached; the
    dial's reading times; a revision that reorders a deck's cards leaves the reader on
    their card.

16. **Per-key readings of bound data**: done; `host/data.ts`'s header holds the
    contract.
17. **Frame pass and testing idioms**, last: `lib/frame-pass.ts`, `base/rendering.ts`'s
    frame and resize counting with `holdRendering`, the render check's waits on it
    (`rendered`) and `dom/arrivals.ts`'s `paintsAsked`, which names the widget a page
    whose counting never settles is still asking for a paint, packages' `nextRender`
    and `sizeObserver`, `js_lint.py`'s refusal of raw `requestAnimationFrame` and
    `ResizeObserver`, and tests that stub frames,
    timers or `Date.now` where `HtmlScene` and `TestClock` serve. _Test first:_ an
    endless animation never holds inspection open.
18. _After items 11 and 15:_ **Application state as a stream query, gestures as
    Commands**, once every surface that issues a gesture or draws its result is in the
    one root: a send fails with no provider above its sender, and the queue orders only
    the runs of one instance. `ServerReading`, a `Query.StreamService`, follows the
    state feed's readings, and `RecordGesture`, a `Command.Service`, sends each gesture
    from the `Gestures` provider on the root, as the ideal above describes. Every
    gesture moves in one PR, since gestures in the old ledger and in the Command lose
    their order relative to each other. Retires the ledger half of
    `state/semantic-application.ts` (`LIFECYCLE`, `settled`, `markDrawn`,
    `accept`/`refuse` and the refusal cascade), `records/pending/`, `host/delivery.ts`,
    `base/snapshot.ts`, `host/state-application.ts`'s `accountPending`, `inHand` and its
    `afterOwedFrame` wait, `host/state-feed.ts`'s read slot and admission,
    `state/widget-reading.ts`, and `state/context.ts`'s `runtime` and `runtimeAtoms`,
    which are folds of the server's reading. The feed's source stream waits for this
    item: its re-read rule compares against readings from every source, POST answers
    included, so it needs the gesture Commands' order. The folds, tail
    completion, revision install, the drafts store and ⌘Z history stay. Root `AGENTS.md`
    ("The document starts state; the log changes it") and `browser/runtime/AGENTS.md`
    ("One writer for each fact") change with it. Branch `agent-a7d882d5fd25a19c4`
    (`browser/runtime/host/gesture-reading.ts`) moves `lf-options`' picks onto this form
    and probes eleven cases in Chromium and Firefox. _Test first:_ a gesture's Commands
    run in the task that handles it; an appended reply
    draws once when a reading holding it arrives before the POST's answer; words typed
    into an option's "Another option" field come back after a refusal, and a `pagehide`
    still delivers them.
19. **Focus rings from the browser**: done. A control rings by `:focus-visible`, a
    shadow host such as `leaf-text` by its own `:focus`, and a box that rings or
    reveals for focus inside it, such as a choice, a ring frame or a message's
    controls, reads that focus with a `:has()` in its own compound (what that costs:
    `css-no-has-focus` in `src/leaf/source/css_lint.py`). A face's ring rule also
    states the ring's precedence over a mark on the face, and a frame's ring is
    `visibleFocus`'s, which `lf-sample` reads. A face's geometry is
    `dom/focus-box.ts`'s.

20. **The running app's half of the startup scripts**, _parallel_. Steps A and B
    depend on nothing; C and D move each piece with its readers.
    - **A. Input tracking.** The controls the user changed, the exclusive groups and
      the fields that held a password (`base/document-inputs.ts`'s `changed`,
      `changedGroups` and `secrets`) join the input Layer the root already acquires
      before it draws (`dom/user-inputs.ts`), as scoped native listeners, since Effect
      UI's subscriptions carry no `beforeinput` or raw event path. Prepaint keeps only
      the pure formatting it uses (`wordsOf`), and the inline tracker delivery writes
      and `Symbol.for("leaf.inputs")` go. Delivery writes `data-lf-live`, which
      bootstrap sets today.
    - **B. A sample's traffic and appearance.** A Layer the root provides holds the
      port and its incoming stream; a root Subscription consumes the messages and
      Commands send replies (`effect/src/ui/Subscription.ts`). The offer's settings
      arrive as the root's initial data, which `HtmlHead` and a `beforeCommit` Mount
      apply from the first draw, so one owner holds a sample's appearance: `HtmlHead`
      restores the value an attribute had before it first wrote it, so taking over an
      attribute bootstrap set leaves a window drawn as a block, its scrollbar hidden.
      This is the first writer through the document root's head, so it turns the head
      on, with authored `lang` and `dir` in it (step D). Bootstrap keeps the handshake
      ("Before the entry module can run"), and its send queue, listener set, appearance
      installer and mutable bridge go, since a transferred port holds incoming messages
      until it starts (all three engines). The sample hides until its first styled draw
      or its failure, and a failed sample shows its failure in default styling.
      `host/sample-child.ts`'s `commands` ride this Subscription once item 8 opens a
      thread from state (item 10).
    - **C. Storage.** Each store `state/storage.ts` names becomes a `KeyValueStore` the
      root provides, prefixed by its scope (`effect/persistence`'s `layerStorage` and
      `prefix`, `layerMemory` in a sample), and moves with all its readers at once: the
      preferences whenever a builder is free, the tab store with its synchronous readers,
      `lf-deck`'s included. The backing is chosen as the Layer is acquired, so storage
      the browser refuses falls back to memory and the page still starts, and a
      preference still follows another tab's writes, which the browser announces with
      `storage`.
    - **D. Root attributes.** The change that turns the document root's head on (step
      B) moves authored `lang` and `dir` into the root's head data with it: `HtmlHead`
      captures both at startup and restores them on its next update, which would undo a
      revision that changed them. `HtmlHead.dir` takes only `ltr` and `rtl`, so an
      authored `dir="auto"` keeps a small adapter. Then each runtime writer of root
      attributes moves with its item (`host/sample-child.ts` with step B,
      `readings/presentation.ts` and `host/data.ts` with item 12,
      `dom/root-headers.ts` and `readings/content-layout.ts` with item 14,
      `transport/traffic.ts` with item 18), and the registry revision activation reads to
      tell the runtime's attributes from the author's goes with the last, with its census
      exemption.

    _Test first:_ a sample whose entry module fails to load reports its failure to its
    host; a window sample switched from block keeps its scrollbar; a revision that
    changes `lang` or `dir` keeps it through the next draw; with storage refused the page
    starts.

## Open maintainer decisions

- **Deferred:** whether the published site emits pre-JS static HTML for `docs/` and
  `leaf.page` (`dev/leaf_dev/commands/site/_build.py`).

## Upstream Effect defects

Tracked: `Effect-TS/effect#11584`, `#11759`, `#11760`; standalone-reproduced ledger
entries go out in maintainer-approved batches (`browser/AGENTS.md`, "Renderers").
Unverified candidates: a deeper Effect Atom reading a stale parent in a diamond
(4.2.x); `HtmlSubscription.keySequences` giving two nested components' key to the
inner one whichever had focus; and Effect UI's `setText` replacing a text node's whole
`data`, which moves a selection inside it to the node's start (item 15's text document
listing).
