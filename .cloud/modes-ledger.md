# Page search, Select mode and the page modes: ledger and design

Read on `23af11b14`: `main` at `db4504f4f` with the walks branch merged at `7399760e6`.
Paths are under `browser/runtime/`; "composing/" is `annotations/composing/`. Nothing in
the runtime has changed yet.

## In short

- Page search becomes its own file and service. Its state is **one atom**, and **one
  fiber** in a `FiberHandle` finds the matches. A new query or a new reading of the page
  replaces that fiber. The iterator atom, the growth counter, the list grown in place, the
  separate reading, the coalescing flag and all four functions that find again go.
- A step awaits the search in a second `FiberHandle`. `Enter` acts at once on the match
  the user stands on, and waits only where there is none yet.
- **Page search becomes a mode of its own that nests over Select mode.** That removes
  `pickerMode.shows`, `searchReturnsToHints` and most of `setSelectMode`,
  `paintSelectMode` and `setPageSearch`.
- A mode is a value with one Effect that stands it. Its Scope is the mode standing, and
  closing that Scope is the way out.
- Draw's strokes and Capture area's drag are already one gesture with one owner. The aim's
  press, Design mode's press and the press on the marked match are the same claim written
  twice more. All of them move to that owner, in the second landing.
- `readings/key-badges/hints.ts` needs no edit.
- The twelve files hold 4,759 lines, 3,485 of them code. I expect about 3,790 and 3,130
  after both landings. The logic falls less than the lines do: about 355 of the 970 lines
  cut are code, and the rest is comment. "Sizes" gives each file.

Five questions for you are at the end.

## Ledger

"Often" means in most uses of the feature, "sometimes" means a normal user meets it in a
week, and "rare" means it needs a coincidence or an unusual page. These are my judgement
from the code and the commits, not measurements.

### Page search (in composing/select-mode.ts)

| State or mechanism | Written by | Read by | What a person meets | How often | From |
|---|---|---|---|---|---|
| `matches` atom, an array grown in place | `find`, `take`, `clearMatches` | marks, count, pips, walk, step rows, `Enter`, `PageSearch` | the matches | always | #125, sliced in #5875 |
| `matchesGrew` | `take` | `foundRanges`, marks, walk position | none of its own: it says the array above changed | n/a | #10323 |
| `pending`, the iterator in an atom | `find`, `take`, `findMore`, `clearMatches` | `finding`, `searchStands`, `settle` | the count is busy; `Tab` works while finding | large pages | #5875 |
| `matchesIn`, the reading searched | `find`, `clearMatches` | `refreshMatches`, `findMore`, `settle`, `repeatSearch`, `jumpToMatch` | an edited page is searched again | sometimes: an agent revises while the user searches | #2597 |
| `searchedFor` | `find`, `clearMatches` | the walk, `PageSearch`, repeat | the words searched | always | early |
| `activeMatch` | six functions | marks, count, walk, `Enter` | the match they stand on | always | early |
| `landing` `{was, index, show}` | `find`, `take` | `take`, `settle` | a new query lands at the first match from the window's top; a repeat of the search lands on the match they stood on | always; the second sometimes | 78fa4c466, #5910 |
| `repeatedSearch` `{query, index}` | `chooseMatch`, `repeatSearch`, `jumpToMatch`, `take` | `n`/`N` | `n` repeats the last accepted search, even after a later one was canceled | often | early |
| `refreshScheduled` and a timer | `pageChanged` | itself | none: it makes several changes in one script one search | n/a | #8075 |
| `restart`, `refreshMatches`, `pageChanged`, `refreshMatchWalk` | page changes, `LAYOUT`, steps, `Enter`, a press | n/a | all four: the match they stand on stays theirs after the page changes | sometimes | before #1399, #5875, #8075 |
| `SLICE_MS`, `findMore` on `setTimeout` | n/a | n/a | typing is never held up; the count grows | large pages | #5875: a 4 MB document held the page for seconds |
| `settle`, `take(…, Infinity)` | steps, `Enter`, `n` | n/a | the key is answered as if every match were in, by holding the page until it can be | large pages | #5875 |
| `stillFinding` | n/a | `moveMatch`, `repeatSearch` | `Shift+Tab` on the first match says "Searching" and stays | rare | #5875 |
| `foundRanges`, `MatchRanges` | derived with `get.self` | `PageSearch` | widgets mark their own matches | pages with such a widget | #10491 |
| `searchMarksReading`, `searchMarks` | a Layer | the browser's highlights | every match marked | always | #8075 |
| `openedPopover`, `shownStep`, `layersOver` | `showMatch`, `clearMatches` | the next step | a drawer or gloss a step opened closes as they step on | sometimes: 21 of 2,926 matches for "the" on the corpus stood in closed popovers when #8466 landed | #8466, #8710 |
| `onMarkedMatch`, `matchPresses` | three document listeners | n/a | a press on the marked match chooses it | often by finger | #3267, accepted by the maintainer |
| `matchDescription.inWord` | n/a | announcements, pip labels | "rather" isn't said as "ra the r" | often in pip labels | #3114 |
| `matchWalkPosition`, `selectionIs`, `matchMarks`, `jumpToMatch` | n/a | the panel's pips | "Match 3 of 12" stands after `Enter` until they leave the words | often | #2615, #9786 |
| `PageSearchAsks` PubSub | `setPageSearch` | the panel's field | `/` from the menu while searching clears the field and lands in it | rare | #10488 |

