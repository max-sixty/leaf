# The panel's walks and dialogs: ledger and design

Read at `effect/app-seams` (de005b5), before any change. This file doesn't land.

"Often" below is my judgment from what the key or control is for; Leaf logs no usage.
Commits come from `git log -S` over the full history. Line counts are total lines, with
code lines (no comments or blanks) in brackets.

## What I need from you

1. Do you accept the design in "One walk" and the split of files under "Sizes"?
2. Which of drops D1 to D7 do you accept? Each changes something a person could notice.
   D8 to D12 change nothing anyone sees, and I'd do them unless you object.

If you only say "go", I'll build the design with every drop in the table.

## 1. The walks today

### What each walk supplies, and what it says again

| | Threads `t` | Questions `q` | Changes `h` | Search matches `n` |
|---|---|---|---|---|
| Where | `panel/navigation.ts` | `panel/question-walk.ts` | `panel/change-walk.ts` | `annotations/composing/select-mode.ts` |
| Stops | `threadWalkStopsAtom` | `stopsAtom`; `pageStopsAtom`; `stopsWithin(region)` | `comparisonChanges(get)` | `matches`, which grows as the search runs |
| On a stop | `currentStop` | `currentLocationStop` | `currentChange` | `activeMatch`, an index it writes |
| At a stop's place without being on it | the thread on the passage | the question or thread let go of | none | none |
| Next | `ListNavigation.step`, else `stepFrom` | same | same | `ListNavigation.step` |
| Arrival | open the thread, or show the draft's box | the question view's, the thread's, or travel to the subject | reveal, focus, scroll | reveal, select |
| Position reader | hand-written | hand-written | hand-written | hand-written |
| Jump to pip N | calls the step again with an index | same | same | `jumpToMatch` |
| Name of the list | built twice: in the reader, and as `stepWalk`'s fallback label | twice | twice | once |

The first three are one walk written three times. Each builds a position from its stops
and its "on a stop" reading. Each answers `resolveSettled` with the same two branches (step
off the current stop, else `stepFrom`). Each checks a target index before and after the
call, and passes itself back in as `jump`. `stepWalk` takes 13 options so that they can.

What is particular to each:

- **Threads.** Some stops are unsent comments. Landing elsewhere closes the box of a
  comment the walk stepped off. A thread drawn at the passage the user stands on is where
  the press arrives.
- **Questions.** Two items can share a stop. A Questions card, a thread that asks a
  question, and a widget all count as standing on the stop. A tally walks only its region.
- **Changes.** The walk belongs to a mode, so its pips show at rest with no step taken. A
  removed block's stop is a stand-in.
- **Search.** It isn't the same walk. Where the user stands is an index it owns, the list
  grows under it, and a step may first have to wait for more matches. It shares the pips,
  the position and the jump, and nothing about the origin or the step in flight.

### State the walks keep

| State | Writes it | Reads it | What a person meets | How often | Added by |
|---|---|---|---|---|---|
| `cursor` in `current-target.ts`, stepping | a step; its landing; any input | the next step; smooth scrolling in `anchor-travel` and `margin-bars`; the pips | a second `t` pressed before the first lands goes on from where the first was going | often | #7861 (c778a90), #10360 (446c652) |
| `cursor`, parked with a place | Escape from a stop (`onLetGo`); ended by a press on the page or a new location | `walkOrigin`, the pips | Escape and then `t` returns to the stop, and `t` again goes on | often | #7861 |
| `cursor`, parked with no place (`scrollChoice`) | the same, from a thread about the whole page | `walkOrigin` | the same, for a thread with no passage | now and then | #7850 (9a052e3), asked for by the maintainer |
| `cursor.fallback` | copied from `parked` as a step begins | an arrival that fails | Escape, `t`, then a newer key cancels the arrival: the next `t` still starts from the parked place | rarely | #7861, #9569 (f02340b) |
| `cursor.leftStops` | each step off a draft | the landing | comment boxes passed on the way close | now and then | #7861 |
| `heldPlace` in `current-target.ts` (`let`), and `held` in `page-place.ts` (`let`) | a press or focus moving into the panel | the walks, Align, menu rows acting on the page | after stepping into the panel, `t` and `g z` still act from the passage they were reading | often | #1418 (3503cfa) |
| `wentTo` in `question-walk.ts` (`let`) | every move of focus but a Tab | only a tally's Next question | Shift+Tab back to a tally and Enter goes on from the last question | rarely; a tally is one widget | #2633 (8968909) |
| `pageStopsAtom` | derived | only `wentTo`'s follower | none of its own | | #8462 (47b319f) |
| `walking` in `walk-position.ts` | a step, a widget's `WalkStop`, any owner ending it | the pips, presses on them | which walk's pips stand | every step | #344 (fb15f70), #9676 (f539e4e) |
| `shown` in `walk-position.ts` | `walkPublication`, once a frame | the field, the ring on a Questions card | the strip doesn't blink when focus passes through nothing mid-move | every step | #9898 (dc95720) |
| `standingPlace` | `WalkStop`'s Mount | the comment target | `c` on a chart point names that point | on charts | package interface |
| `chosenGrouping`, `agentLayout` | the choosers | Questions, Tasks | the user's chosen grouping | now and then | the maintainer chose the groupings (file header) |

