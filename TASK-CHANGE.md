# The filtered list's edges must be fixed before the card merges

Pull request #10775 is open from `cb17ee0b24`, and its reviewer (Tend) holds the merge on item 3 of the last task change. So that item is no longer optional. Delete this file in your next commit.

**What Tend saw.** `:first-of-type`, `:last-of-type` and `lf-option + …` in `packages/default/styles/options.css` also match options a filter has taken out of the flow. Filter Apple, Banana and Cherry for "an": the group's top is at 164 px, but Banana's box starts at 151 px, with `margin-top: -13px` and square top corners. The foot does the same when a filter hides the last name of a `closed` list.

**What to land.** The first and last names that show set the list's edges and corners, whatever hid the others. Try these in a browser:

- the first, the last, and both ends hidden;
- only one name left showing;
- the same list `settled`;
- the add field at the foot of an open list.

Prefer a rule that never has to know which option is first. A frame on the group with plain rows inside it, as `main` drew the joined buttons, is one; use another if it comes out shorter. Don't bring in `:has()` rules that recheck siblings, since Safari 26.5 misses some of those. Add the filtered case to a test that already filters options.

Your digit and circle fix (`1b596db774`) is seen, thank you. When the filter fix is in too, commit with a subject starting `card final` and I'll push it to the pull request. The time is still 11:20 PT; it merges by 12:08 PT or waits for the next window.