### Select mode (the rest of composing/select-mode.ts)

| State or mechanism | Written by | Read by | What a person meets | How often | From |
|---|---|---|---|---|---|
| `pickerMode.shows` | `setSelectMode`, `paintSelectMode`, `setPageSearch` | every reading of either mode | hints or the search | always | before #1399 |
| `pickerMode.leaving` | `setSelectMode` | `LeavePicker` | `Escape` hands them back to the control they were on | often | not traced |
| `searchReturnsToHints` | `openPageSearch`, `paintSelectMode` | `back`, the way out's title | `s` `/` `Escape` returns to the hints | sometimes | before #1399 |
| `hints`, a session made at import | `createHintSession` | the picker's rows | letters on targets | always | before #1399 |
| `visibleTargets()`, `sameVisibleBox` | read afresh | the hints, `targetNearest`, `anchorForBox` | which targets get letters | always | before #1399 |
| `PickerStands`, `LeavePicker`, `PickerKeys` | a view | n/a | keys and the hand-back | always | not traced |
| `chooseTarget` | n/a | hints, aim | the box opens on the target | always | before #1399 |

### Modes

| State or mechanism | Written by | Read by | What a person meets | How often | From |
|---|---|---|---|---|---|
| `standing`, a list of `{id, exit}` | `enterPageMode`, `leavePageMode(s)` | 13 readings by id | one mode at a time; Select, search and Capture area work inside Design | always | #7662, the maintainer's direction |
| `exit` per mode: five closures, each calling `leavePageMode` back | five modes | the slot | a replaced mode goes without a word and keeps strokes and words | often | #7662 |
| `stand` | Select mode only | the slot | the panel's row doesn't flash the wrong mode; no write that changes nothing | always, unseen | #7813 |
| `PageModeSurfaces` through `getService` | application.ts | the slot | cards, views and boxes give way | often | #10033 |
| `kept` in design-mode.ts | `setDesignMode` | startup | a reload returns to Design mode | sometimes | before #3593 |
| `opening` atom and `openings` counter in capture-area.ts | `Open`, `ended` | the Area view | each opening starts afresh; `Escape` hands back | always | #10077 |

### The pointer

