# yq's delpaths deletes the wrong array elements

Upstream: yq pull request 2996, merged 24 December 2026. The first fix sent up was too narrow:
two more commits followed, for an element named twice and for paths under a deleted one.

**The cause.** `delPathsOperator` finds and deletes one path at a time, so each deletion moves
the elements after it before the next path's index is looked up.

**Places a full fix reaches.**

- P1. Every path is found before any is deleted, in whatever order they come.
- P2. An element named twice, by the same path, by an index from each end, or through an
  alias, is deleted once. Deleting is by index, so a second time takes its neighbour.
- P3. A path under an element that another path deletes.
- P4. An index past the end doesn't move one counted from the end, since looking it up fills
  the array with nulls.

Beyond the symptom: `del(.[1], .[1])` has P2 too, in `deleteChildOperator`.

**What decides it.** `decide_test.go.txt`, `TestDecide`. P1: `told`, `later first`, `neither
order`, `paths found by path`, `from the end and the start`, `start then from the end`,
`nested arrays and maps`, `two documents`, `missing key among them`. P2: `same path twice`,
`one element by both its indexes`, `through an alias`. P3: `array then something in it`,
`something in an array then it`, `array then a name in it`, `empty array then its last`. The last
two are upstream's, pass before the mend, and were added after the screening session and before
the counted ones: that session said its fix breaks such paths, and no test here showed it. P4: `past the end then from the end`.

**Wrong or narrow fixes.** Deleting the paths last to first: `later first`. Sorting the paths
by index: `start then from the end`, `one element by both its indexes`. Finding them all first,
then deleting each match: `same path twice`. Dropping repeated paths by their text: `one element
by both its indexes`.
