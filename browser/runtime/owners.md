# The runtime's owners

The owner tables `AGENTS.md` points to: the authority for each mutable fact the browser
holds, and the owner every caller asks for a question the runtime asks in many places.
`AGENTS.md`, under the same headings, states the rules these tables serve.
`../../tests/model/test_owner_index.py` checks that each owner the question table names
is an export of its module.

## One writer for each fact

| Fact                                                                                                           | Authority                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| authored widget state                                                                                          | the validated source markup delivered in `<template id="lf-source">`, parsed into immutable `Source` nodes (`readings/authored-tree.js`)                                                                                                                                        |
| external data                                                                                                  | the latest page data; `Seat` reads each bound input's per-key reading (`seatInput`, `host/data.js`) and passes its value directly as an Effect UI prop                                                                                                                          |
| version shown                                                                                                  | the revision the delivery prelude names (`features/version.js`)                                                                                                                                                                                                                 |
| accepted history                                                                                               | the server's event log and its `/api/state` answer, which the publisher adopts whole (`completeState` in `transport/server-client.js`)                                                                                                                                          |
| unresolved browser work, refusals included                                                                     | the publisher's one ordered list; the server records no refusal, since the condition behind one can change while the user's words stay the same                                                                                                                                 |
| threads, workflow, leading record, questions, tasks, activity, unread                                          | the server's state, which the browser selects without folding again (questions: `records/questions/model.js`); the browser adds only its own unresolved sends, what its unresolved gestures' widgets say of their own questions (`awaits`), and the versions it is marking read |
| what waits on the user and on the agent                                                                        | the server's `served_state.on_lists`, which `page state` prints; the publisher adds this tab's sends and lists each row by its record (`localOnLists`)                                                                                                                          |
| the machine's other live pages                                                                                 | the `pages` events of the page's news stream (`host/state-feed.js`), which asks for them while a reader follows the list (`host/live-pages.js`); nothing this page reads waits for them                                                                                         |
| the user's unsent drafts                                                                                       | the page server's drafts (`src/leaf/serving/drafts.py`, `records/drafts.js`); the tab's own copy holds only words the server hasn't taken yet                                                                                                                                   |
| what the DOM shows                                                                                             | the work each owner holds on the page's presentation from the step that makes it until it has drawn it (`base/presentation.js`), and preparation regions                                                                                                                        |
| where each thread's passage is                                                                                 | `records/thread/anchor-placement.js`, resolving its anchor in this version                                                                                                                                                                                                      |
| the line inside a target that a comment sits by                                                                | `readings/pointed-place.js` (`placePoints`); presentation only                                                                                                                                                                                                                  |
| the side and line a comment box and its thread card sit by                                                     | `annotations/annotation-overlay/comment-placement.js` (`commentSide`)                                                                                                                                                                                                           |
| whether a margin row sits in the rail or as a pin, and where                                                   | `annotations/annotation-overlay/margin-layout.js`                                                                                                                                                                                                                               |
| which margin entry's options stand open                                                                        | `annotations/annotation-overlay/margin-projection.js` (`optionsOpen`, standing while its row holds options: `openOptions`)                                                                                                                                                      |
| which thread a margin card shows and where focus lands after a reading                                         | `annotations/annotation-overlay/margin-place.js`                                                                                                                                                                                                                                |
| what a scroller shows, what a surface covers, what sticky headers cover, how much of the window the page shows | `dom/geometry.js` (`visibleBand`, `declareCover`, `declareRestClip`, `shownWindow`, `seenRect`, `growthIsSeen`)                                                                                                                                                                 |
| live page search state                                                                                         | `annotations/composing/select-mode.js` (`PageSearch`, its reading of its own search state, in the shape `state/page-search.js` gives)                                                                                                                                           |

## One answer for each question

The table serves the runtime's own callers. A row is no reason to export its owner to
packages: a widget answers with the browser's own call or its own code, and asks Leaf
only for what Leaf alone holds (`../../packages/AGENTS.md`, "A widget's need of Leaf").
Rows marked _lint_ are enforced by a rule in `../../eslint.config.mjs` or
`../../src/leaf/source/js_lint.py`; the first's packages' block turns off the rules
where a package answers with the browser's own call instead.

