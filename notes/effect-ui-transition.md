# Effect UI transition

This is the shared plan for moving Leaf's browser runtime and bundled packages onto
idiomatic Effect UI (Effect 4.2.1). Builders build from it and the watch reviews each PR
against it. `browser/AGENTS.md`, "Renderers", holds the rules a port meets and the
`Works around Effect:` ledger.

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
  `notes/effect-ui-census.tsv`, lists the owners and bridges of the old architecture in
  the runtime (`browser/runtime/` and `browser/leaf.ts`) and in the bundled widgets,
  such as roots an imperative owner mounts, draw waits, internal event buses and module
  state; `effect_census.py`'s header defines each class. A form this plan names as the
  end state is not old architecture: the census lists it apart, and the move ends with
  nothing else listed (item 15, step F).
- One Effect UI root, mounted on the `<body>` the browser parsed, draws each document,
  with Leaf's chrome as the body's last child, and opening a surface adds no root. Each
  `<lf-age>` keeps the small root `BrowserHost.defineElement` gives it.
- What stays outside the app is what "Before the entry module can run" lists.
- Each decision a user sees has one owner, and each edge adapter and vendor patch left
  names its consumer and reason. The census can't check this, since its DOM classes read
  only widget modules and miss the runtime's own DOM reads and writes, over a thousand
  of each.

## The ideal

Leaf as the guides alone would build it. Each item moves toward it, and none builds a
form it would have to take apart.

- **The server's reading** is one `Query.StreamService` folding what the server sends.
  Components list it in `queries`, and no Model or atom holds a copy: an atom can't read
  a query, so what a reader derives from the reading, such as threads or obligations, is
  a fold of the reading's value.
- **A gesture** is a `Command.Service` whose `optimistic` patch is live from issue
  (`04_data/30_stream-writes.ts`). Its run ends at the POST's answer or at a reading
  that holds its receipt, whichever comes first, and a refusal is a declared failure, so
  the patch drops as the refusal arrives. The patch leaves a reading that already holds
  its receipt alone, so an appended reply draws once. Leaf's readings are whole
  snapshots in one order, so the stream keeps the newest and drops an older one that
  arrives late, which takes the place of the guide's version overlay. Gestures run from
  a provider hosted on the root, since a run dies with the instance that issued it, and
  one document-owned Command in `mode: "queue"` keeps writes from different widgets in
  order.
- **The authored page** is data one view draws; each widget tag is a `Component.lazy`
  child that draws its own `<tag>`, and each view draws its own Copy controls and spoken
  prefixes. Leaf derives the keys Effect UI's keyed children match across a revision
  (`records/source-revision.ts`), since plain HTML carries none and asking authors for
  keys would change how pages are written.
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
  reads what expires with its event, such as the composed path, as the kit's `Dismissal`
  does (`effect/src/ui/kit/Dismissal.ts:190-250`). The press in progress
  (`dom/press.ts`) is a service the root provides, and each owner's Mount holds its own
  listeners in its scope. `Renderer.onFlush` reads a box before and after a draw
  (`effect/src/ui/Renderer.ts:756-813`), since `HtmlCommand.measure` reads it only once
  the issuing update has drawn. History uses the Router's `restore`.
- **The user's place across a change from outside the tab** is held at the root, never
  per view: one Subscription on the document root holds it around each Effect UI flush
  from a reading's adoption to the frame it draws in (`readings/user-place.ts`,
  `ReadingPlace`), so every view a reading redraws, and every flush its views' Mounts
  start, keeps what the user reads, points at or types into without a hold of its own. A
  scroll or focus the change itself chooses stands.
- **Props, Models and messages are Schema data**, never callbacks or elements, so the
  message log replays, `Story.fromLog` works and history restores Models.
