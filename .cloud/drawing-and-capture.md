# Draw mode, its ink and Capture area: what the second landing should keep

`drawing.ts` (628 lines), `drawing-ink.ts` (391) and `capture-area.ts` (609) are 1,628
lines, of which 1,295 are code. The accepted design took them to about 1,450. This page
says what else could go, what holds it there, and what a version at half the size would
lose. Line counts are of the files as the first landing leaves them, read by hand, so
they are good to about 10%. All three were read whole; none of what is proposed here is
built.

**My recommendation:** take the cuts in the first table, which nobody would notice or
nearly so. They bring the three to about 1,300 lines. Ask the maintainer about three
features (second table), worth about 220 more. Don't aim for half: it would take keyboard
capture and drawings that stay put through a revision, and `SOUL.md` promises both.

## What the drafts, the undo record, the page modes or the Capture view already answer

| Kept today                                                                                                                                             | Who can answer it                                                                                                                                                                 | Lines saved                           | What a person would notice                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capture area's `openings` counter, the key on every command, and the "is this still my capture" guards                                                 | `PageModes`. The mode can't be entered while it stands, so there is never a second capture to confuse with the first                                                              | 20                                    | Nothing                                                                                                                                                                                 |
| Capture area's `origin` and its `Leave` landing                                                                                                        | `PageModes.leave(id, { back: true })`, which already hands Select mode and page search back                                                                                       | 25                                    | Nothing, if the place it returns to is the same. Capture reads that place after open views have given way and `PageModes` reads it before, so this needs a test from an open menu first |
| `session` and `lastDrawn`, two records of the draft the last stroke went to                                                                            | One atom, with whether Draw mode has been left since                                                                                                                              | 10                                    | Nothing                                                                                                                                                                                 |
| `stroke`, a module variable, beside `liveStroke`, the atom drawn from it                                                                               | One atom holding the stroke, in Draw mode's own scope, with the ink deriving what it draws                                                                                        | 30                                    | Nothing                                                                                                                                                                                 |
| `targetNearest` in `drawing.ts` and `anchorForBox` in `capture-area.ts`: both ask which target on screen is nearest a point, and rank ties differently | One function, by Draw mode's rule                                                                                                                                                 | 20                                    | A capture centred in a gap between elements can be about a different element than today                                                                                                 |
| `removeDrawing` and `undoStroke` finding the draft, its element and its frame again                                                                    | The comment box's own undo history already records each stroke as a step (#1928). It answers only while a box is up, so Draw mode's `z` still needs the record for a box put away | 0                                     | —                                                                                                                                                                                       |
| Three nested components for the ink (`DrawingInk`, `Stands`, `InkMark`) and the `Face` they pass down                                                  | Two components, if the outer one can read the ink itself. I haven't checked that Effect UI lets `children` depend on a read                                                       | 25                                    | Nothing                                                                                                                                                                                 |
| The ink's Mount: marks followed, one rendering pass, sizes observed                                                                                    | Three other modules place boxes by `paintHomes`, and Design mode's legend also follows sizes and queues a pass. A shared placing Mount belongs in `target-paint-geometry.ts`      | 25 here, about as much in `design.ts` | Nothing                                                                                                                                                                                 |
| File headers that explain earlier designs (about 125 lines in the three)                                                                               | The commits                                                                                                                                                                       | 50                                    | Nothing                                                                                                                                                                                 |

