# The browser runtime

This file holds the browser runtime's module boundaries, fact and question owner tables,
startup sequence, and runtime checks (`../leaf.js` and `browser/runtime/`). Browser-wide
interface, style, widget and renderer rules stay in `../AGENTS.md`; keyboard commands,
bindings and scopes live in `dom/keyboard/AGENTS.md`.

## Contents

- [Runtime ownership](#runtime-ownership)
  - [Import layers](#import-layers)
  - [The library of shared web code](#the-library-of-shared-web-code)
  - [One writer for each fact](#one-writer-for-each-fact)
  - [One answer for each question](#one-answer-for-each-question)
  - [Facts both runtimes know](#facts-both-runtimes-know)
- [Startup and presentation](#startup-and-presentation)
- [Working on the runtime](#working-on-the-runtime)

## Runtime ownership

`../leaf.js` boots the page: it prepares the document, loads the optional annotation
overlay, calls `application.js` (`mountApplication`, the private top-layer composition
root imported only by `../leaf.js`), and attaches and mounts the owners in the order
"Startup and presentation" lists. Classic
scripts run before any module. `prepaint.js` runs inline in every document,
served or exported. It marks the interactive document, restores native reading state
and reports startup failures. Content remains readable while modules load; controls
activate through their owning widget lifecycle. A failure removes the interactive mark
and names the reason in `data-lf-startup-error`.
`bootstrap.js` runs in a served page only, marks the live document, connects
sandboxed samples and shows a startup failure.

Of the runtime, content modules import only the paths the kernel registry's
`$public-modules` lists. `module-authoring.md` says which to use, including for a
widget that also runs off Leaf, and defines these boundaries. Owners import stable
capabilities directly ("Import layers"). When constructed, they receive the
collaborators whose construction order or lifetime `application.js` owns. Runtime
owners and public facades reach the mounted application through
`host/mounted.js`. The
projection, thread and pending models import no DOM or application services.
`../../.config/dependency-cruiser.mjs` enforces these boundaries, eslint the runtime's
import layers ("Import layers"), and knip (`../../.config/knip.js`) rejects import cycles.
Each reads the paths modules import, so imports use literal paths; only the widget and
interaction loaders compute theirs.

Each module owns one concern and states it in its header, so read the headers to find
an owner (`find browser/runtime -name '*.js' | xargs head -n 3`). "One answer for each
question", below, indexes the owners a caller asks, and `dom/keyboard/AGENTS.md`
covers the keyboard's, in `dom/keyboard/`, `readings/key-badges/` and
`panel/page-keys/`.

`lib/frame-pass.js` runs every rendering callback in one pass per frame, the
runtime's and each package's alike, and `base/rendering.js` counts that work in the
settled reading. Schedule through the pass's `nextRender`, `nextFrame`, `cancelRender`
and `sizeObserver`; lint refuses the browser's own, except `requestAnimationFrame` in a
package, which is for motion that may run until the user stops it, such as playback,
and which the settled reading doesn't count. Nothing schedules a second pass beside it:
callbacks on two passes would paint a frame apart. A rendering callback does its layout reads before its writes, since
a read after a write forces a synchronous layout. `getComputedStyle` forces style, and
in Chromium so can a read of the page's selection, such as `rangeCount`. Judge such a
read by the input's cost through the frame that shows its result, measured with the
read moved: it costs nothing where the next reader would lay out the same content
anyway, and costs where it lays out again, lays out hidden content or delays that
frame. On a Leaf page a
forced style also lays out whatever in `body` is out of date, a closed tab's panel
included: `body` is a size container, and a size query reads it
(notes/browser-support.md, "A style read lays out a size container's contents").

A box that follows page content is positioned by CSS, with an anchor, a sticky offset
or a scroll timeline, because a scroll handler trails the scroll by a frame. Paint over
the page's targets goes through `paintSet` in `readings/target-paint-geometry.js`. What a scroll
changes that CSS can't follow is read again when the scroll ends (`watchScrollEnds` in
`dom/arrivals.js`), unless the reader would see it wrong until then. Such a reading is
taken at each scroll and writes only where its answer changes, as the solve of a
floating box an edge holds in does (`annotations/annotation-overlay/floating.js`), and the paint
that follows whether focus is in sight (`readings/user-place.js`, through `dom/geometry.js`
`whenChanges`).

Effect UI owns view bindings and skips unchanged values. For imperative writes outside
those bindings, use `keeps` in `lib/keeps.js`, whose header says what a redundant
write costs. Give each value one writer, since two owners that set it in turn rewrite
it whenever either paints. Checks: `tests/write_watch.js`
fails a write that changes nothing, and `scroll_findings` in `test_page_fixture_renders` fails a
value a scroll rewrites on every step.

A page's state depends on its present conditions, not on the path that led there.
Resized back to an earlier width, the page shows what it showed at that width; a
surface opened and closed leaves no extra nodes or listeners; a page nobody touches
writes nothing and requests no frames. So whatever sets a state also clears it when the
width or gesture behind it ends, and an absent value is a missing attribute, which
`keeps` writes for `null`. The margin departs from this by design, since a new row fits
around the rows already there (`margin-layout.js`). `test_page_fixture_renders` checks
these rules on every corpus page.

### Import layers

The runtime's modules stand in import layers, and a module names only modules of its
own layer and of the layers below it, whether it imports them or names their types.
Each layer is a directory of `browser/runtime/`, apart from two. The entry points and
the private composition root (`application.js`) form the top layer at the runtime's top
level, since pages, packages and the server load entries by served path and
`application.js` constructs owners across all layers. The library (`lib/`) keeps its
served path and belongs to the bottom layer.
`runtimeLayers` in `../../eslint.config.mjs` lists the layers and says what to do when a
module names one above its own.

### The library of shared web code

Web code that packages share with one another or with the runtime has one home that
any of them can import, so that no package copies it and it adds nothing to Leaf's
interface. `lib/` is that home. It holds code that keeps none of the page's
state and calls nothing of Leaf's, such as a time axis's ticks or the words for a
thrown value. A function that reads the page's state, the registry or anything else
Leaf composes into a page is not library code, and stays in its owner behind
`widget-api.js`, which gains a name only as `../../packages/AGENTS.md`, "A widget's need of
Leaf", says.

- A library module imports only `/vendor/` bundles and the modules beside it, so it
  loads in a document Leaf didn't compose (lint, the library's block in
  `../../eslint.config.mjs`). Where it needs a stateless helper of the runtime's, the
  helper's module joins the library, and the runtime imports the helper from there.
- The runtime imports a library module by relative path. A package, a page and a
  render check import it by its served path, `/runtime/lib/<module>.js`.
  `$public-modules` in `kernel-registry.json` admits a package's or a page's
  import, and lists every module of the directory
  (`../../tests/runtime/widget-api.test.mjs`).
- A module holds one concern, and each importer names the module that holds what it
  needs. Nothing in the runtime re-exports a library module, so neither `widget-api.js`
  nor `check-api.js` passes the library on (lint, the same block and
  `ownerRuntimeSyntax`).
- A prepared installation compiles the whole library into the chunk every page loads
  (`portableHomes` in `../../build/runtime-bundle.mjs`). So a library module imports
  lazily any `/vendor/` bundle the page's boot doesn't already load.
- A module's header and doc comments are its whole documentation. The package references say
  where the library is and describe none of its functions.

### One writer for each fact

Each mutable fact has one authority and one writer in the browser. The application
publisher, `applicationState` in `state/semantic-state.js`, combines authored state, the
server's latest state and this tab's unresolved work into the one state every component
reads (root `AGENTS.md`, "The document starts state; the log changes it"):

| Fact                                                                                                           | Authority                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| authored widget state                                                                                          | the validated source markup, captured before upgrade                                                                                                                                                                                                                                                                                                                                          |
| external data                                                                                                  | the latest page data; Leaf sets each bound source on the property its input names (host/data.js)                                                                                                                                                                                                                                                                                              |
| version shown                                                                                                  | the revision the delivery prelude names; a newer revision with the same executable identity patches in place, and a different one loads a fresh document                                                                                                                                                                                                                                      |
| accepted history                                                                                               | the server's event log and its `/api/state` answer, which the publisher adopts whole; an answer to a request naming the reading the tab holds may carry only the changes since, which the reader applies to that reading first (`completeState` in `transport/layer-client.js`); each answer has one `through_seq`, and a version comparison asks `/api/view` at the sequence already applied |
| unresolved browser work, refusals included                                                                     | the publisher's one ordered list; the server records no refusal, since the condition behind one can change while the user's words stay the same                                                                                                                                                                                                                                               |
| threads, workflow, attention, obligations, to-dos, activity, unread                                            | the server's state, which the browser selects without folding again (obligations: `records/obligations/model.js`); the browser adds only its own unresolved sends, what its unresolved gestures' widgets say of their own obligations (`awaits`), and the versions it is marking read                                                                                                         |
| what waits on the user and on the agent                                                                        | the server's `served_state.queues`, which `page state` prints; the publisher adds this tab's sends (`localQueues`)                                                                                                                                                                                                                                                                            |
| the machine's other live pages                                                                                 | the server's `/api/pages` answer, read again only when a news look names another pages reading than the one last asked for (`host/live-leaves.js`, `hearPages`); it keeps no consistency with the page's own reading, and nothing this page reads waits for it                                                                                                                                |
| the user's unsent drafts                                                                                       | the page server's drafts (`src/leaf/serving/drafts.py`), read again when a news look names another drafts store or version than the tab holds (`records/drafts.js`, `hearDrafts`); the tab's own copy holds only words the server hasn't taken yet                                                                                                                                            |
| what the DOM shows                                                                                             | the presentation coordinator's renderer tickets and preparation regions                                                                                                                                                                                                                                                                                                                       |
| when a document-wide renderer paints                                                                           | the fixed stage sequence `DOCUMENT_STAGES` in `state/semantic-state.js`                                                                                                                                                                                                                                                                                                                       |
| where each thread's passage is                                                                                 | `records/thread/anchor-placement.js`, resolving its anchor in this version                                                                                                                                                                                                                                                                                                                    |
| the line inside a target that a comment sits by                                                                | `readings/pointed-place.js` (`placePoints`); presentation only                                                                                                                                                                                                                                                                                                                                |
| the side and line a comment box and its thread card sit by                                                     | `annotations/annotation-overlay/comment-placement.js` (`commentSide`)                                                                                                                                                                                                                                                                                                                         |
| whether a margin row sits in the rail or as a pin, and where                                                   | `annotations/annotation-overlay/margin-layout.js`                                                                                                                                                                                                                                                                                                                                             |
| what a scroller shows, what a surface covers, what sticky headers cover, how much of the window the page shows | `dom/geometry.js` (`visibleBand`, `declareCover`, `declareRestClip`, `shownWindow`, `seenRect`, `growthIsSeen`)                                                                                                                                                                                                                                                                               |
| live page search state (`open`, `query`, `finding`, `active`, `matches`)                                       | `state/page-search.js` (`PageSearch`), written solely by `annotations/composing/target-picker.js` into the document's shared `AtomRegistry` (`base/effect-runtime.js`)                                                                                                                                                                                                                        |

Add no second cache, pending map, replay list or DOM attribute as another source for
one of these facts. A rendering may expose state, such as `data-lf-state` for CSS and
render checks, but no code reads it back.

A presenter (`regionPresenter` or `applicationPresenter` in
`state/semantic-state.js`) follows what it reads, a part of the state it selected or
a state atom such as the clock, and its comment says which changes repaint it. So
each value of Leaf's own that a presenter's output, or a view's, depends on is read
through a selector of the state or, where no selector covers it, held in a state
atom (`createStateAtom`, `base/state-atom.js`), and a value derived from those is
computed where it is read. No new Preact signal is added; an existing one stays
until its readers move. The code that changes such a value publishes the state or
sets the atom, and calls no renderer. A change to the page that every document
region may show is presented with `presentDocument()`.
Document-wide renderers paint in the fixed stage order `DOCUMENT_STAGES` in
`state/semantic-state.js` declares. Code that needs the DOM a change leads to waits
for the presentation that writes it, and decides no renderer's order: a region's
`committed()` for what its synchronous paint writes, and `whenDocumentPresented()` for
the document pass, which includes the work each presenter's paint awaits.
`whenApplicationPresented()` also waits for work registered apart from the presenters,
such as a widget's asynchronous preparation or a gesture that holds part of the page
until it ends, as a drag does.

When a revision replaces the document, a node the patch didn't rewrite keeps its state,
and `records/carry.js` carries the value, focus, caret and scroll of an element with an authored
id. A module keeps any other state in its own store under the element's id. Delay the
revision only for a gesture in progress that has no value to carry, such as an open
composer or menu (`features/version.js`).

State a module keeps for one press, one open view or one connection lives in one
record that starts when the press, view or connection starts and is dropped when it
ends, rather than in variables the module resets by hand. A module keeps its record
against the press through `dom/press.js` `pressRecords`. Where that state passes
through phases, the module keeps one record per phase. Each resource a phase opens, such
as a watch or a scope, is a field of the record whose end releases it: the phase's own,
or the live root's when it outlasts the phase. Ending a record then releases every field
it holds, where a separate variable needs a reset at every place the press, view or
connection can end.

### One answer for each question

A question the runtime asks in many places has one owner, which every caller asks,
since a second copy drifts from it at the edges, such as under a stuck header or in a
shadow tree. Before writing or approving a predicate or measurement, look for its
question in `../AGENTS.md`, "The browser answers first", and then here. A change that creates an owner
adds its row. Rows marked _lint_ are enforced in `eslint.config.mjs`, whose packages'
block names what a package answers with the browser's own call instead.

The table serves the runtime's own callers. A row is no reason to export its owner to
packages: a widget answers with the browser's own call or its own code, and asks Leaf
only for what Leaf alone holds (`../../packages/AGENTS.md`, "A widget's need of Leaf").

| Question                                                                                              | Owner                                                                                  |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| What is focused, inside open shadow trees or through a held label press                               | `dom/focus.js` `focused`, `focused(tree)` (_lint_)                                     |
| Whether keyboard input currently reaches this document (focused, and not inside a child frame)        | `dom/focus-targets.js` `documentHoldsKeys`, `onDocumentKeyboardFocus`                  |
| Whether the user is inside a scope, across shadow trees and slots                                     | `dom/focus.js` `currentLocationIn` (_lint_)                                            |
| The user's working place, read before something borrows it and handed back after                      | `records/history.js` `readPlace`, `returnPlace`                                        |
| How the document arrived and which continuity, fragment, thread or draft route owns arrival           | `records/document-arrival.js` `readNavigationKind`, `resolveDocumentArrival`           |
| Which thread view an entry of session history shows, the `?thread=` its URL names                     | `records/thread/address.js` `createThreadAddress`                                      |
| The link that opens a message's thread on that message                                                | `records/thread/address.js` `messageLink`                                              |
| Which member a widget shows of several, its name in the address, and the user's place in each         | `records/views.js` `viewsHost`, `entryView` (widgets use viewsOf in effect-widget.js)  |
| Where the user's caret stands, and its element, through open shadow trees                             | `dom/native-selection.js` `userCaret`                                                  |
| The user's selection where the page draws it, anchor first, to hold across a change or hand back      | `dom/native-selection.js` `drawnEnds`                                                  |
| The page place focus or the caret identifies, or none                                                 | `records/current-target.js` `currentLocationOrigin`                                    |
| Where a page walk starts, whether the user is on a stop or at it, and how each walk steps             | `records/current-target.js` `walkOrigin`, `stepFrom`, `stepWalk`                       |
| The obligation the user is in, answered or not, and the question a thread's view asks them            | `records/current-target.js` `obligationIn`, `questionAsked`                            |
| Which of two nodes the reader reaches first, across shadow trees, alone or in a sort                  | `lib/shadow-tree.js` `renderedOrder`, `renderedOrdering`, `byRenderedOrder`            |
| What stands for a node in one tree: the node, or the host of the shadow tree holding it               | `lib/shadow-tree.js` `hostIn`                                                          |
| Whether a node is inside another across shadow trees                                                  | `lib/shadow-tree.js` `under`, `renderedUnder`, `composedParentNode`                    |
| Order and containment along another climb of the tree, as the page reading's own order is             | `lib/shadow-tree.js` `alongClimb`                                                      |
| The next element in a walk; Chromium keeps each `children` or `childNodes` list for its node's life   | `firstElementChild` and `nextElementSibling`, or `firstChild` and `nextSibling`        |
| The nodes a node draws as its children, through the shadow roots the walk names (`rootOf`)            | `lib/shadow-tree.js` `eachRenderedChild`, `eachRenderedElement`                        |
| The elements a selector matches at or under a root, the root first: what each pass over markup reads  | `base/elements-in.js` `elementsIn`                                                     |
| Put the user on an element, saying what moved them                                                    | `dom/focus.js` `focusDestination(node, cause)` (_lint_)                                |
| The ancestor box that shows a control's focus (`--lf-focus-box`)                                      | `dom/focus-paint.js` `focusBox`                                                        |
| Move a node, keeping the user's place in it                                                           | `dom/dom-move.js` `move(parent, node, before)` (_lint_)                                |
| Make a list of nodes, some already placed, a parent's children                                        | `dom/dom-children.js` `setChildren`                                                    |
| Whether a control takes typed letters                                                                 | `dom/focus-targets.js` `typesText`, `takesLetters`                                     |
| Whether the user is typing (focused in text entry or IME composing), and waiting until typing ends    | `dom/focus.js` `isTyping`, `whenNotTyping`                                             |
| Which keys the focused control keeps from Leaf's commands, a widget's typeahead included              | `dom/keyboard/text-entry.js` `nativeClaimAt`                                           |
| Which keys move a caret, and whether a key is Select All                                              | `dom/control-selectors.js` `CARET_KEYS`, `selectsAll`                                  |
| Native and ARIA press selectors (all presses, or directly operable controls without wrappers)         | `dom/control-selectors.js` `PRESSES`, `DIRECT_PRESSES`                                 |
| The text of a control's `<label>` and `aria-labelledby` labels, excluding the control's own options   | `annotations/preview.js` `labelText`                                                   |
| The keys that would make a command's press now, as a chip shows them                                  | `dom/keyboard/control-keys.js` `commandKeysNow`                                        |
| A hint map's walk and choose rows                                                                     | `readings/key-badges/hints.js` `createHintSession`                                     |
| Whether focus is where the user is: seen where the glides leave it, or a slide taking them to it      | `readings/user-place.js` `focusPlace`                                                  |
| What the user reads where focus isn't where they are, in their column                                 | `readings/reading-place.js` `pageReadingBlock`                                         |
| What stands at the reading line, and holding a node across a change anchoring can't keep still        | `readings/user-place.js` `readingAt`, `holdPlaceOf`                                    |
| Holding what the reader reads across a module's own change that hides it                              | `readings/user-place.js` `holdPlace`                                                   |
| Whether a click came from the keyboard                                                                | `base/pointer.js` `pressIsKeyboardActivation`                                          |
| Whether a press is a plain primary-button press with no modifier                                      | `lib/keys.js` `plainPress`                                                             |
| Which arrow means back along a row, in its text direction                                             | `lib/keys.js` `rowArrows`                                                              |
| Whether any of a node is in front of the user                                                         | `dom/geometry.js` `seenRect`; past the chrome's covers, `shownRect`                    |
| Whether a box, one with no height included, stands wholly above or below the window                   | `dom/geometry.js` `outOfWindow`                                                        |
| What the user sees of a node where the glides under way leave it, or as they carry it toward the view | `readings/scroll-containers.js` `seenGlided`, `seenLanded`, `seenAhead`                |
| Land the glides under way for a key whose work reads the page where it stands                         | `dom/scrolling.js` `landGlides`                                                        |
| Whether a size change there would move what is seen                                                   | `dom/geometry.js` `growthIsSeen`, `growthAfterIsSeen`                                  |
| When a reading of what is seen starts or stops holding, or holds for none of some nodes               | `dom/geometry.js` `whenChanges`, `whenNone`                                            |
| When the chrome changes the room it leaves a box placed over the page                                 | `dom/geometry.js` `watchCovers`                                                        |
| How much of the window the page shows                                                                 | `dom/geometry.js` `shownWindow`                                                        |
| The window's box, less its scrollbars                                                                 | `dom/geometry.js` `layoutWindow`                                                       |
| Whether a box shows what it holds, not only its own box as one hidden until found does                | `dom/geometry.js` `showsContents`                                                      |
| Whether the page shows a node at all, and what it shows of a sample it holds                          | `dom/geometry.js` `presented`, `frameView`, `watchRoom`                                |
| Whether a box placed against a target belongs in layout yet                                           | `dom/geometry.js` `nearWindow`, `nearObserver`                                         |
| Where an element or Range destination is, and how much of it survives clipping                        | `dom/geometry.js` `placeBox`, `clippedPlace`                                           |
| What a target draws, its list marker included, where the marks round it stand, and what draws them    | `dom/geometry.js` `inkedBox`, `markedBox`, `markedParts`                               |
| The room the marks round a target take beside it, a named box's round it included                     | `readings/mark-room.js` `markRoom`                                                     |
| Which box supplies each edge of what the page shows of an element: its own, a clip's, or the window's | `dom/geometry.js` `shownRectHeld`                                                      |
| What a node's contents are drawn in; a Range made for it slows every DOM write until it is collected  | `lib/shown-box.js` `contentsRects`                                                     |
| The parts an element shows as, through what draws no box, leaving what the browser skips              | `lib/shown-box.js` `eachShownPart`                                                     |
| How an element's layout pixels map to the viewport, through every transform, and a box carried by it  | `dom/element-axes.js` `elementMatrix`, `elementBorderFrame`, `carriedBox`              |
| The size a style writes to hold an element as it stands: its own layout pixels, fraction included     | `dom/element-axes.js` `elementBorderFrame`                                             |
| Whether a box is stuck, and the band sticky headers cover                                             | `dom/geometry.js` `stuckBox`, `visibleBand`                                            |
| What the page shows where the glides under way land, each box put back within the task                | `dom/scrolling.js` `whereGlidesLand`                                                   |
| How far a scroll of a box carries a node, which a sticky box around it rides only to its line         | `dom/geometry.js` `carried`                                                            |
| Whether a box scrolls, for a script or for the user                                                   | `dom/geometry.js` `scrollContainer`, `userScrollport`                                  |
| The box an input scrolls, along the chain native scrolling follows                                    | `readings/scroll-containers.js` `inputScroller`, `scrollChainOf`                       |
| Which axes a box clips                                                                                | `lib/rect.js` `clippingAxes`                                                           |
| Whether a box is at its scroll end                                                                    | `dom/scrolling.js` `atScrollEnd`, `SCROLL_SLACK`                                       |
| The positions a box's scroll takes on each axis, and whether a write would move it                    | `lib/scroll-range.js` `scrollRange`, `scrollMoves`                                     |
| Everything a box scrolls through, on screen, wherever it is scrolled to                               | `dom/geometry.js` `scrolledBox`                                                        |
| When a box's scroll ends, a glide's counted once, and whether the browser or a script moves it        | `dom/arrivals.js` `watchScrollEnds`, `holdScroll`, `browserScrolls` (_lint_)           |
| When the page shows a script's scroll, boxes anchored to what it moved included                       | `dom/arrivals.js` `scrollDrawn`                                                        |
| Whether the reader's input has set a box scrolling                                                    | `dom/arrivals.js` `readerScrolls`                                                      |
| Which way the reader's input heads a box, and where it found it                                       | `dom/scrolling.js` `readerScroll`                                                      |
| Whether the reader or layout chose a box's scroll position                                            | `dom/scrolling.js` `chosenSince`, `placeKept`                                          |
| The authored body, excluding Leaf's runtime surfaces                                                  | `readings/passages.js` `pageDocument`, `inPage`                                        |
| Whether focus stands on something in the page, which focus on the body doesn't                        | `readings/passages.js` `focusInPage`                                                   |
| The box the page's Layout arranges, the shell it stands in (its parent), and a page of parts' views   | `readings/passages.js` `layoutBox`, `layoutParts`                                      |
| Whether a place is already shown, which every nearest landing asks first, and the room a landing has  | `readings/landing-scroll.js` `alreadyShown`, `landingRoom`                             |
| Bring something into view without scrolling the page around it, or only inside one box (its `within`) | `readings/landing-scroll.js` `scrollIntoView` (_lint_)                                 |
| Move a box to its end, or by an amount                                                                | `dom/scrolling.js` `scrollToEnd`, `moveScrollerBy` (_lint_)                            |
| Set a box's offset outright; a package calls the browser's `scrollTo`, heard there, with a `behavior` | `dom/arrivals.js` `setScroll` (_lint_)                                                 |
| Keep a reader who stands at a box's end there as it changes, and say whether they stand there         | `dom/scrolling.js` `followEnd`                                                         |
| Open or close a native modal or popover                                                               | `dom/keyboard/layer-stack.js` `showNativeLayer`, `closeNativeLayer` (_lint_)           |
| Focus on a popover's control as it opens, and the control's `aria-expanded`                           | `dom/keyboard/layer-stack.js`, as each popover opens or closes                         |
| Whether a node is, or is inside, an open native layer, and of which kind                              | `lib/shadow-tree.js` `nativeLayerKind`, `isNativeLayer`, `nativeLayerHolding` (_lint_) |
| Whether a node stands in content the browser skips, the box that skips it, and every element it draws | `lib/shadow-tree.js` `skipped`, `skipper`, `leavesUndrawn`, `drawnElements`            |
| The closed box that hides a node until the user opens it: a closed disclosure or a tab not chosen     | `lib/shadow-tree.js` `closedOver`                                                      |
| The elements an `aria-labelledby` names, in its element's own tree                                    | `lib/shadow-tree.js` `labelledBy`                                                      |
| Which native layers are open, in opening order, and whether a modal admits a node                     | `dom/keyboard/layer-stack.js` `nativeLayers`, `nativeModalAdmits`                      |
| The element a URL fragment names, or the part of a widget its key names; a package's address too      | `readings/anchor-resolution.js` `fragmentTarget`, `fragmentAddress`, `elementNamed`    |
| The element an id names, read from the element that gives it: its message first, then the page        | `readings/references.js` `authoredElement`                                             |
| The element an id names: the page's, else one an agent's message keeps, drawn or not                  | `records/thread/messages.js` `addressableAt`                                           |
| This page's URL with a fragment naming an element, or a widget's key                                  | `base/anchor-coordinate.js` `fragmentUrl`                                              |
| The address a heading's link names                                                                    | `records/heading-links.js` `headingAddress`                                            |
| The language a file path means                                                                        | `base/language-paths.js` `langForPath`, from the registry's `$languages`               |
| The attributes that bind a widget's input, which `host/data.js` asks to tell whether markup sets one  | `state/registry.js` `bindingAttributes`                                                |
| Whether an element's body is one `<pre>` holding text, by its declared `content`                      | `state/registry.js` `bodyIsData`, `DATA_CONTENT`                                       |
| Paint on the next frame, or watch a size                                                              | `lib/frame-pass.js` `nextRender`, `nextFrame`, `sizeObserver` (_lint_)                 |
| Write a DOM value only when it changed; a style property needs no guard (`lib/keeps.js` header)       | `lib/keeps.js` `keeps`                                                                 |
| A number that names an object in a key built of strings, the same at every ask                        | `base/ids.js` `objectIds`                                                              |
| Threads, workflow, attention, obligations, and whether they are answered                              | the server's state, with this tab's gestures' word, under "One writer for each fact"   |
| What the floating panel's empty field says, for how long, and what its end offers                     | `panel/field-readings.js` `FIELD_READINGS`, `readField`                                |
| Who says a word a seat shows about the work, and the face it says it in                               | `base/voice.js` `agentSays`, `leafSays`, `voicedNodes`                                 |
| Words as a label reads them, a count with its noun, and a label opening a sentence                    | `lib/words.js` `labelWords`, `counted`, `capitalized`                                  |
| The word for an element's kind, a widget's own word for it included                                   | `lib/element-word.js` `addressableWord`, `widgetWord`                                  |
| The order a position container lists its units in, and the rank that puts a unit at an index          | `lib/rank.js` `byRank`, `rankAt`, `authoredRank`                                       |
| Whether the page can copy here, with or without the Clipboard API                                     | `transport/copy-control.js` `canCopy`                                                  |
| A workflow's word, and its progress face on a control; an open to-do's word                           | `records/thread/workflow.js` `workflowWord`, `progressFace`, `todoWord`                |
| A thread's word, which Threads states as its status                                                   | `records/thread/workflow.js` `threadAttention`                                         |
| What a thread's margin entry and Page Map row say of it: its line, turn and receipt                   | `features/margin-model.js` `threadMarks`                                               |
| What an element (its `lfPreview`), control or range says when pointed at, on every route              | `annotations/preview.js` `pointRange`                                                  |
| What a place on the page shows as a preview, and the place a link into the page names                 | `annotations/place-preview.js` `placePreview`, `linkedPlace`                           |
| What a thread says when pointed at, on its passage mark and its margin entry                          | `records/thread/messages.js` `threadPreview`                                           |
| The clock time behind an age, and what an age previews                                                | `state/presence.js` `clockTime`, `agePreview`                                          |
| An age kept current in a page, a message or a widget's template: the `lf-age` element                 | `age.js`                                                                               |
| When a message was said: how long ago within the hour, then its time and day                          | `state/presence.js` `saidAt`                                                           |
| A time of day as the reader's platform writes it                                                      | `state/presence.js` `timeOfDay`                                                        |
| The keys that press a control from where the user is                                                  | `dom/keyboard/control-keys.js` `controlKeys`                                           |
| The keys the command hints label a control with from where the user is                                | `readings/key-badges/command-hints.js` `drawnKeys`                                     |
| Whether a margin entry changed since the inventory last collected: it is no longer the same object    | `features/annotation-inventory.js` `createAnnotationInventory`                         |
| A thread's name, on every surface that names it                                                       | `records/thread/messages.js` `threadName`                                              |
| The thread a name names: its key, its id, a message's, or this tab's attempt                          | `records/thread/state.js` `threadNamed`, `threadIdNamed`                               |
| The open conversations about an element or the part a heading heads, and whose turn                   | `records/thread/placement.js` `conversationsAbout`                                     |
| Where a thread stands on the authored page, and the threads inside a region                           | `records/thread/placement.js` `resolveThreadPlace`, `readThreads`                      |
| Placement record of a thread, saved draft, or pending comment                                         | `records/thread/placement.js` `placedThread`, `savedDraftPlace`, `pendingPlacement`    |
| The thread id a drawn thread carries, and the page threads drawn with an id                           | `records/thread/selectors.js` `drawnThreadId`, `drawnThreadsWithId`                    |
| The messages drawn for a logged message id, and a drawn thread's own reply row                        | `records/thread/selectors.js` `messageWithId`, `THREAD_SAY_ROW`, `ownSayRow`           |
| Where opening a thread puts the user: its reply, or the thread                                        | `records/thread/focus.js` `openingPart`                                                |
| Whether the user is writing a reply                                                                   | `records/thread/replies.js` `replyIsEditing`                                           |
| The draft a thread holds: its reply box or a rewrite                                                  | `records/drafts.js` `replyContext`, `rewriteContext`, `threadDraft`                    |
| Which message drafts hold words or a drawing, for every view of drafts                                | `records/drafts.js` `draftsReading`                                                    |
| Which obligations a region of the page holds                                                          | `records/obligations/place.js` `readObligations`                                       |
| The element a widget's obligation answers at                                                          | `records/obligations/place.js` `obligationSource`                                      |
| What names the part of the page or a message a node stands in, and where a heading's part ends        | `records/thread/placement.js` `partOver`, `headingAfter`                               |
| Which element a heading titles                                                                        | `readings/addressable-names.js` `titledElement`                                        |
| A document's outline, and what stood over each element, as the walk reading it met them               | `readings/passages.js` `documentOutline`, `headed`                                     |
| A reading derived from the page, placement or the application state, kept until what it read moves    | `state/kept.js` `kept`, `keptEach`; a fact outside signals has a `version`             |
| What a reading of an element's words or children, or of a document, is kept by                        | `readings/passages.js` `readsElement`, `readsDocument`                                 |
| Which reading of the page stands, its words, ids and part names, for work that spans tasks            | `readings/passages.js` `pageReadingVersion`                                            |

### Facts both runtimes know

A fact Python and the browser both use, such as an event kind or how a page reads as
text, has one home. Either one runtime owns it and sends it to the other as data, as
the server sends its state in `/api/state`, whose type the build generates from
`served_state/state.schema.json`, or the kernel registry
(`kernel-registry.json`) declares it and both read the serving Leaf's copy:
the browser imports it as a JSON module through `state/kernel-facts.js`, so no build
stands between an edit and either reader. Only a fact the registry can't settle alone
is generated, as `build/vendor.mjs` writes `lib/syntax-languages.js` from
`$languages` and the grammars it bundles. Where runtime code must spell a value, a
generated type such as `ServedWorkKind` makes a misspelling fail the type check. Where only a literal can carry
the fact, as in a stylesheet's attribute selector, a check holds the spelling to the
declaration (`build/registry.test.mjs`). An algorithm both runtimes run shares a case
file that holds both to the same answers (`tests/*_cases.json`). A parity fixture, or a
test that scans one language's source for the other's names, is the last resort; in
review, ask why that fact isn't generated.

## Startup and presentation

Authored HTML paints at once, and the floating panel mounts over it without moving the
page. Prose, links and scrolling work while widgets upgrade; comments and drawing work
from `data-lf-upgraded`. `../../skills/leaf/references/module-authoring.md`, "Startup
and presentation", says how a module keeps work off the presentation path.

`../leaf.js` boots in this order, each step relying on those before it:

1. Construct every owner, then adopt sheets, attach chrome, mount the owners, and
   wire the repaint phases, so no input is wired before its owner exists.
2. Start the first state read, without applying its answer.
3. Restore the user's arrangement from storage.
4. Fetch and validate the registry.
5. Index passage fences and parent ids, then capture each widget's descriptor and
   typed authored state from the source DOM.
6. Publish that document contract once.
7. Import the modules the layer holds (`$modules`) for the tags present, and no others.
8. Run the dressing passes and wait for the presentation coordinator.
9. Join the page-interface owners' reconciliation (`PAGE_INTERFACE`), separately
   from this document's own presentation check.
10. Land a fresh URL's fragment, prepare chrome that depends on anchors, then set
    `data-lf-upgraded="1"` and open comment capture on the shown document.
11. Start the state feed; its first answer presents the page (`presentPage`). A
    failed or expired read presents the page offline; a request with no answer
    keeps the loading status.

`readings/presentation.js` and `base/rendering.js` define the readiness stamps. Code outside the page
waits on `pageReadiness`, through `wait_until_ready` in Python, rather than combining
them itself.

For a change that can alter browser startup, compare base and head (`/developing-leaf`,
"Compare checkout versions"). A change that adds work before the page first shows the
server's state says what the user gains and why the work can't wait. A better look, a
more immediate answer, or a step of the Effect move is gain enough: the maintainer
weighs how Leaf looks and responds far above the bytes it loads. Take it and report the
bytes rather than putting the trade to the maintainer or building machinery to save
them. Saving bytes that don't load before that point (a lazy module's, a vendored
file's, or the install's) doesn't by itself justify a change.

## Working on the runtime

In the browser, only `applicationState` (`state/semantic-state.js`) combines authored
initial values, the server's latest reading and this tab's unresolved gestures into one
immutable state (no renderer nodes, promises or DOM attributes). Components read it
through selectors and never write it. Widgets draw complete state (unset and undecided
values included); undo never rebuilds a widget or replays authored actions into the DOM.
Page widgets draw on actions up to the shown version (as `restated` leaves them); a
widget in a thread message draws on its whole thread. Pending gestures show only what
the gesture itself decides (opened thread, user's reply and its wait, `awaits`, or a
refused send's words) and never change workflow standing except a widget's own `awaits`
until the server's reading arrives; on refusal, the browser returns to the server's
state. Focus, scroll, selection, open disclosures, drags and layout stay out of the log
and live on their DOM node (carried across replacements by the replacement's key);
unsent drafts stay out of the log on the page server (`src/leaf/serving/drafts.py`).

On the largest `leaf-dev bench` page, the post-Effect target is 12 ms main-thread time
per keystroke/wheel step and 100 ms to show a click's server reading; avoid quadratic
collection walks and per-element forced layout passes ("Runtime ownership").

An Effect UI view draws a change in its flush, a microtask after the call that asked for
it and before the next frame, and outside the signal tracking of whatever asked
(`readings/effect-root.ts`). So nothing reads the document straight after asking for a
draw: the component's own effects on what it drew are Commands and Mounts it returns
(`../AGENTS.md`, "Renderers"), and code that reads what a later draw of a view leaves
waits on that draw's promise: the one `draw` gives, which also keeps the user's place
across it, or the view's `committed` where other code started the draw. And a view's
owner reads state through `readPart` selectors that return exactly what the view draws,
and gives the view their answers as props, so it draws again only when an answer
changes (`state/semantic-state.js`): a read in the view follows nothing, and a Mount
that runs a writer which reads state runs it in a signals `effect`.

Test what one module decides on its own under `tests/runtime/`
(`pnpm run test:runtime`). A runtime or bundled widget module is TypeScript or
JavaScript with JSDoc types, and modules move to TypeScript as they are rewritten or
converted (`../../build/AGENTS.md` says how one is compiled and served).
`pnpm run check:browser` strictly type-checks every maintained runtime and widget
module; no file pragma is needed.
`../../build/browser/build.mjs` owns checker selection; `../types/` holds its configuration
and declarations. Declare a new
global, event detail or runtime element tag in `../types/runtime-globals.d.ts`.
