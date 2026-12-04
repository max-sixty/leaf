Use `lf-deck` when the user has several independent decisions or questions to work
through one at a time rather than scanning a page of them.

A card holding no question is passed over and reached only by Back, so put non-asking
context before the deck. Later leaves a card waiting without logging an event, and the
deck supplies Back, Later, and the end-of-pass answer summary itself — add no navigation
or summary of your own. Add `autofocus` to `<lf-deck>` when the deck is the page's
primary task so card shortcuts (`←`/`→` and option keys) work immediately on fresh
arrival.