That is about 205 lines. With the listeners and services the accepted design already
moves (`drawPointer`'s event switch, `getService` lookups), I expect 1,300 to 1,350.

The draft store can't answer more than this. It is already the one record of finished
strokes, and `heldDrawings` already reads the ink from it.

## Capture area's keys, handles and restarts

There are no handles: a pointer can only drag again. The repository records no use, so
the evidence below is why each was added, not how often it is pressed.

| Part                                                                    | Added by                                    | Why                                                                                                                                | Lines              |
| ----------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Arrows move, `Shift`+arrows resize, Enter attaches                      | #2245, in the first version                 | "so capturing never requires a drag"                                                                                               | 75                 |
| The preset area on the first arrow, not on opening                      | #3814                                       | A rectangle already there read as a selection waiting for a click, which did nothing. The maintainer chose this on the survey page | 8                  |
| Lifting a drag attaches at once                                         | recorded in the header as the user's choice | A drag then an Attach press made one intent two gestures                                                                           | 0; it saved a step |
| A tap attaches nothing and restores the area before it                  | #2245                                       | Touch: a tap while adjusting                                                                                                       | 10                 |
| A failed picture leaves the area up, and Enter tries again              | #2245                                       | "Known image-rendering failures leave the selection available to retry"                                                            | 20                 |
| A resize puts the area back in the window and stops a picture under way | #2245                                       | The crop is in window coordinates                                                                                                  | 12                 |
| A revision landing mid-picture refuses it                               | #2245                                       | The picture would show a page the comment isn't about                                                                              | 4                  |
| Choosing a field elsewhere ends capture                                 | #2245, rewritten in #10077                  | The user has started something else                                                                                                | 20                 |

The restarts are cheap. The keys are the only large part, and only the keyboard uses the
preset, the moves and the resizes, since a drag attaches as it lifts. Restoring the area
before a tap therefore matters only to someone who mixes the two.

## What half the size would lose

Half is about 815 lines. After the cuts above, another 500 would have to go. These are
the features that hold the lines, largest first:

| Feature                                                                                                | Lines                                   | What a person would lose                                                                                                                                                                                                                                                                                                   | Take it out?                                                                                                               |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| The words a drawing stands over, sent with the comment (`says`)                                        | 90                                      | Nothing on the page. The agent would no longer read which words were circled. It would get the element's heading and the start of its words instead, which it already gets for any comment on a whole element (`src/leaf/log/action_words.py`, `anchor_context`), and could ask for a picture (`leaf page picture`, #1737) | **Ask.** This is the largest single cut. First test on real drawings whether an agent answers as well from the picture     |
| Moving and resizing a capture by keyboard                                                              | 75                                      | A capture smaller than the window without a pointer. Enter could still attach the whole window                                                                                                                                                                                                                             | No. `SOUL.md`: "Every result a pointer reaches can also be reached by keyboard"                                            |
| Two frames for one drawing: the element's, or that of a picture inside it                              | 60, more in `drawing-geometry.ts`       | Ink on a chart or diagram inside a figure would slide off the part it marks as the figure is resized or panned (#2140)                                                                                                                                                                                                     | No                                                                                                                         |
| Ink left where its element stood, once a revision has taken the element away (`at`)                    | 45                                      | An unsent drawing would vanish from the page when the agent revises that part. Its comment box would still hold it (#1877)                                                                                                                                                                                                 | No. `SOUL.md` keeps a person's unsent work through changes. Dropping it here means a person has to know to look in the box |
| A stroke that starts in empty space belongs to the nearest element                                     | 30, or 10 once shared with Capture area | "Draw on something on the page" instead of a stroke. A circle around a figure usually starts just outside it                                                                                                                                                                                                               | No                                                                                                                         |
| Taking back strokes one at a time in Draw mode when the box is away                                    | 45                                      | `z` in Draw mode would do nothing until the box is up. The box's own Undo and `⌘Z` would remain                                                                                                                                                                                                                            | **Ask.** The box comes up as each stroke lifts, so this matters only after Escape                                          |
| Later strokes joining the first one's comment wherever they start                                      | 15                                      | An arrow from one paragraph to another would become two comments (#888)                                                                                                                                                                                                                                                    | No                                                                                                                         |
| A pen that follows its element when a widget redraws it mid-stroke, or freezes it first (`lf-inspect`) | 25                                      | A stroke begun over a playing recording would be lost or misplaced                                                                                                                                                                                                                                                         | No                                                                                                                         |
| A mark turned and scaled with a transformed element                                                    | 45                                      | Ink would stand crooked on a rotated or zoomed picture                                                                                                                                                                                                                                                                     | No                                                                                                                         |
| Retry, tap and resize handling in Capture area                                                         | 40                                      | A failed capture would close, and be started again from the menu                                                                                                                                                                                                                                                           | **Ask.** Closing with the error said is simpler, and capturing again is one press and one drag                             |
| Two fingers scrolling in Draw mode                                                                     | 12                                      | On a phone, a pinch would leave a stroke (#3868)                                                                                                                                                                                                                                                                           | No                                                                                                                         |

The three marked **Ask** come to about 175 lines here, and about 220 with the headers and
types that go with them. That would leave roughly 1,100. Getting from there to 815 needs
at least four of the rows marked No.

## Three faults a designer met

From `origin/claude/leaf-sketcher-interaction-dgcfrl`, read against the code as the first
landing leaves it. The first two are faults with a fix inside the second landing. The
third is the maintainer's choice, and nothing for it is built or started.

### 1. A new version lands during a stroke

`midComposition` holds a version for an open box, a selection, Select mode, page search
and a widget's drag. It names the two modes itself, and leaves out Draw and Capture area.

The one condition would be: **a version waits while a page mode is taking something from
the page.** Each mode says when that is, as an optional `takes` reading on its
`PageMode` value:

| Mode                                   | When it takes something                               |
| -------------------------------------- | ----------------------------------------------------- |
| Select mode, page search, Capture area | As long as it stands, since each lasts for one choice |
| Draw                                   | While a stroke is down (`liveStroke`)                 |
| Design, Changes                        | Never                                                 |

`page-modes.ts` would offer one reading, `pageModeTakes(get)`, and `midComposition` would
ask only that in place of its two named modes. About 10 lines more in all.

- **What a person sees:** the thing stays under their finger. The version lands as the
  stroke lifts, or later if the comment box it opens holds it, as it does today.
- **The order at the lift matters.** `finish` takes the live stroke away before it opens
  the box, so for a moment neither holds the version. Both writes must be one step
  (`Atom.batch`), with a test that lets a version arrive during the stroke and looks at
  the page as it lifts.
- **What it changes beyond the fault:** a version would also wait for Capture area. Today
  one that lands while a picture is being drawn refuses the picture, and one that lands
  before it moves the page under the rectangle.
- **What it doesn't cover:** new data in a widget, or a widget redrawing itself, isn't a
  version. The stroke follows its element there, or is cancelled if the element goes.

### 2. A finger on a slider moves it and draws

The claim cancels the pointer events of a press, and the browser moves its own slider from
the touch events, which only Capture area cancels. Draw mode can't cancel every touch as
Capture area does, because that would also stop two fingers from scrolling (#3868).

I tried this in Chromium on a plain page with one slider, the claim's pointer listeners and
Draw mode's `touch-action`:

| What the page cancels                                 | Slider after a finger drag | Two-finger scroll begun on the page |
| ----------------------------------------------------- | -------------------------- | ----------------------------------- |
| Pointer events, as today                              | Moved to 67                | Works                               |
| Pointer events, and every touch as it starts          | Stayed at 0                | **Stops working**                   |
| Pointer events, and a touch that starts on the slider | Stayed at 0                | Works                               |

So Draw mode's claim should also take a touch that starts on a range input, in
`pointer-claim.ts`, by the listener Capture area already has: about 6 lines. A range input
is named because it is the form control a browser drags from touch by itself. A person
loses only a two-finger scroll whose first finger lands on a slider. I tried neither
Firefox nor Safari, and a widget that listens for touches itself, rather than for
pointers, would need the claim to stop those too.

### 3. A drawing stays after the thing it was drawn on has changed

**What a drawn comment keeps today:**

- its strokes, in the coordinates of its element, or of a picture inside it;
- that frame's size, the window's size and the colour scheme;
- the words under the ink (`says`);
- the revision it was drawn on, which Leaf keeps whole.

It keeps **no picture**. `leaf page picture` makes one for the agent on request, by opening
the old revision in a browser on the agent's machine. The thread says only "Drawing
comment". Nothing compares the comment's revision with the one shown.

|                              | A. Only on its own revision, with a picture in the thread                                                                                                                                                       | B. Until a version changes the thing, with a way back to the old version                                                                                                   | C. Always, but marked as old                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **On the page**              | The ink goes with the next version, even one that changed something else. The thread's marker stays                                                                                                             | The ink stays through versions that leave its element as it was, and goes with the first that changes it                                                                   | The ink stays, faint or dashed, once its element has changed |
| **In the thread**            | A picture of the ink and what was under it                                                                                                                                                                      | "Drawing comment" becomes a press that opens the version it was drawn on, with the ink in place                                                                            | As in B                                                      |
| **The strike through a row** | Gone from the new row                                                                                                                                                                                           | Gone from the new row                                                                                                                                                      | Still across the wrong row, but faint                        |
| **What was lost before**     | Always visible in the thread                                                                                                                                                                                    | One press away. The page leaves the latest version to show it                                                                                                              | One press away                                               |
| **What it needs**            | The page drawn to a picture as the comment is sent, by the renderer Capture area uses, then uploaded and kept beside the log. It must also settle what happens when the drawing fails, or the person is offline | The server compares the element's source as a version goes live and records the drawings it ends. `moved` on the same event already does this for threads whose words went | B's record, and a second look for ink                        |
| **Cost, my estimate**        | 120 to 180 lines, and a change to the logged comment                                                                                                                                                            | 60 to 90 lines, and a field on the logged version                                                                                                                          | 70 to 100 lines                                              |

All three change a logged event, so each needs a new page protocol number.

- **A** is the one you'd look at first, and the only one where a person sees their sketch
  without leaving the page. Its weak point is the send. A picture takes time and can fail
  (Capture area has a retry for that), and a comment must never wait for one or be lost
  with it. The other is that a version that fixes a typo elsewhere takes every circle off
  the page.
- **B** is what I'd build first. It ends the wrong strike-through, keeps a circle that is
  still right, and uses the old version as the picture. Two things to try before choosing
  it: whether a version opened from Versions shows the ink as it was, which I read but
  didn't run; and an element that hasn't changed but shows different data, which the
  comparison would miss.
- **C** still points at the wrong thing, only more quietly. I'd leave it out.

A and B can be joined later: B decides when the ink leaves the page, and A's picture would
replace B's press. Whichever is chosen, `at` and the parked ink of an _unsent_ drawing stay
as they are, since those are the person's words in progress.

## What I would build

1. The cuts in the first table, with the rest of the second landing.
2. The fixes for faults 1 and 2, each with a browser test in `tests/e2e/`.
3. Nothing marked **Ask**, and nothing for fault 3, until the maintainer answers. My own
   view: drop the retry, keep `z` while the box is away, decide `says` on evidence, and
   take B for fault 3. If A is chosen instead, keep the retry's code, since the send would
   need the same thing.