| State or mechanism | Written by | Read by | What a person meets | How often | From |
|---|---|---|---|---|---|
| `aiming` | the modifier listener, each move | the aim, the claim | Alt shows what a click will take | often | early |
| `named`/`inspected`, `paintAim`, `paintItemHand`, `paintCrosshair` | `refresh` | Design's label; CSS | the box, the hand, the crosshair | always in a mode | #6062 |
| `modes` (three booleans joined), `aimMoved`, `refreshAim`, `refreshCrosshair` | modes, design.ts, pointer-claim.ts | `refresh` | the aim follows a mode change with the mouse still | often | #10077 |
| `claimedPress` | `claimPress` | itself to the click | Alt-click comments and never also picks the option | always | #1874 |
| `previousPress`, `continuing` | `claimPress` | the second click of a double click | a double click in Select mode doesn't follow the link underneath | sometimes | #1874 |
| the claim at `click` with no `pointerdown` | `claimPress` | n/a | in Safari a tap beside a link in Design mode doesn't follow it | sometimes on a phone | #11072 |
| `claimed` in pointer-claim.ts | the claim | itself to the click | strokes and areas never press the page | always | #10077 |
| `touchstart` listener | Capture area standing | n/a | the tap after a drag isn't lost | often by finger | #2245 |
| `stroke` variable and `live` atom | seven functions in drawing.ts | drawing-ink.ts | the ink | always | #316 |
| `Stroke.invalid`, the target resolved again at each point | `rememberPoint` | `finish` | the stroke is canceled if its element goes mid-drag | rare | not traced |
| `session` | `finish`, `setDrawMode` | `begin` | later strokes join the first one's comment | often | #888 |
| `lastDrawn` | `finish` | the undo row | `z` takes back the last stroke | often | #1877 |
| the second finger | the claim, `begin` | n/a | a pinch in Draw mode takes the stray stroke back | often by finger | #1877 |
| `wordsUnder`, `targetNearest` and `NEAR_ENOUGH` | read afresh | the comment | the agent hears what was drawn over | always | #896, #1877 |
| `drag.from` in Capture area | `Pointed` | a press that didn't drag | a stray tap doesn't wipe the area | sometimes | #2245 or #3814 |
| `selecting`, `presses`, `queued` | page-selection.ts's handlers | the box, the offer, revisions | a drag's words, snapped at the release | always | #379, #10631 |
| `offered` | seven writes in page-selection.ts | the panel's field | the field offers the selected words | often by finger | #10631 |
| `previous` in capture.ts | `rememberPassage` | restoring a selection | a focus change on iOS doesn't lose the words | often by finger | #1698 |

`engagement.ts` is one pure reading with one lookup (`UserInputs`). `drawing-ink.ts` is
views and atoms already. `drawing-context.ts` chains promises with an `AbortController`
by hand, which an Effect does itself.

## Design

### What Effect already does here

I read these in the installed packages, and ran the starred ones in a scratch script
against effect 4.2.1.

- `FiberHandle.run`*: "The handle manages only one fiber: running a new effect interrupts
  the previous fiber unless `onlyIfMissing` is set." and "By default, it runs synchronously
  until it suspends, yields, or completes before `run` returns." So the first slice runs in
  the keystroke's own task, and a new query ends the old search with no check in our code.
- `Effect.yieldNow`*: "Yields control back to the Effect runtime, allowing other fibers to
  execute." On the document's async scheduler that is a new task: `Scheduler.ts` posts it
  with `scheduler.postTask`, else a `MessageChannel`, else `setTimeout`. This replaces our
  `setTimeout`. The search must be started from the owners' Layer, which keeps that
  scheduler. On `syncScheduler` a yield is a microtask, which would hold the page.
- `Scope.close`*: "A sequential scope runs them one at a time in reverse registration
  order". A mode's Scope whose finalizers are synchronous closes inside `Effect.runSync`,
  even while it holds a `FiberHandle` with a suspended fiber.
- `firstReading` (base/state-atom.ts, over `Atom.toStream`) is the wait a step needs. The
  same waiting shape*, with the search able to answer already, answered in the press's own
  task.