Behavior with no state of its own:

- `stepFrom` with a `view` origin starts from a stop in sight above the paragraph being
  read. Every first `q` or `t` on a fresh page uses it (#6327, b8f70ba).
- `enter` starts inside a selected tab's panel, from either end. Tests pin both keys.
- `nextOpenThread` is where Resolve goes. It is common, and the maintainer chose that
  Resolve moves on (#10887).
- Questions' order (`groupsOf`, 113 code lines) is the view's, not the walk's. It lives in
  the walk's factory, so `panel.ts` passes a `questions` object down to its views.

### The rest of `navigation.ts`

The reading steps (`j`, `k`, `d`, `u`, `g g`, `g G`) and Align (`g z`) share nothing with
the thread walk but a file and a key component.

| Part | What a person meets | How often | Added by |
|---|---|---|---|
| `stepStart`, `chainStep`, `stepAlong` | a key moves what they are reading, then what holds it | constantly | |
| `regionForStep` | the first `d` on a workspace whose page can't scroll moves the largest pane | on workspaces | #5456 (db6bdb4), "a call Max may reverse" |
| `mainFits` | `u` moves a log that opens at its newest entry | rarely | #5456 |
| `lf-sample-step` listener | a step a sample can't take moves the page around it | on pages with samples | |
| `currentItem`, `alignTop` | `g z` | now and then | |

## 2. The dialogs and Go-to today

### Go-to (`go-to-sequence.ts`)

| State | Writes it | Reads it | What a person meets | How often |
|---|---|---|---|---|
| `armed` | `g`; a taken target, a miss, Escape, focus entering a box, the window losing focus | its keys, words, jumps | Go-to stands | often |
| `targetFilter` | `g t`, `g h`, `g f`, `g m` | keys, words, hints | only one kind of target keeps its chip | now and then |
| `pageKeys` (`let`) | arming | the codes | a control wears its own key, such as `r` | each `g` (#7562, b67c5ab) |
| `pageCodes` | the function that reads the scene | the keys, a miss | that key takes the target | each `g` (#7562) |
| `drawnJumps` (a `Map`) and `edgeSteps` (`let`) | a Mount; the function that reads the scene | the scene, the codes | jumps at the page's top and bottom while Go-to stands | each `g` (#10152, #7547, #7550) |

`visibleCandidates` is called a read but writes three things: the jumps' styles,
`edgeSteps` and `pageCodes`. `armOrRest` then clears each one by hand inside a batch.

`pageKeys` has to be carried, because arming changes which keys the keyboard holds.
`pageCodes` doesn't. It keeps a key claimed after its target has left the scene, so that the
key reports a miss, but Go-to already claims every key and reports a miss for the rest.

### Page Map (`page-map-dialog.ts`)

It is already an Effect UI component with its state in a Model.

| State | Writes it | Reads it | What a person meets | How often |
|---|---|---|---|---|
| `mapOpening` | `openPageMap`, `KeepPlace` | the root, which draws the map | the map opens on an entry; after a move ends it, its search words return next time | the opening often, the words rarely (#4270, b530573) |
| `captured`, `returnTo` in the Model | `CaptureMap`, a Command run before the first draw | the view, dismissal | Escape hands them back to where they were | every opening |
| `query`, `closing` | the search; any way out | the view | | every opening |
| the frame in `PressMapControl` | a press on a row that unfolds others | focus | focus lands on the first row revealed | rarely; only a cluster's disclosure (#9258) |
| `HoldPlace` | each new sheet | scroll | a row joining above doesn't push theirs down | now and then |

`features/contribution-controls.ts` already does what the frame does by hand:
`requestControlFocus` records that focus is wanted on an entry, and the map's `Asked`
message lands it once a draw shows that row.

### State other panel modules keep

| State | What it buys | Verdict |
|---|---|---|
| `walkedCard` (`let`), `work-list-view.ts` (#9715) | while the panel hides the stop, its card wears the ring and counts as where the user is | keep the behavior; an atom that the card's Mount alone writes |
| `pendingSeats` (`Set` and a microtask), `work-list-view.ts` (#8794) | opening N cards measures layout once, not N times | one Mount on the list, which reads every new card's height and then writes them |
| `iconUrls` (`Map`), `page-status.ts` | saves re-encoding a small SVG when the page's tone changes | delete |
| `loadingReading` (`let`), `inspection-view.ts` (#10133) | retries `import()` after a failed fetch | delete: `import()` already does this |

I tried the last one with a module that answers 503 once and then 200. Chromium 160, Firefox
162 and WebKit 27.2 each failed the first `import()`, fetched again on the second and served
the third from memory (two fetches in all).

## 3. What Effect UI already does

Quoted from the installed `effect@4.2.1`.

- **`HtmlCommand`**: "The element operations run after the render caused by the issuing
  `update` commits." This is the frame Page Map waits for by hand.
- **`UiAtom`**: "`share` turns an Atom into a `SharedKey`. A component lists it in `reads`
  like any other provider and re-renders when the Atom changes." The guide on sharing
  atoms adds: "Use an Atom as the provider when the state already lives in Atoms, or code
  outside the tree reads and writes it too." Go-to's sequence and the walks are read by the
  keyboard, the panel and the page, so they stay atoms.
- **`ListNavigation.step`**: "Moves an index by one step (`1` or `-1`) within `[0, last]`,
  following `loop` at the ends." The file adds: "`step` and `target` return indexes; the
  caller moves focus or updates a highlight". It is already used everywhere, and it knows
  nothing of origins, places or arrivals. I found no kit part that does.
- **`Subscription`**: "If you can say "while ...", use a Subscription. A Subscription's
  source is a service or the clock, never a captured global". The walks' listeners last as
  long as the page, not one component, so they belong in a Layer's scope.
- **`kit/Dialog`**: "The portal is a presentational `<div>` shown as a manual popover, in
  every mode". `records/dialog-opening.ts` rules this out: "every engine leaves a popover
  outside an open modal inert, and these open over whatever the page shows, a page's own
  modal dialog included." Page Map keeps `h.dialog.modal(open)`, which the modals guide
  gives for "A controlled modal where the browser owns modality".
- **`HtmlSubscription.keySequences`** is described as "for one with multi-key rows such as `g`
  then `l`", where "one" is "a table of keyboard shortcuts". Go-to's codes come from what is on screen, not from a table,
  and Leaf's keyboard dispatcher (item 2 of the transition) owns the page's keys. Using it
  here would make two owners of keydown.

## 4. The design

### One walk

A walk is a value. Its stops are an atom, and it has one arrival.

```ts
// records/walks.ts
export type Stop = { key: string; place: Element | null; mark: StopMark };
export type Walk<S extends Stop = Stop> = {
  id: WalkId;
  keys: readonly string[];               // a repeat of these goes on from the pending stop
  press: FieldPress | null;              // what the field offers beside the pips
  stops: Atom.Atom<readonly S[]>;
  names: (get: AtomRead) => { noun: string | null; qualifier: string };
  on: (get: AtomRead, at: Origin) => string | null;    // the stop the user is on
  near?: (get: AtomRead, at: Origin) => string | null; // the stop at their place
  arrive: (stop: S) => boolean | Promise<boolean>;
  landed?: (stop: S) => void;
};

export class Walks extends Context.Service<Walks, {
  step: (walk: Walk, dir: Step, from?: Origin) => Promise<boolean>;
  goTo: (walk: Walk, key: string) => Promise<boolean>;  // a pip
  join: (walk: Walk, key: string) => string | null;     // arrived another way
  origin: () => Origin;
}>()("leaf/Walks") {}
```

`walkPosition(get, walk)` and `walkLeads(get, walk)` are ordinary functions over any walk.
They replace the three position readers, `threadWalkLeads` and Questions' `leads`.
`stepWalk`, `resolveSettled` and the duplicate labels go.

`Walks` is built in `Layer.effect` from the registry and `Notifications`, and registers its
three listeners (let go, location, input) in its scope rather than at import.

**The cursor becomes two facts.** Today one union holds `idle`, `stepping` or `parked`, so a
step has to copy the parked place into `fallback` and put it back if it fails. Kept apart,
nothing is copied:

- `flight`: the walk, the stop being arrived at, and whether a repeat goes on from it.
- `parked`: what the user let go of, until they land somewhere or act on the page.

A step writes `flight` and leaves `parked` alone. A landing clears both, and a failure
clears `flight`. This replaces `walk-cursor.ts` (229 code lines) with about 60.

`heldPlace` and `page-place.ts`'s `held` become one atom that `page-place.ts` writes.

Still carried, because the source is gone by the time it is needed: `parked`, the held page
place, `pageKeys`, and the height a card first stood at.

`shown` stays a copy made once a frame. A walk whose position reads null has ended, and it
must not come back when the user next clicks a stop, so something has to notice the null
after the move has finished. I looked for a derived form and found none.

**The search** keeps its own step. It takes the new position and jump, and its three copies
of "set the index, show it, land, announce" become one function.

**Keys.** `NavigationKeys` and `QuestionWalkKeys`, each with its own message, Command and
shared scope, become one component and one Command over the page's rows. Changes' keys join
them as a scope that stands while comparing, which removes `declareKeys` there.

### Go-to

One atom holds the sequence: `null` at rest, else `{ pageKeys, filter }`. Resting sets one
value. The jumps are drawn from an atom, derived from the armed sequence and the reading
steps, that gives each edge's box and corner. The scene finds the jumps as it finds any
other target, so `drawnJumps` and `edgeSteps` go. The page's codes are read from the scene
the hints already hold, so reading the scene writes nothing.

One risk: the jumps must be drawn before the scene that puts chips on them is read. The
hint session already waits for a draw as it arms. If that proves too late or too early, I'll
keep the Mount that positions them and tell you, rather than add a second wait.

### Page Map

A press on a disclosure activates it and calls `requestControlFocus` for the first entry it
names. The frame, the visibility search and the retained intent go. `openPageMap` records
where to hand the user back as it is pressed, so `CaptureMap`, `Captured` and the undrawn
first state go. The rest stays, with a shorter header.

## 5. What I'd drop

Lines are code lines, estimated.

| | Mechanism | What a person would notice | Lines |
|---|---|---|---|
| D1 | `wentTo`, its follower, `pageStopsAtom` and `explicitStopKey`. A tally instead goes on from where the walk last landed in its region | If they **clicked** into a question, then tabbed back to the tally and pressed it, it starts from what they can see of the region, not from that question. After a landing by Next question or `q`, nothing changes | 45 |
| D2 | the test for whether a tally's region holds every question | the position always ends "here", even when the region is the whole page | 8 |
| D3 | staying put on the only stop | with one thread on the page, `t` while in it arrives again, which can scroll it back to where `t` lands; today nothing moves. `q` already does this | 15 |
| D4 | a scroll key ending a park with no place at once | after Escape from a thread about the whole page, `t` pressed while `j` is still gliding goes on from that thread, not from the view | 10 |
| D5 | Questions counting items, not stops, to decide whether to offer Next question at rest | standing on the one place where two items wait, the field no longer offers a press that only brings them back there | 6 |
| D6 | Page Map searching for the first *visible* entry a disclosure revealed | if a widget reveals entries but hides the first it names, focus stays on the disclosure | 15 |
| D7 | the list of drafts stepped off (`leftStops`); a landing closes every other draft stop's box | a box they opened by hand on another draft also closes, with its words kept. I'll first check that closing a shut box does nothing | 18 |
| D8 | `iconUrls`, `loadingReading`, the microtask behind `pendingSeats` | nothing | 20 |
| D9 | the early exit in `regionForStep`, which skips measuring smaller panes | nothing, if the bench shows no growth | 14 |
| D10 | `pageCodes` remembering keys whose targets have gone | nothing: the same miss is reported | 12 |
| D11 | `CaptureMap` and the undrawn first state | nothing, if focus at the press is what the Command reads now; the hand-back tests decide | 22 |
| D12 | `threadWalkLeads`' separate list, which avoided finding places | nothing | 20 |

Weighed and kept:

- **`enter`** (a selected tab): about 12 lines. Without it, Shift+`q` from a tab would leave
  the panel the tab just opened, which changes what the walk visits.
- **A park with no place, and the question inside a parked thread**: the maintainer asked for
  them (#7850, #10360).
- **`regionForStep`'s tie-breaks and `mainFits`**: side-by-side panes of one size are the
  ordinary workspace, and tests pin both.
- **`edgeJumpedNow`**: the maintainer's rule that a set key always replaces a generated
  letter (#7550).
- **`lettersLeft < 2`**: rarely true, but with one letter left `codedHints` never ends its
  loop, so the guard prevents a hang.
- **Page Map's search words after a move**: `SOUL.md`, on typed words.
- **The pips, their place before the field, Next question at rest and Compare's walk at
  rest**: the maintainer's choices, stated in the headers.

## 6. Sizes

| File | Now | Expected |
|---|---|---|
| `records/walks.ts` (new): origin, park, flight, step | | 300 (250) |
| `records/walk-cursor.ts` | 256 (229) | gone |
| `records/current-target.ts`: only what a node stands for | 675 (458) | 250 (195) |
| `records/walk-position.ts`: which walk stands, `WalkStop`, `rowWalk` | 713 (502) | 330 (260) |
| `records/walk-pips.ts` (new): the strip's views | | 150 (135) |
| `panel/navigation.ts` | 721 (533) | gone |
| `panel/thread-walk.ts` (new) | | 170 (140) |
| `panel/reading-steps.ts` (new): steps and Align | | 230 (185) |
| `panel/page-walk-keys.ts` (new) | | 90 (80) |
| `panel/question-walk.ts` | 1,006 (743) | 230 (195) |
| `panel/question-groups.ts` (new): seats, order, preferences | | 260 (220) |
| `panel/change-walk.ts` | 236 (186) | 130 (110) |
| `panel/page-keys/go-to-sequence.ts` | 1,394 (1,010) | 480 (425) |
| `panel/page-keys/go-to-targets.ts` (new): what the scene holds | | 370 (310) |
| `panel/page-keys/go-to-jumps.ts` (new) | | 90 (80) |
| `panel/page-map-dialog.ts` | 1,065 (826) | 880 (780) |
| `panel/page-place.ts` | 42 (27) | 35 (25) |
| **Total** | **6,108 (4,514)** | **3,995 (3,390)** |

`select-mode.ts` (1,393) should lose about 25 lines, and `work-list-view.ts`,
`page-status.ts` and `inspection-view.ts` about 25 between them.

About half of the reduction is comments. The code falls by about a quarter, mostly from the
walks and what is split from them (2,651 to about 1,770). Go-to's code falls by
about a fifth. Page Map changes least, because most of it is its view.

Census now: `atom-read` 815, `module-state` 168, `service-lookup` 113, `draw-wait` 23,
`ref-escape` 43, `headless-mount` 5. I expect `module-state` to fall by 4 (`heldPlace`,
`held`, `walkedCard`, `loadingReading`) and `service-lookup` by about 5, with no class
growing. `let` inside a factory and a module-level `Map` or `Set` aren't counted, so
`wentTo`, `pageKeys`, `edgeSteps`, `drawnJumps`, `pendingSeats` and `iconUrls` leave without
showing there.

Tests: `walk-cursor.test.mjs` (430) becomes tests of the same sequences through `Walks`.
Tests that import moved names change only their imports. If an assertion has to change for a
drop above, the final report will name it.

## 7. Order of the build

1. `Walks`, with threads, questions and changes on it, and `walk-cursor.ts` gone.
2. The splits: reading steps, question order, pips, one key component.
3. Go-to.
4. Page Map and the four pieces of state in other panel modules.

Each step is pushed once its focused tests pass in Chromium and Firefox.
