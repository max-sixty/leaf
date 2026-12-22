# Two faults to fix in the card before 12:08 PT, and what may wait

A reviewer from another model family read `f57dc87f70` against `main` without running it. Check each in a browser first; if one isn't so, say it in your report. Delete this file in your next commit.

**Fix, ahead of steps 5 and 6. "Card ready to try" may go first if you already have it.**

1. **A press on half of a digit misses its option.** The digit stands astride the card's start edge and takes no pointer events, so its outer half falls through to the page. Press `m`, click the left half of the digit beside the second option: nothing is picked. Done and the add field have the same fault, and in a question nested in an option the press can pick the outer option. On `main` the mark's hit area covers its digit. Seat the whole digit inside its control's box, clear of the check on a pick (covering a little of an empty circle's edge is fine if it must). Then the exception in `dev/leaf_dev/in_page/focus_rings.ts` has nothing left to excuse: take it out, with its test. Without the exception that check must pass. Change the digit test to click the digit itself at its outer edge, not the card below it. The digit's place was never picked by the maintainer, so you may move it.
2. **A page's own `padding` on an option moves the circle out of the card.** "Settled: At reception" in `examples/developer/feature-gallery.html` sets `padding: 1rem`, which replaces the room kept for the circle, while the circle still moves back by its whole width: about 15 px outside the edge. The circle has to stay in the card whatever padding a page gives it. Prefer a layout in which it needs no room reserved in the option's own padding.

**Fix if it is a line or two, otherwise list it in the report:**

3. With a filter on, the first row that shows keeps the joining margin and square corners of a row that is hidden. The first and last options that show should set the list's edges.
4. A selected option in a quoted question (`data-lf-exhibit`) changes under the pointer, though it takes no press.
5. An option with no `across` room caps its pictures at 60dvh though its options stack. `main` capped them only where cards share a row.

**Take out:** the danger tone in `chip.css` if nothing draws it; the add field's own `pointer-events: none` on its digit, which `.lf-binding-seat` already gives; the `aria-hidden` in `option-face.ts` that `ScopeKeys.badge` already sets.

**Leave alone:** the shared rules for joined buttons (`data-lf-joined`, `--lf-joined-r`). They can go after this lands, in a change of their own.

The time stays 11:20 PT for the finished branch. If 1 or 2 can't be settled by then, say so at 11:20 rather than later.
