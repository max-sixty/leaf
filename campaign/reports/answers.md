2027-01-02T08:51:51.337669Z The working tree is clean now, and there was nothing left to push. The untracked files were my local copy of `campaign/recorder/`, and all 16 were already on `playground-campaign`. 14 match its current tip. The other two, `in_page.mjs` and `recorder.mjs`, are the unmodified originals I started from, from an earlier commit on that branch (ff087c4ed7); another machine has updated them since.

I removed the local copy instead of committing it to `claude/task-0h4zsq`. That branch should hold only what the repository keeps, and the task sends the recorder to `playground-campaign`. So `claude/task-0h4zsq` has no changes and there is nothing on it to land.

My report above stands as written.
2027-01-02T08:51:35.272739Z I found nine causes worth acting on across the 15 pages. Two of them change what gets recorded, and both come from one function. Nothing in Leaf was changed. The recorder and all 160 run files are pushed to `playground-campaign` (168d6a2dc0) with a short `README-answers.md`. I opened no pull request.

- **Runs:** 4,725 acts on `main` at 56dfd929bb. Mouse and keys ran in Chromium, Firefox and WebKit, and touch in Chromium and WebKit.
- **Main has moved since.** In the files I checked for most of these causes, only two stylesheets differ: `packages/deck/defaults.css` and `packages/table/defaults.css`. I didn't rerun on the newer `main`.
- **Repair sizes are estimates.** I built and tested none of them.

## Proof that the recorder can see
- **Words that change on press and change back:** reported in Chromium (`ideas-to-implement`) and Firefox (`table`).
- **A control that moves 20px as it is pressed:** reported in Chromium (`table`) and WebKit (`ideas-to-implement`). One reply press on `table` went unreported, because by then the plant had moved the control back.
- **Cost:** one rewrite of the in-page reader, the judge and the driver, about 10 minutes. The first planted run then saw both.

## Causes, most harmful first

**A. Double-clicking a page's own link or toggle records something the person didn't mean.** (Interrupts someone at work.)
- **Link:** on `open-items`, double-clicking "§ Variance computation" scrolls the page. The second click lands on an unrelated question and answers it, off to the side of what they were reading.
  - By hand, when an option ended up under the pointer: 2 of 2 in each of the three browsers by mouse, and 2 of 2 by touch in Chromium and WebKit.
  - With nothing underneath, nothing was recorded.
- **Toggle:** double-clicking "They'll send it" on `medicines` records the renewal as agreed, then as "isn't agreed after all" (1 of 1 by hand in each of the three browsers). Controls on `flat-hunt` and `letters` also recorded twice, such as "See it Saturday", "Train" and "Keep up with".
- **Code:** `placeOf` in `browser/runtime/annotations/composing/pointer-claim.ts`. It treats everything the author wrote as one place, so the double-press guard covers only controls Leaf draws.
- **Repair:** count an author's links and `aria-pressed`/`aria-checked` controls as places of their own, about +3/−1. It would mend both.
- **Maintainer's call:** #12045 chose "the page's own content is one place" so that pressing Next twice still steps twice. This repair narrows that choice.

**B. Accepting or rejecting a suggestion in a deck loses the keyboard's place.** (Interrupts anyone using keys.)
- The next card appears, but `1` does nothing, and Tab goes to the page map.
- **Counts:** the recorder saw it 24 of 24 times in held presses on `developer/deck` (mouse in three browsers, touch in Chromium). By hand it was 12 of 12 by click and Space. After picking an ordinary option, `1` works.
- **Code:** `packages/deck/widgets/lf-deck.ts`, about lines 712–760. The suggestion's buttons sit in the margin, outside the deck, so focus is dropped instead of sent to the next card.
- **Repair:** about 3 lines.

**C. Double-clicking a deck option also loses the keyboard's place.** (Interrupts anyone using keys.)
- No second answer is recorded, but `1` then does nothing.
- **Where:** `catch-up` and `deck`, in all three browsers by hand, and by touch in Chromium and WebKit.
- **Code:** `[data-lf-deck-settling] { pointer-events: none }` in `packages/deck/defaults.css` lets the second press fall through to the deck.
- **Repair:** about +4, separate from B.