- `ListNavigation.step`: "Moves an index by one step (`1` or `-1`) within `[0, last]`,
  following `loop` at the ends." Already used. It stays.

Looked at and not chosen:

- **`Atom.make` over a Stream, or `Stream.switchMap`** ("interrupting the previous stream
  when a new element arrives"). The atom's value becomes an `AsyncResult`, and the match
  the user stands on would need a second atom beside it. That brings back two values that
  have to agree. A step writes the same value the finding writes, so one owner with one
  atom fits better.
- **`HtmlScheduler`**, which has "a fiber running when the task's budget runs out yields".
  It could replace `SLICE_MS`, but the fiber isn't told when it yields, so it couldn't
  publish what it has at that point. Publishing each match instead would redraw the marks
  for each one. One explicit 8 ms check stays.
- **A component holding the search in its model**. The key rows, engagement, widgets and
  the panel all read it from outside. The guide says to "use an Atom as the provider when
  the state already lives in Atoms, or code outside the tree reads and writes it too"
  (`05_state/60_sharing-atoms.ts`).
- **`HtmlSubscription.onDocument` for the pointer's claims**. The claim must stop an event
  at capture, ahead of the page, from a Layer that draws nothing.

### Page search: composing/page-search.ts (new)

```ts
type Match = Readonly<{ segments: readonly Segment[]; range: StaticRange }>;
type Search = Readonly<{
  query: string;
  reading: PageReading | null;     // the reading `found` came from
  found: readonly Match[];         // immutable; each slice makes a longer list
  active: number;
  finding: boolean;
}>;
const search = createStateAtom<Search>(NONE);   // written by PageFinder alone
```

`PageFinder` is a service: a plain object built in `Layer.effect` from the registry,
`PageWalk`, `PageModes`, `SelectMode`, `AnchorTravel` and `Notifications`. It holds two
`FiberHandle`s, `finding` and `stepping`, and the last accepted `{query, index}`. Its
methods are `open`, `find(query)`, `step(direction)`, `choose`, `repeat(direction)`,
`jump(index)` and `back`.

**One finding fiber.** It loops: take matches for 8 ms, publish, `yield* Effect.yieldNow`.
Two cases differ only in what they publish first:

- A new query publishes an empty list, then each slice.
- The same query over a new reading keeps the old list, marks and active match until the
  fiber has found the match the user stands on, or has finished. Then it publishes the new
  list with that match active. Today the marks go, and the count drops to "…", while it
  looks. **That is a small visible improvement**, and it is what lets `Enter` answer at
  once.

`PageWalk.changes` runs `find` again while the search is open. That run starts with a
yield, so several changes in one task replace each other and one search runs. That is all
that `refreshScheduled` did. If the search is closed and still finding when the page
changes, the fiber is stopped, as today; `n` searches again.

**`LAYOUT` is no longer heard.** It only led to a new search when the page's reading had
changed, and `PageWalk.changes` reports that. I'll prove this with the existing tests
before I take the listener out.

**What a press waits for:**

| Press | Waits until | On an ordinary page |
|---|---|---|
| `Tab`, `n` | the search has landed in the current reading, and the next match is in or the search has ended | nothing to wait for; answers in the press's task |
| `Shift+Tab`, `N` from a later match | the search has landed in the current reading | the same |
| `Shift+Tab`, `N` from the first match | the search has ended | the same |
| `Enter`, a press on the marked match | nothing, while the match they stand on is still in the page; else the search landing | the same |

The wait is an Effect in `stepping`. A newer press, a new query or the search closing
replaces it, and it checks the user's intent before it moves anything. `settle` and `take`
go, and with them the one place where a key could hold the page until a slow search caught
up.

A limit: on a page so large that a step does wait, a second `Tab` pressed during that wait
replaces the first instead of adding to it, so two presses move one match. Today they move
two, by holding the page. I'd accept that. A queue of presses would keep both and costs a
mechanism.

**What is derived from the atom**: `PageSearch` (the package interface, unchanged in shape;
`matches` stays the same frozen list while stepping), the marks, the count, the walk's
position and the rows' availability. The slice that extends `found` extends the ranges
beside it, so `foundRanges` goes. Copying the list for each slice costs what
`foundRanges` already pays today; `leaf-dev bench` on the largest page decides whether
that holds.

**Revealing a match.** The step's own fiber opens what covers the match, awaits the travel,
then records the popover it opened. Being replaced is what stops a late record, so
`shownStep` goes. `openedPopover` stays as one local in the service.

### Select mode: composing/select-mode.ts

What is left is what it says it is: the hint session, `visibleTargets()`, the mode's keys,
and `chooseTarget`. `SelectMode` is a service with `open`, `resume` (search left it
standing again) and `choose`. The hint session is made inside its Layer.

`hints.ts` stays as it is. `createHintSession` is already a factory; only where it is
called changes.

### Modes: dom/page-modes.ts

```ts
export type PageMode = Readonly<{
  id: PageModeId;                       // gains "page-search"
  nestsIn?: readonly PageModeId[];      // Select, search, area: Design; search: Select too
  keepsView?: boolean;
  stand: Effect.Effect<void, never, Scope.Scope>;
}>;
```

`PageModes` is a service with `enter(mode)`, `leave(id, { back })`, `leaveAll()` and
`onYield(hear)`. Each standing mode owns a Scope. `enter` runs `stand` in it, and leaving
takes the mode out of the reading, then closes the Scope. Both run in the caller's task.
Each mode, written as a value:

| Mode | `stand` acquires | its Scope closing |
|---|---|---|
| Select | arms the hints | disarms them |
| Page search | asks for the field | stops finding and waiting; clears the search unless it was accepted; closes the popover it opened |
| Draw | nothing | drops the stroke and the session |
| Design | keeps the tab's entry | clears it |
| Changes | nothing | ends the comparison without a word |
| Capture area | the opening and where the user stood | ends the opening |

Two rules change:

- **Entering the mode that already stands innermost does nothing.** Today it runs `stand`
  again, which only Select mode uses. Choosing Select mode from the menu while its hints
  stand would keep the letters typed so far instead of arming afresh. `/` during a search
  still asks for the field, since `open` does that itself.
- **`exit` closures no longer call back into the slot**, since the slot closes the Scope.

The order the header lists stays: innermost out first, each out of the reading before it
closes; then the new mode stands and draws; then views give way; then boxes. The
announcements stay with the acts the user makes, so a replaced mode says nothing.

**The hand-back is written once.** `enter` records the control the user was on
(`openLayer`), `leave(id, { back: true })` writes the `Leaving` record, and one view
(`ModeLanding`) lands them after the draw. Select mode and page search share it. Capture
area keeps its own Command, because it must first blur its overlay, which only its view
knows.

**How the surfaces give way.** I judged the header's two alternatives afresh:

- *Each surface derives whether it is open from the modes.* It can't. A comment box opens
  over Draw mode with every stroke, and over Design mode with every press. A mode standing
  doesn't mean the box is closed; a mode **starting** closes it. That is an event.
- *The surfaces read a value each start writes.* They would run when the enclosing
  `Atom.batch` commits, after the caller's focus move, and the half-put-away surface would
  draw.

So it stays a call in the caller's task. What changes is the direction. Today the slot
looks up a service that is built from the panel, which itself calls the slot, and only a
late `getService` breaks that circle. `PageModes` will be built before the panel and need
nothing from it, and application.ts registers one listener with `onYield`, as `Walks` does
with `onLetGo`. The one listener puts views away before boxes, so the order has one owner.
Panel and thread code get `PageModes` from the Layer that builds them.

### The pointer: which gestures are the same

| Gesture | Claimed at | Stops the page's events | Holds the pointer | Acts at |
|---|---|---|---|---|
| Draw stroke | pointerdown | all, and the default | yes | each event |
| Capture area drag | pointerdown | all, and the default | yes | each event |
| Alt press, Select mode's press | pointerdown | all; the default from mousedown on | no | click |
| Design mode's press | pointerdown, or a bare click in Safari | the same | no | click |
| Press on the marked match | mousedown | mouse events only | no | click |
| Selecting words | never | none | no | release |

- **The first five are one gesture**: a press the page never sees, owned from its start
  through the click its release owes. Two differences are real. A drag holds the pointer
  and acts on each event; a pointed press leaves `pointerdown` alone, since canceling it
  takes away the click it acts on.
- So `pointer-claim.ts` owns all five. At the press it asks, in this order, Draw or
  Capture area, Design, the armed aim, and the marked match, for a value:
  `{ drags: true, hears } | { drags: false, act }`. It keeps that against the press with
  `pressRecords`.
- A double click's second press takes the claim of the first, act included. That is all
  `continuing` did. It needs the last claim kept past its press, which is one variable in
  the Layer.
- **Selecting words is not one of them.** The browser owns that gesture and Leaf only
  watches it. `page-selection.ts` stays apart.

**The target under the pointer becomes a derived atom**, `pointed`: it reads the pointer
having moved, the page having moved, the modifier and the modes, and answers the target,
the hand and the crosshair. One subscription paints them, in the task the input came in.
`refreshAim`, `refreshCrosshair`, `aimMoved` and the joined `modes` string go. Design's
label reads the same atom.

**The box a chip is drawn at** is already read with the target at each arming, and
`hints.ts` measures it again as the scene moves. Deriving it would change `hints.ts` for no
gain a person sees, so I leave it.

**Draw** becomes a service whose `stroke` is one atom, updated as a value, and `liveStroke`
derives from it. `session` lives in the mode's Scope. `box-view.ts` gets undo and remove
from the service.

**Capture area** keeps its view. Its Scope holds the opening, and the opening object itself
is the key, so the `openings` counter goes.

**page-selection.ts**: `selecting` joins the press's own record, and `queued` moves into
the Layer. `offered` becomes derived from the selection, the press, the box and focus, with
its last value held during a press on Leaf's own controls. Seven writes go. One thing may
show: closing a box while its words are still selected would offer them in the field at
once, where today that waits for the next change to the selection.

## Rare cases, weighed

Dropped, or proposed to drop:

| Mechanism | What a person would notice | Lines |
|---|---|---|
| `stillFinding` and its notice | `Shift+Tab` from the first match on a page still being searched waits, then goes to the last match, instead of saying "Searching" and staying | ~12, and two tests change what they assert |
| `Stroke.invalid` | a stroke whose element goes away mid-drag disappears then, not when the finger lifts; the message is the same | ~10 |
| arming the hints again from the menu while they stand | typed letters stay | ~5 |
| `refreshMatchWalk` on `LAYOUT` | nothing, if the proof above holds | ~8 |
| `shownStep`, `refreshScheduled`, `openings` | nothing: replacing the fiber does their job | ~15 |

Weighed and kept:

| Mechanism | Why |
|---|---|
| closing the popover a step opened | a drawer left open covers the words the next steps land on. It is about 15 lines once the counter goes. Its comment says the maintainer may reverse it |
| `continuing` | a double click in Select mode is ordinary, and without it the page's link is followed |
| the claim at Safari's bare click | one line, and without it Design mode follows links on a phone |
| `inWord` | partial words are searched all the time, and pip labels show the result |
| `sameVisibleBox` | it decides which targets get letters |
| `drag.from` | a stray tap would wipe a finished area. It is three lines |
| the press on the marked match | the maintainer accepted it in place of a button |
| `session` | later strokes joining one drawing is how Draw is used |

## Two landings

1. **Page modes, page search and Select mode**: `dom/page-modes.ts`, `design-mode.ts`,
   `select-mode.ts`, the new `page-search.ts`, and the ways in and out in `drawing.ts`,
   `capture-area.ts` and `features/version.ts`, since a mode has to be a value everywhere
   at once. Every caller of `leavePageModes` moves too. `engagement.ts` names the new mode
   id. `matchPresses` moves to `page-search.ts` as it is, still the one owner of its press.
2. **The pointer's modes**: `aim.ts`, `pointer-claim.ts`, the rest of `drawing.ts` and
   `capture-area.ts`, `drawing-context.ts`, `capture.ts` and `page-selection.ts`. The
   marked match's press joins the claim here.

After the first, each mode, the search and the hints have one owner, and the pointer's
files work as they do now. I'd start the second once `claude/task-ddvfjt` has landed, since
it touches `page-selection.ts` and `capture-area.ts`.

## Sizes

Total lines, with today's code lines (neither blank nor comment) beside them.

| File | Now | Code now | After 1 | After 2 |
|---|---:|---:|---:|---:|
| composing/select-mode.ts | 1,380 | 1,053 | 360 | 360 |
| composing/page-search.ts | n/a | n/a | 610 | 590 |
| dom/page-modes.ts | 134 | 53 | 125 | 125 |
| annotations/design-mode.ts | 70 | 36 | 55 | 55 |
| composing/aim.ts | 393 | 235 | 390 | 190 |
| composing/pointer-claim.ts | 171 | 125 | 171 | 200 |
| composing/engagement.ts | 76 | 58 | 76 | 70 |
| composing/page-selection.ts | 456 | 305 | 456 | 330 |
| composing/drawing.ts | 624 | 474 | 615 | 500 |
| composing/drawing-context.ts | 107 | 75 | 107 | 90 |
| composing/drawing-ink.ts | 391 | 314 | 391 | 380 |
| composing/capture-area.ts | 600 | 493 | 590 | 570 |
| composing/capture.ts | 357 | 264 | 357 | 330 |
| **Total** | **4,759** | **3,485** | **~4,305** | **~3,790** |

These are estimates from going through each file part by part, and I'd expect to miss some
by a tenth. `page-modes.ts` hardly shrinks: it loses header and gains the Scope and the
shared hand-back, which leave four other files.

Census in these files today: 27 service lookups, 104 `atom-read`, 10 `module-state`. I
expect no lookups, and about 25 reads after both landings. The new state atoms are written
by one service each, as the walks' are.

## Tests

- `test_enter_selects_the_match_while_a_change_to_the_page_searches_again` waits for the
  count to read "…" after the page changes. The count now stays, so it will wait for
  `aria-busy` instead. What it protects, `Enter` choosing the match they stood on, stays.
- Three tests hold zero-delay `setTimeout` to keep a search unfinished. The search now
  yields through the browser's `scheduler.postTask`, so they must hold that. It also holds
  every other fiber on the page, so I'll check that each still proves its point.
- `test_a_step_back_past_the_first_search_match_stays_while_the_search_runs` and
  `test_a_step_back_after_the_page_changed_keeps_the_match_it_stood_on` assert the
  "Searching" notice. If you agree to drop it, they assert that the step lands on the last
  match once the search ends.
- `tests/runtime/page-modes.test.mjs` moves to the service and keeps its order assertions.
  Its last case, standing again, changes with that rule.
- New, in `tests/e2e/`: the matches and their marks stay while the page changes under an
  open search; a step waits and then lands without holding the page.

## Questions

1. **Page search as its own mode, nested over Select mode.** It is the largest
   simplification on the Select mode side. I recommend it. Agree?
2. **`stillFinding`.** Drop it, so a step back past the first match waits for the end? I
   recommend it. It changes what two tests assert.
3. **A second `Tab` while the first still waits replaces it.** Accept on pages that large?
   I recommend it.
4. **Surfaces hear a mode start through one registered listener.** Agree, or do you want
   the service kept?
5. **The words offered in the field, as a derived atom.** It may offer them slightly
   sooner. Include it in the second landing?