| Question                                                                                              | Owner                                                                                  |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| What is focused, inside open shadow trees or through a held label press                               | `dom/focus.js` `focused`, `focused(tree)` (_lint_)                                     |
| Whether keyboard input currently reaches this document (focused, and not inside a child frame)        | `dom/focus-targets.js` `documentHoldsKeys`, `onDocumentKeyboardFocus`                  |
| Whether a visible `<lf-leaf-icon>` seats the floating panel                                           | `panel/leaf-icon.js` `PanelSeat`, `panelAnchoredAtom`, `drawnPanelLeaf`                |
| Whether the user is inside a scope, across shadow trees and slots                                     | `dom/focus.js` `currentLocationIn` (_lint_)                                            |
| The user's working place, read before something borrows it and handed back after                      | `records/history.js` `readPlace`, `returnPlace`                                        |
| How the document arrived and which continuity, fragment, thread or draft route owns arrival           | `records/document-arrival.js` `readNavigationKind`, `resolveDocumentArrival`           |
| Which thread view an entry of session history shows, the `?thread=` or `#thread=` its URL names       | `records/thread/address.js` `createThreadAddress`, `urlThreadId`                       |
| The link that opens a message's thread on that message                                                | `records/thread/address.js` `messageLink`                                              |
| Which member a widget shows of several, its name in the address, and the user's place in each         | `records/views.js` `activeViewId`, `viewsLayer`, `entryView`                           |
| Which of a view holder's drawn children are its members (in `Source`, each child's `view`)            | `records/views.js` `viewMembers`                                                       |
| Where the user's caret stands, and its element, through open shadow trees                             | `dom/native-selection.js` `userCaret`                                                  |
| The user's selection where the page draws it, anchor first, to hold across a change or hand back      | `dom/native-selection.js` `drawnEnds`                                                  |
| The page place focus or the caret identifies, or none                                                 | `records/current-target.js` `currentLocationOrigin`                                    |
| Where a page walk starts, whether the user is on a stop or at it, and how each walk steps             | `records/current-target.js` `walkOrigin`, `stepFrom`, `stepWalk`                       |
| The question the user is in, answered or not, and the question a thread's view asks them              | `records/current-target.js` `questionIn`, `questionAsked`                              |
| Which of two nodes the reader reaches first, across shadow trees, alone or in a sort                  | `lib/shadow-tree.js` `renderedOrder`, `renderedOrdering`, `byRenderedOrder`            |
| What stands for a node in one tree: the node, or the host of the shadow tree holding it               | `lib/shadow-tree.js` `hostIn`                                                          |
| Whether a node is inside another across shadow trees                                                  | `lib/shadow-tree.js` `under`, `renderedUnder`, `composedParentNode`                    |
| Order and containment along another climb of the tree, as the page reading's own order is             | `lib/shadow-tree.js` `alongClimb`                                                      |
| The next element in a walk; Chromium keeps each `children` or `childNodes` list for its node's life   | `firstElementChild` and `nextElementSibling`, or `firstChild` and `nextSibling`        |
| The nodes a node draws as its children, through the shadow roots the walk names (`rootOf`)            | `lib/shadow-tree.js` `eachRenderedChild`, `eachRenderedElement`                        |
| The elements a selector matches at or under a root, the root first: what each pass over markup reads  | `base/elements-in.js` `elementsIn`                                                     |
| Put the user on an element, saying what moved them                                                    | `dom/focus.js` `focusDestination(node, cause)` (_lint_)                                |
| The face a control is shown by, the box its focus ring stands on (`data-lf-focus-face`)               | `dom/focus-box.js` `focusBox`, `ringBox`                                               |
| Move a node, keeping the user's place in it                                                           | `dom/dom-move.js` `move(parent, node, before)` (_lint_)                                |
| Make a list of nodes, some already placed, a parent's children                                        | `dom/dom-children.js` `setChildren`                                                    |
| Which old sibling each new one stands for, where new markup is drawn over old                         | `lib/sibling-match.js` `matchSiblings`                                                 |
| Whether a control takes typed letters                                                                 | `dom/focus-targets.js` `typesText`, `takesLetters`                                     |
| Whether the user is typing, where they stand taking printed keys as text, read through `get`          | `dom/focus.js` `typing(get)`                                                           |
| Which keys the focused control keeps from Leaf's commands, a widget's typeahead included              | `dom/keyboard/key-location.js` `keyLocation`                                           |
| Which keys move a caret, and whether a key is Select All                                              | `dom/control-selectors.js` `CARET_KEYS`, `selectsAll`                                  |
| Native and ARIA press selectors (all presses, or directly operable controls without wrappers)         | `dom/control-selectors.js` `PRESSES`, `DIRECT_PRESSES`                                 |
| The text of a control's `<label>` and `aria-labelledby` labels, excluding the control's own options   | `dom/control-labels.js` `labelText`                                                    |
| The keys that would make a command's press now, as a chip shows them                                  | `panel/page-keys/touch-controls.js` `pressesOf`                                        |
| A hint map's walk and choose rows                                                                     | `readings/key-badges/hints.js` `createHintSession`                                     |
| Whether focus is in view or sliding into view                                                         | `readings/user-place.js` `focusPlace`                                                  |
| What the user reads where focus isn't where they are, in their column                                 | `readings/reading-place.js` `pageReadingBlock`                                         |
| What stands at the reading line, and holding a node across a change anchoring can't keep still        | `readings/user-place.js` `readingAt`, `holdPlaceOf`                                    |
| Holding what the reader reads across a module's own change that hides it                              | `readings/user-place.js` `holdPlace`                                                   |
| Whether a click came from the keyboard                                                                | `base/pointer.js` `pressIsKeyboardActivation`                                          |
| Whether a press is a plain primary-button press with no modifier                                      | `lib/keys.js` `plainPress`                                                             |
| Which arrow means back along a row, given its text direction                                          | Effect UI's `ListNavigation.arrowKeys`                                                 |
| Which arrow means back along a row, in the text direction of the node it lays out in                  | `lib/keys.js` `rowArrows`                                                              |
| Whether any of a node is in front of the user                                                         | `dom/geometry.js` `seenRect`; past the chrome's covers, `shownRect`                    |
| Whether a box, one with no height included, stands wholly above or below the window                   | `dom/geometry.js` `outOfWindow`                                                        |
| Whether a size change there would move what is seen                                                   | `dom/geometry.js` `growthIsSeen`, `growthAfterIsSeen`                                  |
| When a reading of what is seen starts or stops holding, or holds for none of some nodes               | `dom/geometry.js` `whenChanges`, `whenNone`                                            |
| When the chrome changes the room it leaves a box placed over the page                                 | `dom/geometry.js` `watchCovers`                                                        |
| How much of the window the page shows                                                                 | `dom/geometry.js` `shownWindow`                                                        |
| The window's box, less its scrollbars                                                                 | `dom/geometry.js` `layoutWindow`                                                       |
| Whether a box shows what it holds, not only its own box as one hidden until found does                | `dom/geometry.js` `showsContents`                                                      |
| Whether the page shows a node at all, and what it shows of a sample it holds                          | `dom/geometry.js` `presented`, `frameView`, `watchRoom`                                |
| Whether a box placed against a target belongs in layout yet                                           | `dom/geometry.js` `nearWindow`, `nearObserver`                                         |
| Where an element or Range destination is, and how much of it survives clipping                        | `dom/geometry.js` `placeBox`, `clippedPlace`                                           |
| What a target draws, its list marker included, where the marks round it stand, and what draws them    | `dom/geometry.js` `inkedBox`, `markedBox`, `markedParts`, `markerReach`                |
| Declared sticky header/footer insets and whether a sticky element is currently stuck                  | `dom/geometry.js` `headerInset`, `footerInset`, `sticks`                               |
| Paint over the page's targets, carried by scrolls                                                     | `readings/target-paint-geometry.js` `paintHomes`                                       |
| The room the marks round a target take beside it, a named box's round it included                     | `readings/mark-room.js` `markRoom`                                                     |
| Which box supplies each edge of what the page shows of an element: its own, a clip's, or the window's | `dom/geometry.js` `shownRectHeld`                                                      |
| What a node's contents are drawn in                                                                   | `lib/shown-box.js` `contentsRects`                                                     |
| The parts an element shows as, through what draws no box, leaving what the browser skips              | `lib/shown-box.js` `eachShownPart`                                                     |
| What draws something to see without words, a native picture                                           | `lib/shown-box.js` `DRAWING`                                                           |
| How an element's layout pixels map to the viewport, through every transform, and a box carried by it  | `dom/element-axes.js` `elementMatrix`, `elementBorderFrame`, `carriedBox`              |
| The size a style writes to hold an element as it stands: its own layout pixels, fraction included     | `dom/element-axes.js` `elementBorderFrame`                                             |
| Whether a box is stuck, and the band sticky headers cover                                             | `dom/geometry.js` `stuckBox`, `visibleBand`                                            |
| How far a scroll of a box carries a node, which a sticky box around it rides only to its line         | `dom/geometry.js` `carried`                                                            |
| Whether a box is a scroll container                                                                   | `dom/geometry.js` `scrollContainer`                                                    |
| Whether the user can scroll a box, and which overflow lets them                                       | `lib/scroll-range.js` `userScrolls`, `userScrollport`                                  |
| The innermost box scrolling a node vertically, past out-of-flow escapes                               | `dom/geometry.js` `verticalScroller`                                                   |
| The box an input scrolls, along the chain native scrolling follows                                    | `readings/scroll-containers.js` `inputScroller`, `scrollChainOf`                       |
| Which axes a box clips                                                                                | `lib/rect.js` `clippingAxes`                                                           |
| How far a box translated along an axis, excluding in-place growth or shrink                           | `lib/rect.js` `carriedBy`                                                              |
| Whether a box is at its scroll end                                                                    | `dom/scrolling.js` `atScrollEnd`, `SCROLL_SLACK`                                       |
| The positions a box's scroll takes on each axis, and whether a write would move it                    | `lib/scroll-range.js` `scrollRange`, `scrollMoves`                                     |
| Everything a box scrolls through, on screen, wherever it is scrolled to                               | `dom/geometry.js` `scrolledBox`                                                        |
| When a box's scroll ends and whether the browser or Leaf's write moves it                             | `dom/arrivals.js` `watchScrollEnds`, `browserScrolls` (_lint_)                         |
| When the page shows Leaf's own scroll write, boxes anchored to what it moved included                 | `dom/arrivals.js` `scrollDrawn`                                                        |
| Whether the reader's input has set a box scrolling                                                    | `dom/arrivals.js` `readerScrolls`                                                      |
| Which way the reader's input heads a box, and where it found it                                       | `dom/scrolling.js` `readerScroll`                                                      |
| Whether the reader or layout chose a box's scroll position                                            | `dom/scrolling.js` `chosenSince`, `placeKept`                                          |
| The authored body, excluding Leaf's runtime surfaces                                                  | `readings/passages.js` `pageDocument`, `inPage`                                        |
| Whether focus stands on something in the page, which focus on the body doesn't                        | `readings/passages.js` `focusInPage`                                                   |
| The box the page's Layout arranges, and the shell it stands in (its parent)                           | `readings/passages.js` `layoutBox`                                                     |
| Whether a place is already shown, which every nearest landing asks first, and if a run fits its room  | `readings/landing-scroll.js` `alreadyShown`, `fitsRun`                                 |
| Bring something into view without scrolling the page around it, or only inside one box (its `within`) | `readings/landing-scroll.js` `scrollIntoView` (_lint_)                                 |
| Move a box to its end, take a reading step or apply a relative move                                   | `dom/scrolling.js` `scrollToEnd`, `stepTo`, `moveScrollerBy` (_lint_)                  |
| Set a box's offset outright; a package calls the browser's `scrollTo`, with a `behavior`              | `dom/arrivals.js` `setScroll` (_lint_)                                                 |
| Keep a reader who stands at a box's end there as it changes, and say whether they stand there         | `dom/scrolling.js` `followEnd`                                                         |
| Open or close a native modal or popover                                                               | `dom/layer-stack.js` `showNativeLayer`, `closeNativeLayer` (_lint_)                    |
| A popover control's `aria-expanded`                                                                   | `dom/layer-stack.js` `hearLayers`                                                      |
| Whether a node is, or is inside, an open native layer, and of which kind                              | `lib/shadow-tree.js` `nativeLayerKind`, `isNativeLayer`, `nativeLayerHolding` (_lint_) |
| Whether a node stands in content the browser skips, the box that skips it, and every element it draws | `lib/shadow-tree.js` `skipped`, `skipper`, `leavesUndrawn`, `drawnElements`            |
| The closed boxes travel opens (a disclosure, popover, fold or unchosen view), and which hides a node  | `lib/shadow-tree.js` `closings`, `closedOver`                                          |
| The holder a view member belongs to                                                                   | `lib/shadow-tree.js` `viewHolder`                                                      |
| The elements an `aria-labelledby` names, in its element's own tree                                    | `lib/shadow-tree.js` `labelledBy`                                                      |
| Which native layers are open, in opening order, and whether a modal admits a node                     | `dom/layer-stack.js` `nativeLayers`, `nativeModalAdmits`                               |
| The element a URL fragment names, or the part of a widget its key names; a package's address too      | `readings/anchor-resolution.js` `fragmentTarget`, `fragmentAddress`, `elementNamed`    |
| The element an id names, read from the element that gives it: its message first, then the page        | `readings/references.js` `authoredElement`                                             |
| The element an id names: the page's, else one an agent's message keeps, drawn or not                  | `records/thread/messages.js` `addressableAt`                                           |
| This page's URL with a fragment naming an element, or a widget's key                                  | `base/anchor-coordinate.js` `fragmentUrl`                                              |
| The address a heading's link names                                                                    | `records/block-controls.js` `headingAddress`                                           |
| The language a file path means                                                                        | `state/registry.js` `langForPath`, from the registry's `$languages`                    |
| The data a widget's input reads: its source or widget, contract and selected place, or none           | `state/registry.js` `inputBinding`                                                     |
| Whether an element's body is one `<pre>` holding text, by its declared `content`                      | `state/registry.js` `bodyIsData`, `DATA_CONTENT`                                       |
| Paint on the next frame, or watch a size                                                              | `lib/frame-pass.js` `nextRender`, `nextFrame`, `sizeObserver` (_lint_)                 |
| Write a DOM value only when it changed; a style property needs no guard (`lib/keeps.js` header)       | `lib/keeps.js` `keeps`                                                                 |
| A number that names an object in a key built of strings, the same at every ask                        | `base/ids.js` `objectIds`                                                              |
| Threads, workflow, leading record, questions, tasks, and whether they are answered                    | the server's state, with this tab's gestures' word, under "One writer for each fact"   |
| Which of this tab's gestures still wait for their POST's answer                                       | `state/semantic-state.js` `sendingAtom`                                                |
| What the floating panel's empty field says, for how long, and what its end offers                     | `panel/field-readings.js` `readField`                                                  |
| Who says a word a seat shows about the work, and the face it says it in                               | `base/voice.js` `agentSays`, `leafSays`, `voicedNodes`                                 |
| Words as a label reads them, a count with its noun, and a label opening a sentence                    | `lib/words.js` `labelWords`, `counted`, `capitalized`                                  |
| Safe echoed inline markup: extract, truncate, draw in `.lf-phrasing`, read plain text                 | `lib/inline.js` `inlineFromHtml`, `drawInline`, `inlineText`                           |
| Stateless LaTeX formula typesetting via lazy Temml (`code.language-math`)                             | `lib/formulas.js` `loadFormulas`, `formulaElement`, `typesetFormula`                   |
| The word for an element's kind, a widget's own word for it included                                   | `lib/element-word.js` `addressableWord`, `widgetWord`                                  |
| The order a position container lists its units in, and the rank that puts a unit at an index          | `lib/rank.js` `byRank`, `rankAt`, `authoredRank`                                       |
| Whether the page can copy here, with or without the Clipboard API                                     | `transport/copy-control.js` `canCopy`                                                  |
| How the runtime asks the page's server for anything                                                   | `transport/http.js` `pageFetch`, which `executeHttp` and `streamHttp` go through       |
| A workflow's word, and its progress face on a control; an open task's word                            | `records/thread/workflow.js` `workflowWord`, `progressFace`, `ownTaskWord`             |
| Whose turn a thread is, where it stands and its leading record's word                                 | `records/thread/workflow.js` `threadLeading`                                           |
| A thread's word, which Threads states as its status                                                   | `records/thread/workflow.js` `threadWord`                                              |
| What a thread's margin entry and Page Map row say of it: its line, turn and receipt                   | `features/margin-model.js` `threadMarks`                                               |
| A tooltip's face, place and waits, and the words a control's box cuts short                           | `lib/tooltip.js` `tooltip`, `placedTip`, `titleWhereCut`                               |
| What a tooltip asks of the page: whether it may open, and the keys that press its control             | `lib/tooltip.js` `TooltipReading`                                                      |
| The place a link into the page names, and what the card it opens shows                                | `annotations/place-preview.js` `linkedPlace`, `readPlace`                              |
| What a thread says when pointed at, on its commented words and its rows                               | `records/thread/messages.js` `ThreadsSay`                                              |
| The clock time behind an age                                                                          | `lib/clock-time.js` `clockTime`                                                        |
| A time whose tooltip says its clock time                                                              | `state/clock-words.js` `clockWords`                                                    |
| An age kept current in a page, a message or a widget's template: the `lf-age` element                 | `age.js`                                                                               |
| When a message was said: how long ago within the hour, then its time and day                          | `state/clock.js` `Said`                                                                |
| A time of day as the reader's platform writes it                                                      | `state/clock.js` `timeOfDay`                                                           |
| The keys that press a control from where the user is                                                  | `dom/keyboard/shown-keys.js` `ScopeBindings`                                           |
| Whether a margin entry changed since the inventory last collected: it is no longer the same object    | `features/annotation-inventory.js` `createAnnotationInventory`                         |
| A thread's name, on every surface that names it                                                       | `records/thread/messages.js` `threadName`                                              |
| The thread a name names: its key, its id, a message's, or this tab's attempt                          | `records/thread/state.js` `threadNamed`, `threadIdNamed`                               |
| The thread a reply or rewrite draft belongs to, and which threads hold one                            | `records/thread/state.js` `draftThread`, `draftedThreads`                              |
| The open conversations about an element or the part a heading heads, and whose turn                   | `records/thread/placement.js` `conversationsAbout`                                     |
| Where a thread or saved comment draft stands on the authored page, and the threads inside a region    | `records/thread/placement.js` `resolveThreadPlace`, `draftPlace`, `readThreads`        |
| Placement record of a thread, saved draft, or pending comment                                         | `records/thread/placement.js` `placedThread`, `savedDraftPlace`, `pendingPlacement`    |
| The thread id a drawn thread carries, and the page threads drawn with an id                           | `records/thread/selectors.js` `drawnThreadId`, `drawnThreadsWithId`                    |
| The messages drawn for a logged message id, and a drawn thread's own reply row                        | `records/thread/selectors.js` `messageWithId`, `THREAD_SAY_ROW`, `ownSayRow`           |
| Where opening a thread puts the user: its reply, or the thread                                        | `records/thread/focus.js` `openingPart`                                                |
| Whether the user is writing a reply                                                                   | `records/thread/replies.js` `replyIsEditing`                                           |
| A draft's editing session: its caret and history between fields, its upload, dictation and engagement | `records/editor-sessions.js` `EditorSessions`, `engagedAtom`                           |
| The editing session a box or its Send belongs to                                                      | `records/editor-sessions.js` `sessionAt`                                               |
| Whether a thread stands on the page (margin entry, walk stop, current location)                       | `records/thread/replies.js` `standsOnPage`                                             |
| Which threads and put-away drafts a widget's `<ThreadMark />` owns instead of the margin rail         | `records/thread/outlets.js` `markedThreadsAtom`, `markedDraftsAtom`, `markControl`     |
| The draft a thread holds: its reply box or a rewrite                                                  | `records/drafts.js` `replyContext`, `rewriteContext`, `threadDraft`                    |
| The draft a widget's verb keeps the user's words in                                                   | `records/drafts.js` `widgetDraft`                                                      |
| Which of an action's detail fields holds the words the user wrote                                     | `state/registry-contract.js` `declaredWords`                                           |
| A draft as every view of it reads it: its words, whether this tab is sending them                     | `records/drafts.js` `draftAtom`                                                        |
| Which message drafts hold words or a drawing, for every view of drafts                                | `records/drafts.js` `draftsAtom`                                                       |
| The box on screen showing a draft, and the listed drafts none shows (put away)                        | `records/draft-editors.js` `shownIn`, `putAwayDraftsAtom`                              |
| The draft a text field holds, which an error about that draft covers                                  | `records/draft-editors.js` `draftIn`                                                   |
| Which questions a region of the page holds                                                            | `records/work/place.js` `readWork`                                                     |
| The element a widget's question answers at                                                            | `records/work/place.js` `questionSource`                                               |
| What names the part of the page or a message a node stands in, and where a heading's part ends        | `records/thread/placement.js` `partOver`, `headingAfter`                               |
| Which element a heading titles                                                                        | `readings/addressable-names.js` `titledElement`                                        |
| A document's outline, and what stood over each element, as the walk reading it met them               | `readings/passages.js` `documentOutline`, `headed`                                     |
| Whether a framed page may notify its embedding host, and sending it a message                         | `base/embed-host.js` `embedParentOrigin`, `notifyParent`                               |
| The page's words as one walk: its reading, what changed, and a drain for the task that changed them   | `readings/passages.js` `PageWalk`                                                      |
