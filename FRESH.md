# Three modules, as if written today

What the browser runtime's three largest modules would be if they were written now from
what a person or an agent relies on. "Lines" are lines of code, comments and blanks left
out. `passages.ts` is measured after `claude/quote-search-jz0w13`, which this work starts
from. The numbers for the panel and the margin are estimates from reading; passages is
built on this branch, which takes out 507 lines in all with its readers.

| Module                                    | Lines now | Written today   |
| ----------------------------------------- | --------- | --------------- |
| `readings/passages.ts`                    | 2,061     | 1,604, as built |
| `panel/panel-view.ts`                     | 2,131     | about 1,700     |
| `annotation-overlay/margin-projection.ts` | 1,651     | about 1,000     |

**Proved here: passages.** It is the only one of the three whose rewrite no other work
owns, and nothing in it that goes is something a person sees. Its extra lines come from
reading the same words two ways, twice over.

## Passages

### What a person or an agent relies on

- A comment on some words stays on those words, wherever a widget draws them, and says so
  when they are gone. Every page, every session.
- What a comment quotes is what the page shows: none of Leaf's own words, no word a
  decision took away, a space where the page shows one.
- A quote never runs from the author's prose into words a widget draws and may redraw.
- A comment on a line of data is found in that line's words, and one on prose is found in
  the prose, even where data repeats it.
- Search finds the words the page shows or can open, in reading order.
- The page names a place by the heading over it (On Me, previews, `m`).
- An option, a tab or a heading is named by the author's words, code and emphasis kept.
- Coming back, the user is where they were reading.
- A widget that redraws, or a decision, moves nothing else.
- A page a user types on, or whose counter ticks, doesn't slow as it grows.

Not tied to something a person or agent does:

- **Data is walked apart from prose, and only when asked.** It dates from readings kept
  piece by piece, which are gone. On `docs/internals.html`, the largest page anyone reads,
  data is 15% of the words, and reading the whole page takes 22 ms.
- **What stood over every element is recorded as the page is read.** It is asked of a few
  elements at a time.
- **A module's bare text in a shadow root stops the page.** No page in the tree does it.

### Now

- The page is read as a _frame_ with a mark where each datum (_part_) stands, and each part
  by a walk of its own. Runs, search, a selection's words and the outline are each put back
  together from the two.
- The outline keeps, for each element, a linked record of the containers and headings over
  it, rewritten as each heading arrives, and joined where a part's walk meets the frame's.
- The words that name something are read by two walkers with two sets of rules: one over
  drawn elements, one over the `Source`, with its own block, chip, popover, chrome and
  spacing rules and a second pass that settles where spaces go.
- A batch of changes is climbed three ways to find the outermost nodes that came or went,
  once for ids and once for data, with where each came from.

### Written today

- **One walk of the page, kept until its words change.** Each run of words carries the
  datum it stands in. Prose is the runs that stand in none; a datum's words, the page's
  blocks, a selection and a search are slices or filters of the same list.
- **The outline is a list of headings.** What stands over a node is found by climbing from
  it and asking each container for its last heading before the node.
- **One walker.** `Source` is built as inert elements and read as any drawn element is.
- **Each record is asked for the ids and data in what came or went.**

Gone: the frame, part marks, part-by-part search, run and selection splicing, the outline's
per-element records, its splice and its join, the Source walker and its edge pass, and the
shared climbs over a batch. Remaining: the walk and its context, the readings (`says`,
`wrote`, `named`), fences, the string with its way back to nodes, what a change tells
readers, and the search beside a change.

**The markers stay.** `.lf-ui`, `data-lf-said`, `data-lf-offer`, `data-lf-echo` and
`opaque` exist because a widget's words share the page's tree, and each answers a question
a person can tell apart: is this Leaf's, may I comment on it, does it print, may it be
redrawn. Only one step would remove several: drawing every widget's own words in a shadow
root. That would take them out of the reach of the page's CSS, so it is no simplification.

**What anyone would notice:** nothing in what a page says. The first reading after a change
now takes in data as well as prose. So a selection inside a datum, or a search's first
matches, costs one walk of the page where it cost one of the datum or the prose; a
selection made without a change between reads nothing again. Smaller differences:

- Words on both sides of an empty datum can be quoted together until it fills.
- An option's name reads the words on both sides of an `<hr>` run together, as the drawn
  option already did.
- A page whose widgets stage shadow trees is walked once as it starts, to refuse bare text.
- A widget that changes the `name` or `slot` of an element has the page read again.

## The floating panel's views

### What a person relies on

- One box shows the menu, On lists, Threads, a thread, Versions or Errors, each with a way
  back and Close.
- One field takes a page comment, a reply or a search, and its words and caret survive the
  switch.
- Every pointer action has a key, listed in `?`; a list opens on a useful row, and Back
  returns the user to where they stood.
