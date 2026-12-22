# One line for Safari 26.5, then "card final"

An agent on this Mac compared `4c52a135b8` in Safari 26.5 and 27.2. Everything it tried is the same in both but one press. Delete this file in your next commit.

**A press on Done is lost in 26.5.** It takes a question with several answers, at the foot of a page scrolled to its end: tick an option, type one of your own, press Return, click Done. In 26.5 the add field measures empty for a moment as focus leaves it. The new `lf-options > [part~="another"]` has no height of its own, so its row collapses, the page jumps 32 px under the pointer and the click lands on the field. `main` doesn't do this. This line, tried in 26.5, stops it:

```css
lf-options > [part~="another"] {
  min-block-size: calc(var(--lf-option-line) + 2 * var(--lf-option-pad) + 2px);
}
```

Put it in the rule that is there, in whatever form reads best, as long as the row keeps the height of one line with the field empty. No browser you have shows the fault, so add no test and say so in the report.

**Look at once, and fix only if it's a line:** a facts list (`<dl>`) between a name and its case left about 14 px extra above the case on `f57dc87f70`.

Everything else in the last note stands: the three filter cases, then a commit whose subject starts `card final`, by 11:20 PT.
