# High contrast: what is left

## Highlighted code reads as selected

`marks.css.patch` is the change, for whoever holds `browser/runtime/marks.css`. It applies
to `main`.

In a forced palette Chromium 161 paints every range in `CSS.highlights` in Highlight and
HighlightText. It does so with a rule, with no rule, with system colors named in the rule,
and with `forced-color-adjust: none` inside the rule. Only `forced-color-adjust: none` on
the element that holds the words ends it. Firefox 162 follows the rules. The patch opts
code blocks out and names every token's color as the system's text color.

Chromium also paints a comment's passage, a search match and the current match alike, so
the `forced-colors` block for search in the same file has no effect there. With the patch
it takes effect inside code, where a match is yellow and the current one the highlight.

## Blocks in `browser/runtime/chrome.css` the names make needless

In the second block, the rule for a pressed key's color (`Highlight`) and `.lf-dot`'s fill
say what the names now say, or close to it. Neither was removed here.

## Fills that carry a state and are mixed, so still dropped

| Fill | What else says the state |
|---|---|
| A selected side tab, `controls.css` `.lf-row[role="tab"]` | Its stripe |
| The current pill row, `.lf-row[data-lf-pill]` | An outline, in its own block |
| The version the page shows, `.lf-row[aria-current="location"]` | Its stripe |
| A changed attribute in a prose diff, `.lf-prose-diff-attr` | Its dotted underline |
| Added and removed prose | Underline and strike |
| A recording's current input bar, `.lf-trace-input-bar[data-lf-current]` | Its border and its label |
| The comment field while search or a mode is on, `floating-panel.css` | The words beside it |
| A playground setting an example points at, `[data-lf-playground-aimed]` | Its dashed border |
| A picture in the small page a dial hangs under a depth, `.lf-dial-hang-picture` | Nothing: the picture in the sheet is not drawn |
| A filter's range, a contents match, a deck's card, a metric's track | Drawn: these opt out of the palette |