**D. A pressed answer on `medicines` can't be read while the pointer rests on it.** (Noticed by anyone who presses it.)
- "They'll send it" turns white on pale grey until the pointer leaves, in all three browsers. Its neighbor "It's in the fridge" stayed readable.
- I noticed this in a picture; the recorder can't see it.
- **Code:** the hover rule at `examples/medicines.page/medicines.css:1094` outranks the pressed rule below it.
- **Repair:** about 1 line.

**E. Undoing "Dismiss all" drops the keyboard's place.** (Interrupts someone using keys.)
- **Where:** `open-items`, in all eight browser and input combinations, and 2 of 2 by hand. Undoing a single Dismiss holds.
- **Code:** `packages/work/widgets/lf-open-items.ts`. The "Dismissed 2" line that holds focus goes away, and `FocusAfter` runs only for the widget's own actions.
- **Repair:** roughly 5 lines.

**F. Some example widgets lose focus when the pressed button goes away.** (Interrupts someone using keys.)
- **Where:** "1 place" on `flat-hunt`, and "Start from nothing", "Put in tonight", "The rehearsal before" and "Close" on `rehearsal`. There were 28 such acts, in all three browsers.
- **Code:** `lf-flat-hunt.js` and `lf-rehearsal.js`, which don't send focus on as the widget guide asks.
- **Repair:** a line or two per button. Open PR #13482 adds the same advice for page scripts, but doesn't change these widgets.

**G. "Take: …" counts as Done before it counts as In progress.** (Only someone looking.)
- The Done count goes 3, 4, 3 and the page shifts for 70–225 ms. It showed in 23 of 24 held presses, in all three browsers.
- **Code:** `doneQuestions` in `lf-open-items.ts` guesses before the server's answer arrives.
- **Repair:** about +2.

**H. Key hints change while a button is held, then change back.** (Only someone looking.)
- **Where:** pressing "8 left" on `table` hides its key badges (27 of 27 held presses). On `open-items` the floating bar loses its question marks, and its words slide about 94px.
- **Code:** `shown` in `browser/runtime/dom/keyboard/shown-keys.ts` and `fieldWalk` in `panel/field.ts`, which follow focus as soon as the button goes down.
- **Repair:** keep the shown hints while a press is held, about +5. It should mend both.

**I. The margin marker blinks out when a question is answered.** (Only someone looking.)
- It is gone for 28 to about 270 ms: 94 acts, mostly on `release-notes`, `review-parts` and `ideas-to-implement`, in all three browsers.
- **Partly known:** open PR #13259 would remove the question marker. The gap after Reject is separate: the options box folds and reopens (`cluster.options.hidden` in `margin-rail.ts`).
- **Repair:** about 3 lines for the Reject gap.

**Too small to act on**
- The green question bar drops out for 5–120 ms as a card or tab changes (33 acts). I couldn't see it on most of the film.
- The `alert-review` tabs nudge 4px on Space.
- A deck card's number badges turn to circles as it fades.

**Known issues:** I read the 53 open titles through `gh api`, because `gh issue list` is refused, then the 15 newest again at the end. Only #13259 and #13482 overlap with these causes.

## What held
- **Drafts:** typed words, focus and selection survived a reply, a revision, Save and Discard in all 120 acts, on `edit-a-draft`, `release-notes` and `catch-up` in three browsers.
- **Held keys (Chromium):** holding Enter, Space, `1` or `2` recorded at most one answer.
- **Double-clicking Leaf's own controls:** "Take" and "Dismiss" recorded once in all three browsers.
- **Accept and Reject outside a deck:** focus stayed, and Ctrl+Z brought it back, 12 of 12 in three browsers.
- **`table` by keys:** Enter marks a row and moves on, and the arrows work, in three browsers.
- **Quietest pages:** `work-review` had nothing by touch in Chromium, and its only mouse finding was an intended move.

## What I couldn't check
- **Coverage is a sample.** Most runs stopped at nine controls a page, not every control.
- **Thin spots:** WebKit by mouse on `release-notes` crashed twice, so it has only 3 controls and 14 acts. WebKit touch never reached the deck's suggestion, and the draft run found no draft to type in on `developer/deck`.
- **Double presses:** my first mouse runs in Chromium and Firefox sent double clicks wrongly. I dropped those 256 acts and reran doubles on 14 of the 15 pages; `edit-a-draft` was not rerun.
- **The recorder can't see:** poor contrast, changes shorter than a frame, a real finger or on-screen keyboard, or whether Tab reaches a control, since it puts focus there by script.

The archive has a picture for every cause except E, plus both planted faults and the before/during/after strips.