- **Leaf serves what its views draw, and keeps the custom-element promise** (the
  maintainer's pick). Each view draws its own extras, a page script that writes code
  calls `dressCode` itself, and a producer keeps the `part` tokens it accepts. So code a
  page script writes gets no Copy control, spoken prefix or colouring from Leaf, and
  Leaf's keys still act behind a dialog a third-party component opens in a shadow root
  Leaf hasn't enrolled; no page in the corpus does either. Two browser adapters stay,
  each in a Mount or Layer of its own: one Mount per root Leaf enrolls hears the page's
  own layers, since their events stay in their own tree, and a root Layer waits on the
  drawing a producer outside the tree announces with `pending-task`, before any Mount
  could run. Withdrawing the promise would delete that Layer and its failure box, about
  120 lines, for no gain in idiom, and a custom element that draws late would fill in
  after the page shows.
- **At the edges** stay the code that runs before the entry module ("Before the entry
  module can run") and the vendor patches.

## How the work proceeds

- **The census measures progress.** CI regenerates it on every PR, from any session,
  refuses a PR that adds sites of an enforced class against its base, and prints growth
  in the reviewed classes for its reviewer. A PR that retires entries rewrites the
  inventory with `--write`, so its diff shows what it retired. A line count only screens
  for an old path kept beside a new one.
- **An empty census isn't the destination by itself.** It doesn't see a function's own
  state outside a Mount, such as a factory's `let` its handlers change, unless its
  `named` list names it, and its growth check compares net totals per class, so a new
  site can offset a retired one (`effect_census.py`'s header says why). So a PR that
  retires entries also traces one gesture from entry through state to draw, and the
  watch checks the trace.
- **A transition PR moves one interaction whole**: the user's act, the state it changes
  and what it draws, all in Effect UI, retiring the census entries that decided it
  before. A view moved while its owner still decides what it draws retires nothing and
  doesn't land. The owners it moves read their services with `yield*` rather than
  `getService`, and their configuration from `DocumentConfig` rather than
  `state/context.ts`'s module constants; those bridges, and `state/registry.ts`'s module
  copy of the registry, go with their last caller.
- **A request to a child is state the child reads, or an act of its own controls, keys,
  Subscriptions or parts**, never a counter it watches to mean "do it again", which
  replays when the child remounts (`05_state/10_who-owns-the-state.ts`). A port retires
  the counters on the surfaces it moves; the census lists the rest (`counter`).
- **Tests are the behavior contract.** A port keeps the tests of the area it touches
  passing. Where a test asserts a mechanism the port removes rather than what the user
  gets, the PR rewrites it to the outcome and names the behavior in its commit
  (`AGENTS.md`, "Stage"), as `contributionEntries()` in
  `tests/runtime/effect-widget.test.mjs` and the `invalidateDom` count in
  `project-data.test.mjs` will need. An item's _Test first_ names a guarantee no test
  checks yet; its PR adds the test before changing the code.
- **The builder chooses the form** from the guides and builds the first unblocked item
  without sending a plan. It asks the watch first only to claim that Effect UI can't do
  something, with a source line or a probe, or when an item needs a trade-off a user
  would see.
- **The watch builds each item through subagents**, each in a worktree and draft PR of
  its own and briefed with its item, and merges each. A fresh reviewer in another
  harness reviews each head that moves a contract between owners before the watch clears
  it, since the watch also briefs the builder; the watch reads a smaller head itself,
  and Tend reviews every head. The watch reviews for the entries a PR retires, ownership
  moved rather than removed (a rename, or a registry relocated where the census can't
  see it), changed tests, and idiom against the guides. Each finding gives file and line
  and says whether it holds the merge, which it does only for what a user meets in
  ordinary use; a rarer fault gets a line, and a cut no user would notice goes in before
  landing. A recheck asks only whether each fix does what its finding asked and whether
  it broke something (the maintainer). The builder opens its PR as a draft and tells the
  watch once its focused tests pass, and runs `leaf-dev bench`, base beside head, on the
  generated pages and inputs the change can reach, while the reviews run. A run beside a
  base reads counts only, which a busy host scarcely changes (`bench.py`'s header), so
  up to three run at once rather than waiting for each other. The watch marks the PR
  ready once it has cleared the head and the bench shows no new `!`, and the builder
  converts it back (`gh pr ready --undo`) before pushing again; Tend pushes no fixes to
  another author's PR. A PR from any session that edits the census's `KEPT` or `named` lists, or
  whose inventory diff retires entries, says for each whether the code was deleted or
  only reclassified.
- **The maintainer decides** trade-offs a user would see, on the watch's page. Each
  choice put to the maintainer starts from the most idiomatic Effect UI form and says
  what stands between Leaf and it, telling Effect UI's own limits (cited at the source
  line, or probed) apart from Leaf's choices (an earlier pick, a rule, a guarantee),
  with what dropping each would cost a user.
- **This file changes** the day an item or step lands, the order changes, a decision is
  made, or the way the work runs changes, so every session building from it works from
  main as it stands. A PR that lands an item or step shrinks it here in the same change
  to its outcome: what holds now, where its contract lives (a module header or
  `src/leaf/*.md`), and the PR. It keeps its number or letter, so the references other
  text cites still resolve. The watch lands every other change in a PR of its own ahead
  of its other work. The file holds no inventories, since the census does.
- **Before the destination is declared**, a fresh read-only session audits what ships,
  following the entry points through `browser/runtime/`, `browser/widgets/`, `packages/`
  and `build/vendor.mjs` and the `Works around Effect:` ledger, given only the Goal and
  Destination.

## Before the entry module can run

Only code that must work when the entry module fails to load stays outside the app
(`prepaint.ts`, `bootstrap.ts`), since a module graph that fails to load can't report
its own failure. Each piece names what a reader would lose without it:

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
  That takes one checkpoint the reload reads, not a general store: an entry in the tab's
  session storage that the page writes at `pagehide`, after the reader's last keystroke.
  The failed page reads the entry before any runtime starts, and prepaint is a classic
  script inlined into the page's head that imports no module, so prepaint owns the entry:
  its key under the page prefix it sets on the root (`data-lf-page-scope`, which the tab
  store reads too), its encoding and its writer. The runtime keeps and reads the
  checkpoint through prepaint (`lfCheckpoint`), not through the tab store (item 20 C).
  Where a browser refuses session storage, a reload carries nothing
  (the watch's call, which the maintainer may reverse). The history entry's state would
  carry the checkpoint there too, but Firefox keeps no write to it made once the page has
  started to leave, so words typed during a slow reload would be lost. Nor does Chromium
  or Firefox report a reload the reader stopped, so the page can't refuse typing while it
  leaves.
- **A sample's handshake.** A sample's host can't see into its frame, so bootstrap
  connects the port and sends a startup failure, which the host would otherwise wait on
  forever. That failure includes an entry module that fails to load, which prepaint
  reports as `lf-startup-fault`.
- **First-paint marks.** `data-lf-interactive` keeps startup styling and holds back
  transitions until the root draws, and `data-lf-sample-connecting` hides a sample until
  its settings apply. Delivery writes `data-lf-live`, which reserves the chrome's space,
  since it knows whether the page is live.
- **Which faults are the page's.** `window.lfDocumentLifetime` holds back a fault that a
  navigation away caused until the document is known to have stayed, for the failed
  page's reports and the running app's (`transport/layer-client.ts`) alike, so it is the
  one adapter both halves read.

_Ends:_ delivering readable HTML directly retires the reveal, though not the failure
report or recovery. The census's `KEPT` list exempts only the state this code reads.

## Order

Each item moves the interactions named and retires the census entries in the modules
named. Items marked _parallel_ depend on nothing before them, and an item marked _after_
waits for the items it names; the others run in order, each setting patterns the next
copies. Two items run at once where neither changes what the other's change relies on,
such as how keys and the panel reach a thread; a conflict that only touches the same
lines is no bar (the maintainer).

1. **Composition root.** Done (#9300, #9318): one root on the parsed `<body>` draws the
   page and Leaf's chrome (`document-root.ts`), on the document's registry, scheduler
   and logger (`base/effect-runtime.ts`). Its remaining bridges leave with the items
   below. The root sits on `<body>`, not `<html>` (the maintainer's pick), so a page
   script's late element can cover Leaf's panel, and a script that rewrites the body
   deletes the chrome until a reload, as a few pages in the corpus do.
2. **The keyboard.** The cutover is done (#9218, #9379); `dom/keyboard/AGENTS.md` and
   the headers of `keyboard.ts`, `key-reading.ts` and `key-scopes.ts` hold the contract.
   Each place that offers commands reports them as data from its own state, one fold on
   the root picks the command each key runs and the next step Escape takes, and
   everything that shows a key reads that fold, so `?` lists only what works where it
   was pressed (the maintainer's pick). Leaf's own dialogs are native modals
   (`records/dialog-opening.ts`), and one Mount per root Leaf enrolls hears the page's
   own layers, which retired the `showModal` and `showPopover` wrappers (the
   maintainer's pick). An owner still outside Effect UI reports through `declareKeys`
   (`dom/keyboard/outside-keys.ts`), which carries its report in and a press back and
   decides nothing; each owner drops it with the item that moves it. Each root an owner
   mounts (`mountChrome`) hosts a relay of the keyboard (`relayedKeyboard`), which goes
   with the last such root, along with what copies its shape: `dom/tooltip-keys.ts`'
   `standing` and `roots`, and `records/obligations/offered.ts`' `pressed`.

   The rest, in order:

   - The owners with no later item leave the adapter, one PR each:
     `panel/page-keys/page.ts`, `records/media.ts`, `panel/navigation.ts`,
     `panel/queue-walk.ts` and `records/undo.ts`. Each owner's scopes are a module-level
     atom that a component the chrome draws reports with `KeyScopeRows`, and each press
     runs as a Command. Where a Command needs only a method of the owner's instance, the
     owner's create function returns the Command's layer built from it (`X.toLayer(fn)`),
     which `application.ts` provides; one that also needs a service, as On Me's walk
     needs the registry, builds its layer with an Effect that captures it, and an
     instance the chrome makes after the root's layers, as On Me's walk is, is asked for
     at the press. Undo's state
     becomes module-level atoms, which item 18 later derives from the patched reading.
     Go-to keeps a Model of its own with its current rows (`go-to-sequence.ts`), since a
     timed key sequence would change how it works. Until the last owner leaves the
     adapter, `?` lists the moved owners' rows first, and undo's step (#9596) has Enter
     there run only a row the user chose or the first match for words they typed, so
     that order decides no press.
   - Leaf's own popovers (the reaction palette and the response and selection options,
     in `annotations/reactions.ts` and `annotations/composing/selection.ts`) move onto
     the kit's `Popover`, dismissed through the fold, which retires
     `dom/layer-stack.ts`'s `pressing`. Like all of Leaf's chrome outside a page's open
     modal, they are inert while it is open; no page in the corpus opens one.
   - `dom/layer-stack.ts`'s `reported`, the open layers that Leaf's own dialogs and each
     enrolled root's Mount report, becomes state a provider on the root holds, which its
     readers read. It is a step of its own, since the popovers leave those reports and
     readers in place.
   - _After the popovers_: the `key-events.ts` listener set that
     `panel/page-keys/controller.ts` feeds becomes a `GlobalEvents` Layer the root
     provides to `Keys`. It waits for the popovers because the controller disarms Go-to
     and the reaction palette on a key they don't take, and once the palette is a
     `Popover` the fold dismisses it. The step starts by weighing Effect's default
     source, which hears keys on `document`, against each place Leaf hears a key today:
     the root in bubble, the chrome, capture for a let-go or for `body`, and a field's
     edges. It names what each place gives a user, and builds the default where no user
     would notice the difference in ordinary use.
   - Last, `dom/focus-layers.ts`' and `dom/focus.ts`' suppression counters (`closing`,
     `landingLayer`, `deferredLanding`, `withoutFocusIn`, `withoutFocusEvents`) go with
     their last caller. Their callers are spread over several items, so each item that
     moves a layer's closer lands the user by the fold's close order or the native
     dialog's own focus return, never by placing focus itself.

   _Stop and return to the maintainer_ if the rest needs a second place that decides
   which command wins, a table of callbacks read at a press, every thread reporting on
   each focus move, or a second order for what closes next. _Guides:_
   `05_state/10_who-owns-the-state.ts`, `05_state/30_popups-and-modals.ts`,
   `07_browser/20_document-events.ts`.

3. **Previews.** Done (#9258, #9307): the root draws the Page Map and the media viewer,
   one dialog per opening (`records/dialog-opening.ts`), the card a link into the page
   or commented words open (`annotations/previews.ts`, the kit's `PreviewCard`), and the
   kit's `Tooltip` on a control or a widget's part (`lib/tooltip.ts`). A button still
   built by hand says its words in a `title` until the item that moves its surface into
   a view gives it the tooltip.
4. **Readings the thread surfaces need.** Done (#9424): `readings/passages.ts`'s header
   and `PageWalk` hold the contract. Each drawn element names the Source it was drawn
   from (`withSource`, `readings/authored-tree.ts`), and a reading follows what it read
   by key through the document's `Reactivity` (`base/state-atom.ts`, `followKeys` and
   `invalidateKeys`). Each `invalidation()` counter left goes with the item that moves
   its owner, onto those keys or into a component's own state.
5. **Where a thread is drawn.** Done (#9420): `records/thread/outlets.ts`'s header holds
   the contract.
6. **Editing session.** The first step is done (#9567); the header of
   `annotations/composing/comment-bar.ts` holds the contract. Each surface draws a fresh
   comment bar (the maintainer's pick): the floating home, the panel's row, or the
   widget's outlet that the comment's seat names (`commentSeatAtom`). The comment's
   session (`selection.ts`, `standBox`) carries the words, caret, undo history and
   whether the user was writing into the bar that stands, which takes focus where they
   were writing. Text an input method is composing during a move stays as typed, and the
   user converts it again. A box that keeps its surface stays the same element and never
   blurs. A box that changes surface is a new element, so its tests assert what the user
   keeps. Left, in order:
   - A refused Send returns its words without displacing the next draft. This is a defect
     on main, fixed first in a PR of its own (#9628).
   - The box itself becomes a component its owner draws as a child (`CommentField`,
     `annotations/composing/comment-field.ts`, whose header holds the contract), landing
     one surface per PR, each moving its surface's callers off `wireInput`
     (`annotations/composing/input.ts`), which stays the old home until the last:
     - A. the options group's Another option field: done (#9659);
     - B. a thread's reply, with its session keyed by comment (`replies.ts`), built on
       #9628's held replies: built (`ReplyBox`), PR to come;
     - C. a message's rewrite, on the same session (`message-edit.ts`'s copies of editor
       state);
     - D. the floating panel's page field (`panel/field-controller.ts`), which leaves
       item 10 nothing of the field;
     - E. the comment bar (`selection.ts`' session). The bar's collapsed presses get
       Leaf's tooltip through `actionPress` (item 3), and an outlet that turns the box
       away is judged in the seat's reading, before the home gives the box up. It
       deletes `wireInput` and `input.ts`, and the frame's slot for a box drawn as a
       child stops depending on whether it was given nodes.
   - The draft's words reach every box through one keyed reading, retiring `drafts.ts`'
     listener tables, once #9628 has reshaped how refused words come back. The step
     sequences against item 2's popovers, which rewrite `selection.ts`'s options.

   _Test first:_ a refused Send returns its words without displacing the next draft.

7. **Held news and focus handoff.** Done (#9427): the user stays on every node a draw
   keeps (`readings/effect-root.ts`'s header), and a completion compares the input count
   the root's input Layer keeps (`dom/user-inputs.ts`). The focus code left goes with
   the owners it serves: an imperative owner's `keep` and `holdFocus` with that owner,
   and the placement generation with the last of them; `dom/focus.ts`'s reader set as
   items 8 to 11 and 13 move its readers into components; and its suppression counters
   with item 2's rest.
8. **Thread cards.** Done in its main form (#9470, #9535): seats, the margin card, the
   floating panel and a package reader's whole thread each draw the one `ThreadCard`.
   One reducer decides each thread's held news for every place that draws it, from what
   each place's Mount measured (`records/thread/held-news.ts`, `decide`). Folds, the
   reply session and New reply's wait are atoms keyed by thread, so a move between
   surfaces keeps them (`records/thread/card.ts`'s header). What remains:
   - A thread Leaf forced into the panel goes back to the page with item 10's thread
     opened from state. The thread's document-pass stage goes with item 12.
   - A reader's layout release (`primary-reader.ts`, `release`) releases every place
     that draws the thread. Scoping it to the reader's own card, parts and handoff ends
     two rarer faults: pressing Shelf with the same thread seated above it moves the
     seat 210 px, and leaving a conversation that shows "1 new" for another and then
     pressing Shelf holds the first answer back until a second press.
   - A seat hands focus to a reopened card through a prop that counts up (`Reach`, the
     card's `focus` and `FocusAsked`), which Effect UI's guide rules out
     (`05_state/10_who-owns-the-state.ts`). `HandOn` (`inline.ts`) can instead focus the
     card through `surfaceFocusTarget` once the card has drawn, at the cost of one atom
     read.
   - A package reader's whole thread mounts a root of its own (`partView`), so a reader
     laid out in a shadow root keeps the conversation in the document's scope.

   _Guides:_ `02_composition/50_bound-children.ts`.

9. **Margin rail, anchor marks and contribution controls**, after their inputs
   (`annotation-overlay/margin-*.ts`, `features/annotation-inventory.ts`,
   `anchor-controls.ts`, `anchor-note-view.ts`, `features/contribution-controls.ts`,
   `inline-contributions.ts`). The inventory is a reading the margin and the Page Map
   take through `get`, each item carrying its act as data (#9605;
   `features/annotation-inventory.ts`'s header holds the contract). A comment's marks
   are Subscriptions of the headless `CommentMarks` in the chrome, each keyed by what it
   paints and reaching the page through the `CommentMarkSurface` service: the marks are
   the page's words, which no node the chrome draws holds, so no Mount stands for them
   (`annotations/comment-marks.ts`'s header holds the contract). Left:
   - The press on marked words: `CommentMarks` opens the thread itself, from a press
     its surface hears, through `ThreadActions`, so the hand and the press read one hit
     test and the page's click (`composing/surface.ts`) stops asking `markAt`. A
     default-prevented click and one on a control open nothing, a keyboard activation
     reads its own point, and a glide under way stops.
   - The anchor controls and notes, and the contribution controls.
   - The margin rail, a view of its own that reads the inventory rather than keeping
     what it last painted, and the marks through `get` rather than the surface's
     `marksFor`. It reports where it can place a card, which item 10's opening reads.

   _Test first:_ More's `aria-controls` names a labelled group; a contribution control
   inside a message.

10. **Floating panel and status** (`panel/floating-panel.ts`, `panel/*-controller.ts`,
    `panel-state.ts`, `page-status.ts`, `transport/notifications.ts`), with the menu's
    rows (`base/page-controls.ts`) as reports to a provider on the root, which retires
    `panel/page-keys/touch-controls.ts`' `registered`, and `host/sample-child.ts`'s
    `commands` as a root Subscription on the sample port's messages
    (`07_browser/20_document-events.ts`), the item's last step. That step needs a thread
    opened from state: `OpenThread` sets the state of the place that draws the thread,
    the panel's once the panel is under the root or the page's seat, and the sample's
    `thread` request uses it. The opening records which thread the user asked for and
    any reader they asked for. The panel and the page draw from it and from where the
    page can draw the thread, which seats and the margin report. A thread Leaf placed in
    the panel because the page had nowhere to draw it returns once the page can,
    carrying the reply and focus without moving the user. This retires `returnToPage`,
    its last-resort list and retry loop (`records/thread/destination.ts`), and the
    margin's own route for yielding a card (`yieldPreview`). The panel's field hands
    selected words to the comment box as a press is released. From a document listener its own Mount
    holds, it cancels the click the browser may send after a touch tap
    (`claimReleaseClick`, `dom/press.ts`), so that click doesn't press the control now
    under the finger. A click that continues a run presses no control the panel drew
    since the run began. The head line's Resolve and Reopen settle through
    `settleThreadAt` from the panel's controller, because the card's `SettleThread`
    command is private to `ThreadCard` (`records/thread/card.ts`). Under the root they
    keep one settlement operation, and the panel keeps its own landing: the held height,
    the held news it releases, and the next thread or Back. Drawn under the document's root, the panel also retires what
    its own root costs today:
    - it hears the keyboard through the `Keys` relay, which can draw two readings in one
      task, and `tests/write_watch.js` credits that double write (`panelBodyKeyFlip`);
    - its click capture runs ahead of the root, so the height hold and the news landing
      read the panel's state before the press draws;
    - the card stands its reply box in the panel's field by hand
      (`replaceChildren(reply.node)`), until this item and item 6 draw the field.
11. **Remaining chrome surfaces**: drawing (`annotations/composing/drawing-*.ts`,
    `region-selector.ts`), the design legend and inspect label, the writing beacon and
    the surface grip, reactions (`annotations/reactions.ts`, whose palette item 2 moves
    onto the kit's `Popover`), margin bars, floating placement
    (`annotation-overlay/floating.ts`, `panel/page-geometry.ts`'s injected callbacks,
    `dom/css-anchors.ts`, and the margin card's fit writing its transcript's
    `max-height` share on a node the card draws, `thread-preview.ts`'s `transcriptOf()`,
    which becomes a prop the card draws), and page search's highlights, painted from a
    Mount (`annotations/composing/target-picker.ts`). `dom/page-modes.ts` becomes a
    provider on the root that these modes report to, since Draw, Design, target picking,
    page search and area capture are this item's surfaces. The provider is the item's
    last step: the entries it retires are the yields that the panel, the margin card and
    the comment box hear, so it follows items 10, 9 and 6 moving those into the tree.
    Design mode moved whole, its legend and inspect label drawn from views the chrome
    draws (#9604; `annotations/design.ts`'s header). Key badges moved next: each
    vocabulary's hint state is atoms its module owns, its chips a view the chrome draws
    with a Mount that only seats them, and Go-to's and the target picker's keys views of
    their own (#9606; `readings/key-badges/hints.ts`'s header). Area capture, target
    picking and Draw move with the panel and composer they draw into, and the writing
    beacon and the surface grip with the comment box and the thread card that draw them.
    Block controls moved: the view that draws a Source supplies its blocks, drawing on
    each an attribute holding its anchor name, which one rule names it by; Copy and a
    heading's link are drawn by a view the chrome draws while they show, and a heading's
    link also, unshown, while its address holds focus, so Enter there copies it; each
    control's Mount reports its geometry, naming a sticky header's anchor through the
    frame code margin rows share (`cutFrameStyle`); a message's Copy is drawn by the
    message's view; the page-wide discovery and `keepParts` are gone (#9614;
    `records/block-controls.ts`'s header). _Test first:_ a window resize places chrome
    in the same frame; badge and legend work stays near the window; bars follow their
    block as it scrolls.
12. **Document scheduler**, each stage retired with its last consumer. Done so far
    (#9391, #9395): a widget still drawing reports it through Effect UI's collects
    (`Busy`), and its seat draws `aria-busy` on the widget's element;
    `leaf page check --render` looks once the tree has drawn and no widget is busy, and
    again a frame later, saying a finding may describe an unfinished draw when anything
    changed (the maintainer's pick); and the dressing pass after page scripts is gone.
    The data-version mark and the shift watch take the busy report itself, since a
    browser `Root` gives no settled signal (`effect/src/ui/Renderer.ts:822-841`): in the
    guides' form nothing reads `aria-busy` (`04_data/10_component-queries.ts:110`), and
    reading it back off the page would feed a drawn record into the next reading.

    The rest: `base/presentation.ts` (with the `Effect.runCallback` at its edge),
    `state/semantic-state.ts`'s stages and whole-page waits,
    `readings/anchor-resolution.ts`'s `anchoringReady`, `dom/repaint.ts`,
    `readings/presentation.ts`, `afterDraw`, `afterScript`,
    `host/presentation-claims.ts`, and `host/state-application.ts`'s own hold on the
    user's place, which spans only the document stages (the root's `ReadingPlace` holds
    the Effect UI flushes). Until item 17 retires the frame and resize counting with
    `holdRendering`, the check waits through that counting (`rendered`) before its two
    looks, since its sweep, screens and thread readings wait on it after each input, and
    a drawing announced with `pending-task` holds it. Startup's hold on presenting the
    page until its widgets have drawn (`upgraded` and `presented`) goes with the
    widget-region claims, once thread and projection presentation stop waiting on a
    widget's region (item 8). Dropping that hold alone would delete about 20 lines and
    show a reader nothing (a file-editor page counts as shown about 100 ms sooner, its
    text landing at the same moment), but thread placement would stop waiting for a
    widget's late drawing, or the seat would need a second kind of region. Any other
    whole-page wait whose removal would change what the user sees goes to the maintainer
    with a before and after. Static export keeps waiting on the drawing a producer
    announces with `pending-task` (the maintainer's pick), through the root's Layer
    (`host/pending-tasks.ts`), whose hold moves off this item's stages, and off
    `holdRendering` with item 17. lf-sample's Mount mounts its sample through
    `mountSampleEffect`, which announces a frame in view with `pending-task`
    (`widget-api.ts`, `acquireSample`); that announcement goes with startup's wait. Leaf
    publishes new bound data at once and sets the page's data-version mark only once
    every widget whose tag declares inputs has finished its outstanding work, tasks
    included; withdrawing that wait is the maintainer's call. Boot's hand-run Effects
    (`browser/leaf.ts`) go once its steps are Layers the entry launches
    (`01_basics/10_entry-module.ts:36-42`).

13. _After item 8:_ **History, views and the thread address** (`records/history.ts`,
    `records/thread/address.ts`, `records/views.ts`), and the
    version comparison whole (its state and `comparisonLoad` in `features/version.ts`,
    `features/version-comparison.ts`, the version picker and the walk through changes in
    `panel/change-walk.ts`), as a `Command.Service` the root owns with `mode: "switch"`
    (`effect/src/ui/Command.ts:215`), once item 10 draws the picker under the document's
    root and the picker, the return notice (`host/since-seen.ts`) and revision
    activation share its owner. Its fetches, the
    comparison's two reads, revision documents and the shadow rules (`dom/shadow.ts`,
    which thread messages also load) then become Effects over the entry's `HttpClient`.
    Views on Effect state: done (#9660); `records/views.ts`'s header holds the contract.
    One `Views` service in the document's context owns the opening, Leaf's half of each
    switch and the reveals, the member last shown lives in `lastShownAtom` alone, and
    the widget's Model holds the live one; naming a member in the address and the
    traversal reveal (`entryView`) wait on Back and Forward through the Router.
    Revision activation sets `pageSourceAtom` from the comparison's
    owner (`features/version.ts`), and passes the matcher's `drawnAnew`
    (`records/source-revision.ts`) the widget metadata it reads today with `readAtom`; a
    Markdown reading (`records/page-markdown.ts`) holds no widgets and passes none. Once
    the return notice is in components and held news in an atom keyed by thread (item
    8), reading continuity's subscription (`watchReadingContinuity`) goes, and
    components share its atom. Once item 12's presentation coordinator and the
    comparison offer their faults from Effect, `reportFault` has no caller outside a
    Layer, so the runtime's Layer builds the `Faults` queue itself
    (`base/effect-runtime.ts`) in place of `documentRuntimeFor`'s `Effect.runSync`.

    Back and Forward take Effect UI's Router restore (the maintainer's pick): the URL,
    its thread, the window's scroll offset and the Models of re-created components,
    without focus, a selection or how far a card was read. `records/history.ts`'s
    per-entry record, its traversal restore and their Firefox and WebKit fixes go. The
    Router can't yet add a step within the page that leaves scrolling to Leaf's glide,
    or restore the place between two entries whose address is the same
    (`Effect-TS/effect#11899`). Until it can, Back and Forward stay whole in Leaf's
    record, as the maintainer chose over splitting them between the two, and the move
    goes in whole once Effect ships the step. Every
    reload, the reader's own or one Leaf forces (a Leaf update, a revision it can't
    patch in place, startup recovery), lands from one checkpoint the page writes as it
    leaves and only a reload reads: the line, the open thread, typed words, a reply at
    its caret, focus, the selection and open disclosures. Prepaint's carrier of typed
    values holds the checkpoint's values, since only it works before the root starts.
    For reloads, the idiomatic form would be the Router's restore alone; the maintainer
    kept the exact place instead. The Router alone would save the checkpoint, about 200
    lines, and lose the line and caret on about 170 of the maintainer's own reloads a
    week.

    How far typed words carry is the maintainer's pick. A failed page is readable but
    takes no typing until it recovers by reloading. After a reload, or a draw that
    replaces the field they are in (`records/typed-words.ts`), typed words go back in
    place only into a field with an `id` or into Leaf's own editors; other words move
    once to the page's draft, recorded with their line breaks as the reader types. A
    revision that would overwrite active writing waits (`records/leaf-root.ts`'s
    `retains`); other revisions apply at once. Revision admission
    (`annotations/composing/engagement.ts`) moves with the version owner, as a reading
    through `get` that the owner's switch waits on, once item 6 makes the drafts it reads
    (`draftOf`, the reply drafts) atoms and `UserInputs.edited` is something a reading
    can follow. The state feed's recheck of a waiting revision on each heartbeat and the
    deferred reload's `whenNotTyping` go with it, so a waiting revision applies as the
    writing ends rather than at the next heartbeat, up to 2 s later. Leaf names no
    field by `name` across documents, replays no rich markup and keeps no caret
    encoding of its own. The rest of the handoff goes (`version-continuity.ts`'s
    `captureHandoff` and `keepReplySession`, `document-arrival.ts`'s `acceptHandoff`,
    `restorePointer`), and with it what only the handoff keeps: an inner scroller's or
    bounded region's place, an open popover, the version comparison, the pointer's place
    and a resolved thread's reply session, which a reload Leaf forces then loses as the
    reader's own does. _Test
    first:_ views in holders without an `id`, and each part of the place a reader's own
    reload keeps (line, open thread, a reply at its caret, focus, selection) that no
    test covers yet.

14. _Parallel:_ **Registrations from Mounts**, the rest. The reading-region registry and
    the reader's region in `readings/reading-regions.ts` (`regions`, `byHost`, `byBody`,
    the transition, input and press listeners and the region ids they keep) become state
    a root-hosted provider keeps, once their readers (reading keys, continuity, landing,
    the margin) read it in components. After item 15, the `watchArrivals` callers
    `records/native-content.ts` (links, folds and spoken prefixes a widget draws) and
    `dom/root-headers.ts` retire as each package's view draws those marks and holds its
    header from a Mount. Reach's one watch (`dom/reach.ts`) goes. `dom/scrolling.ts`'s
    `watchLayout` keeps its `watchOwner` release: it follows any box the reader scrolls,
    which no view need hold, and makes a box that leaves the document and returns a
    fresh one, so the reader's first scroll in it is theirs and their reading place
    stays where they scrolled. Each view that draws a scroll surface holds it from its
    own Mount, as `asReadingRegion` does: the authored tree for an element with the
    page's `lf-scroll` class, and a package for a `data-lf-scroll` box its dependency
    builds. Markup a page script writes gets no sticky-header slots or continuation
    paint, since Leaf serves what its views draw. _Test first:_ words drawn from data
    name the snapshot they show across a keyed revision. _Guides:_
    `07_browser/10_mounts.ts`.
15. _Parallel:_ **Bundled widgets and `lf-suggestion`**: imperative DOM, read-back of
    drawn DOM, impure `init` and `view`, module tables and stateful Mounts in
    `packages/` and `browser/widgets/lf-suggestion.ts`, and the widget-to-Leaf channels
    that copy functions onto hosts or name an element in an event. Each widget draws its
    own Copy control and spoken prefix (the maintainer's pick), so `data-lf-copy`,
    `lfCopy`, `lfBar` (`effect-widget.ts`) and `data-lf-quiet` (`extending-leaf.md`)
    leave the package interface, and the page-wide watchers that draw from them go with
    items 11 and 14. No Leaf part sits on a widget's root, the most idiomatic end form
    (the maintainer's pick), since every job a part there would carry now has an owner
    of its own (steps A to C). A Leaf part goes only where its Mount works on the box it
    decorates, as the kit's `ScrollArea` root part does: the reading region
    (`ReadingRegions`) on a box that scrolls or is bounded, applied by whoever draws
    that box, and the walk stop a walking widget applies to each stop
    (`records/walk-position.ts`).
    - **A. Delivery and output**: done (#9299); `host/widget-seat.ts`'s header holds the
      contract. What a widget tells Leaf lives in its seat's scope and depends on no
      element. One bridge remains: a reader of the drawn rows that finds rows no comment
      can name tells the seat through the widget's element (`refuseData`), until it
      names the drawing through item 4's readings.
    - **B. Drawn data and physical targets**: done (#9237, #9315, #9416, #9449). The
      headers of `records/projection/data.ts` (a datum's marks, and when a comment on it
      is outdated), `readings/references.ts` (how a service finds its caller's drawing)
      and `readings/widget-reveals.ts` (how travel asks a widget to draw a place) hold
      the contract. Readers find the rows a widget drew through the walk (`widgetData`),
      never through a cache of the rows the page once drew, which would be a second copy
      of the widget's state. A widget's options say what stands in for a key it hasn't
      drawn (`standIn`) and what it calls a datum (`datumLabel`).
    - **C. Authored occurrences, regions and focus**: done (#9440, #9454, #9474). Each
      drawn element, a widget's `<tag>` included, names its Source in one property
      (`withSource`); a box gets its reading region from whoever draws it; a visual
      widget says `layoutChanged` itself after each draw that moves its parts; each
      diff's parse is derived from its data (`parsed`).
    - **D. The tags**: done (#9481); `host/widget-seat.ts`'s header holds the contract.
      Each widget draws its own `<tag>` as the root of its `Component.lazy` child (the
      maintainer's pick), and its loading and failure views draw it too, through
      `drawRoot`; until the widget's code arrives, its authored words show inert and
      nothing in it takes focus or typing. A widget lives exactly as long as Leaf's view
      draws it (`extending-leaf.md`, "Connection and Effect lifetimes"). Kept values are
      one `Atom.family` keyed by id, name and scope (`state/tab-store.ts`).
    - **E. The deck's opening**: done (#9501); `records/views.ts`'s header holds the
      contract. A views widget opens on the member its props name: `openingOf` decides
      it for the seat's `activeView` and for `viewsOf(holder).opening()` alike, taking
      the last member shown on this page, then the URL fragment,
      then the tab's saved member (a reload counts the saved one first), and otherwise
      the widget opens its first member. `lf-deck` reads no store. Each holder's saved
      member is its own entry in the tab's store (`lf-open:<id>`, item 20 C).
    - **F. The census lists only old architecture**: done (#9515);
      `dev/leaf_dev/commands/effect_census.py`'s header holds the classes. A Mount's
      work on the box it stands on, the platform's parser on a detached `<template>`
      and memos keyed by props are listed apart from the old architecture. A Mount that
      reaches into nodes the view drew still counts, and one that reaches its box
      through a ref moves onto the box it fills before the census credits it. A
      reading keyed per widget is one `Atom.family` member keyed by a plain value,
      which `UiAtom.family` takes as Effect UI's guide writes it, so no key cache
      stands beside it (#9519).
    - **G. The dial's turn**: done (#9509); `packages/detail/widgets/dial.ts`'s header
      holds the contract. The dial reads its page from Source, its turn is a Model
      target that one Mount follows, and the reader's place is held on the turn's own
      draw; its reading times count the authored words only.
    - **H. The open member by id**: done (#9612); `lf-deck.ts`'s header and
      `lib/held-member.ts` hold the contract. The deck holds the card it shows by its
      Source `key` and the comparison its recording by its id, so a revision that keeps
      them drawn leaves the reader on their member, or on the one after it where it's
      gone (`heldMember`).
    - **Then, by interaction.** Once step F takes a Mount's own-box work, memos and
      template parsing out of the count, what the widgets' census lists is old
      architecture:
      - the board card: done (#9617); `lf-board.ts`'s and `lf-card.ts`'s headers hold
        the contract, and `lf-options` hears `--choose` in a Mount that holds nothing;
      - reaching into what `drawSource` drew, which needs a way to reach a node
        `drawSource` draws, since `DrawOverrides` gives none. The deck's swipe waits on
        it and on item 13, since its motion Mounts work on the authored card in view;
      - the text document's listing: done (#9538); `lf-text-document.ts`'s header holds
        the contract. Its rows are keyed children, one element per line, in runs the
        browser draws only in view, so a line a revision leaves alone keeps its node. A
        line the revision rewrites takes only its changed words, so a selection outside
        them stays. Three rarer revisions lose a selection (the watch's call, which the
        maintainer may reverse): one that grows a run past 256 lines, twice a full run,
        by inserting inside it, for a selection in the stretch that splits off, since
        keyed children match only within one parent; one that adds and removes more
        than 1,000 lines in all, which the line walk treats as a new text; and, as
        before, one that deletes the first of two identical lines, for a selection on
        the second;
      - the drawing Mounts: done (#9544); `shadow-stage.ts`'s header holds the stage
        contract. The chart's Mount stands on the box Plot draws in and each trace
        capture's Viewer on the source image it draws beside, and the census counts
        the stage `shadowStage(box, …)` builds as its Mount's own drawing;
      - the behaviour Mounts that reach nodes their view drew through a ref. A Mount
        works on a node by standing on it, and tells whether an event came from another
        node by the event's path, as the kit's `Dismissal` does; a ref stays for a
        Command, the only place the kit looks one up. Done: the motion study's controls
        (#9564), the gloss card (#9566), the trace's review gestures (#9565), the table
        of contents (#9579), the tabs' strip (#9570), the shot (#9582), the code's bar
        and playhead row (#9586), the sample (#9588) and each trace capture's Viewer,
        which stands on the capture's source `<img>`, decoded first, while focus stays
        on the image viewport (#9634); the file tree's and the timeline's lookups are
        Commands. The draft's editing: done (#9616); `lf-draft.ts`'s header holds the
        contract. The Model owns the words while the draft edits, the view draws
        `leaf-text` through a binding of its `value` and `readOnly`, and each Mount
        stands on the node it works on;
      - the widgets' `.closest("lf-…")` climbs to their own `<tag>`: done (#9633). The
        deck's and the playground's presses keep `.closest`, the kit's own form for
        telling a nested copy's events apart; the file editor's moved to its
        controls' handlers; the filter's is deleted; the motion study's recordings and
        the playground's membership are queries. The widgets with no generated sibling
        draw their children in their own `<tag>` since step D;
      - the chart's focus ring, focus repair, editors a Mount builds, suggestion
        emphasis, the deck's swipe, stepping by key, search counts, options, counter
        ids, which `h.id` replaces, and the trace's `settle`, a memo whose work belongs
        in `onPropsChange`;
      - visual parts (`lfParts`, in the chart, diagram, timeline and trace), whose
        successor this plan settles before they move: what a widget tells Leaf depends
        on no element (step A), and Leaf asks the widget to reveal, find or focus a
        part.

    _Test first:_ a comment on a datum whose key a revision reuses or makes ambiguous
    stays detached; a revision that reorders a deck's cards leaves the reader on their
    card.

16. **Per-key readings of bound data**: done (#9190); `host/data.ts`'s header holds the
    contract.
17. **Frame pass and testing idioms**, last: `lib/frame-pass.ts`, `base/rendering.ts`'s
    frame and resize counting with `holdRendering`, the render check's waits on it
    (`rendered`) and `dom/arrivals.ts`'s `paintsAsked`, which names the widget a page
    whose counting never settles is still asking for a paint, packages' `nextRender` and
    `sizeObserver`, `js_lint.py`'s refusal of raw `requestAnimationFrame` and
    `ResizeObserver`, and tests that stub frames, timers or `Date.now` where `HtmlScene`
    and `TestClock` serve. _Test first:_ an endless animation never holds inspection
    open.
18. _After items 11 and 15:_ **Application state as a stream query, gestures as
    Commands**, once every surface that issues a gesture or draws its result is in the
    one root, since a send fails with no provider above its sender and the queue orders
    only the runs of one instance. `ServerReading`, a `Query.StreamService`, follows the
    state feed's readings, and `RecordGesture`, a `Command.Service`, sends each gesture
    from the `Gestures` provider on the root, as the ideal describes. Every gesture
    moves in one PR, since gestures in the old ledger and in the Command would lose
    their order relative to each other. Retires the ledger half of
    `state/semantic-application.ts` (`LIFECYCLE`, `settled`, `markDrawn`,
    `accept`/`refuse` and the refusal cascade), `records/pending/`, `host/delivery.ts`,
    `base/snapshot.ts`, `host/state-application.ts`'s `accountPending`, `inHand` and its
    `afterOwedFrame` wait, `host/state-feed.ts`'s read slot and admission,
    `state/widget-reading.ts`, and `state/context.ts`'s `runtime` and `runtimeAtoms`,
    which are folds of the server's reading. The feed's source stream waits for this
    item, since its re-read rule compares against readings from every source, POST
    answers included. The folds, tail completion, revision install, the drafts store and
    ⌘Z history stay. Root `AGENTS.md`'s invariant ("The document starts state; the log
    changes it") and `browser/runtime/AGENTS.md` ("One writer for each fact") change
    with it: the browser follows the server's readings as one stream query, newest kept,
    which each gesture's Command patches from issue until it fails or a reading holds
    its receipt, and readers fold authored state with that patched reading. Branch
    `agent-a7d882d5fd25a19c4` (`browser/runtime/host/gesture-reading.ts`) moves
    `lf-options`' picks onto this form, leaving its "Another option" field on today's
    path. _Test first:_ a gesture's Commands run in the task that handles it; an
    appended reply draws once when a reading holding it arrives before the POST's
    answer; words typed into an option's "Another option" field come back after a
    refusal, and a `pagehide` still delivers them.
19. **Focus rings from the browser**: done (#9476). A control rings by `:focus-visible`,
    a shadow host such as `leaf-text` by its own `:focus`, and a box that rings or
    reveals for focus inside it, such as a choice or a message's controls, reads that
    focus with a `:has()` in its own compound, since no browser has a keyboard-only
    `:focus-within` (what that costs: `css-no-has-focus` in
    `src/leaf/source/css_lint.py`). A frame's ring follows `shownFocus`, which
    `lf-sample` reads, and a face's geometry is `dom/focus-box.ts`'s.
20. **The running app's half of the startup scripts**, _parallel_. Steps C and D move
    each piece with its readers.
    - **A. Input tracking.** Done (#9531): the controls the user changed, the exclusive
      groups and the fields that held a password are a service the document's core
      provides (`dom/user-inputs.ts`, `UserInputs`), heard by scoped native listeners
      from before the root draws, since the interaction log reads it from boot and
      Effect UI's subscriptions carry no `beforeinput` or raw event path. A field its
      author wrote as a password stays secret after a show-password control makes it
      text. The carry, the arrival and revision admission look the service up until
      their own items move them into the tree, and delivery writes `data-lf-live`.
    - **B. A sample's traffic and appearance.** Done (#9512): a Layer the root provides
      holds the port and its incoming stream (`base/sample-port.ts`), a root
      Subscription hears the host and Commands reply (`host/sample-child.ts`), and the
      offer's settings arrive as the root's initial data, which a `beforeCommit` Mount
      puts on `<html>` from the first draw. The document root's head is on and holds
      authored `lang` and `dir`, which delivery marks as its own (`HtmlHead.marker`) so a
      revision that removes one stays removed. Bootstrap keeps the handshake and a
      startup fault; the host retires a failed sample's frame and says what failed in
      its own status. `host/sample-child.ts`'s `commands` ride the Subscription with
      item 10.
    - **C. Storage.** Done (#9560, #9600); `state/storage.ts`'s header holds the
      contract. The user's preferences, the tab's and the writing place's state are each
      an entry atom over a `KeyValueStore` that its own store's `Atom.runtime` acquires,
      the tab's and the writing place's prefixed by the page's scope, in memory on a
      sample page or where the browser refuses storage, so the page still starts. A
      preference reads its key again when another tab writes it, which retired the
      `lf-stored` event. Each owner's state is its entry, read on first use, so the boot's
      restore steps went; an imperative owner holds its entry through `stateOf` until its
      item moves it into a component, and Design mode's live atom and its entry stay two
      until item 11 makes the page-mode slot a provider. The reload checkpoint stays
      prepaint's (`lfCheckpoint`, "Before the entry module can run").
    - **D. Root attributes.** Each runtime writer of root attributes moves with its
      item (`readings/presentation.ts` and `host/data.ts` with item 12,
      `dom/root-headers.ts` and `readings/content-layout.ts` with item 14,
      `transport/traffic.ts` with item 18), and the registry revision activation reads
      to tell the runtime's attributes from the author's goes with the last, with its
      census exemption.

## Open maintainer decisions

- **Deferred:** whether the published site emits pre-JS static HTML for `docs/` and
  `leaf.page` (`dev/leaf_dev/commands/site/_build.py`).

## Upstream Effect defects

Tracked: `Effect-TS/effect#11584`, `#11759`, `#11760`, `#11899`; standalone-reproduced ledger
entries go out in maintainer-approved batches (`browser/AGENTS.md`, "Renderers").
Unverified candidates: a deeper Effect Atom reading a stale parent in a diamond (4.2.x),
`HtmlSubscription.keySequences` giving two nested components' key to the inner one
whichever had focus, `Atom.kvs` reading its key only once and storing its default
under a missing key (`state/storage.ts`, `preference`), and `open(true)` drawing a
non-modal dialog through `show()`, which moves focus into it, so a dialog drawn open on
load takes the page's focus (`internal/dom.ts`, `showDialog`; `lf-sample` sets the
`open` attribute instead), and `Renderer.onFlush` hearing every write to the tree, so a
FLIP Mount in a one-tree app measures on every draw anywhere (`lf-board.ts`'s
`MoveCards` keeps each card's last box instead).