- News moves no row being read, and a ready newer page is announced while someone types.
- Not tied to a task, or rarely: ←/→ to Versions' Compare column (`v` compares already);
  Back correcting its scroll for rows news moved; the Tab stop moving while focus stays,
  after a press on the notice; the icon's tooltip freezing its words while open.

### Now and written today

| Goes                                                                                                          | Lines | What answers instead                                                  |
| ------------------------------------------------------------------------------------------------------------- | ----- | --------------------------------------------------------------------- |
| `PanelWalk`, a roving Tab stop that queries the page and writes `tabindex` (779–880)                          | 85    | the view draws `tabindex` from the row its Model already holds        |
| the second thread head (428–444, 1040–1111, 1552–1566, 1997–2023)                                             | 155   | `ThreadCardView`'s own head, with Back, Expand and Show on page added |
| seven landing commands and `shownAnew`, which compares two readings (1381–1599, 1719–1898)                    | 130   | one `Land` command taking ordered targets and a cause                 |
| the search match's own check on its query, and most of the Mount that writes ARIA (253–259, 394–420, 899–951) | 55    | the match in the panel's state, cleared with the query                |

The shell, the views, the key scopes, the forwarding of messages to Commands and both
places of the ready line remain: most of the module is markup and keys the panel needs.
The Leaf icon and page search (180 lines) would sit in modules of their own, which saves
nothing. A person would notice almost nothing; one shared thread head could shift a
control's place and needs pictures.

**Apart from the Effect plan:** the plan marks the panel done, so the drawn Tab stop, the
search's state and the landings stand apart from it and stay inside `panel/`. The shared
thread head waits for the plan's 3d, which rebuilds the margin's card.

## The margin

### What a person relies on

- A press on a marker opens its thread beside the passage, and a second closes it; `m` or
  Tab to a commented target opens it, and going elsewhere closes it.
- A card holding a reply being written closes only on a press away, Escape or Close.
- Resolve moves on to the next thread there; a revision that moves the passage keeps card
  and focus; where no card can stand, the thread opens elsewhere.
- Escape closes one level and lands somewhere sensible; options past the row open behind
  More.
- Rarely: "3 of 7, 40 percent down" said of a focused marker; Escape stopping first at a
  cluster the user unfolded; a card's thread taking the last option's place in its row.

### Now and written today

The module places nothing. `margin-layout.ts`, `pin-seating.ts` and `comment-placement.ts`
hold the geometry, so grid, anchor positioning or a popover would take almost nothing from
this file. It decides what is open, where focus goes and what is traced, and answers one
question, which control the card hangs from, five times (402, 624, 929–951, 1109,
1871–1958).

- **Goes:** four of the five answers; unfolding as an act (`disclosed`,
  `retirePreviewDisclosure`, `unfoldOpenThreadOwner`, `currentLocationUnfolded`), which the
  card's thread standing behind More already says; `forced`, which is true wherever a card
  opens; `awaitingRow`; the trace called by hand from several places; and `cardInventory`,
  `lastOpener` and `syncOpener`, once the opening decides when a card advances or closes.
- **Remains:** the row readings, landings, presses, Resolve's advance, Escape, a press
  away and the hold for print.
- **A person would notice** nothing intended; focus order is the risk.

**Apart from the Effect plan:** 3d owns this file and already names `followCard`'s choice,
`syncOpener` and `refreshHighlight`. Deleting `forced` stands apart and is small. The rest
is best as 3d's own steps, the one answer to "which control" first.

## Guarantees that keep a lot of code

None is dropped here; each is the maintainer's to weigh.

| Guarantee                                                                                                                                               | Lines     | If relaxed                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Only the comments a change can have moved are looked for again (`regionsOf` to `landingsOf`, and `quote-search.ts`, `movedAt` on)                       | about 200 | each change to the page's words looks for every comment again, which grows with the page                                                  |
| A key, a wheel step or a let-go doesn't measure every block to find the one being read (`reading-place.ts`, `ReadingGeometry`, `layOut` to `readInner`) | about 270 | each such reading measures every block: 1.5 ms for their boxes and 3.2 ms for their words on `docs/internals.html`, growing with the page |
| Bare text a module puts straight in a shadow root stops the page from presenting                                                                        | about 45  | the words read as the host's own, and nothing refuses                                                                                     |
| A preview reads only as much of a place as it shows (`textNodesUnder`, `upTo`)                                                                          | about 25  | a preview of a very long document takes as long as reading it                                                                             |
| `Copy` and a preview keep the page's own line breaks (`lines`)                                                                                          | about 50  | a block's copied words run on as prose                                                                                                    |
| A card opens as the keyboard arrives at a commented target                                                                                              | about 60  | a second key opens it                                                                                                                     |
| A marker says where it stands down the page                                                                                                             | 38        | a screen reader hears "3 of 7" alone                                                                                                      |
| ←/→ reach Versions' Compare column                                                                                                                      | 50        | `v` still compares                                                                                                                        |
