# Leaf pages in a right-to-left language

Every bundled widget outside Fleet and the playground, on a page in Arabic
(`<html lang="ar" dir="rtl">`) and on an English page holding Hebrew or Arabic with a
number, a path or a bracket in it. Each was looked at in Chromium and Firefox at 1440 and
390 px, then used by keyboard, pointer and, for the deck, touch. The before-and-after
pictures are on the branch `claude/right-to-left-pictures`, by the names below.

Two decisions already on `main` set what counts as a fault. Code, charts, players and
drawings run left to right on every page (#10896, #11689, #10872). Each line Leaf draws
starts from the side its own first letter calls for, so an English line on an Arabic page
starts at the left (#11364).

## Mended, worst first

| What a person saw                                                                                                                                                                            | Who meets it, how often                                                   | Picture                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------- |
| A search's prompt was missing in Firefox and read "…Find" in Chromium: the filter and the inbox                                                                                              | Everyone on a right-to-left page with a search, each time they look at it | `search-prompt-firefox`, `search-prompt-chromium` |
| The contents list stood at the left edge with its levels flush, and its markers alone at the right (Chromium)                                                                                | Every right-to-left page with `lf-toc`, on a phone or in a narrow window  | `contents-list-phone`                             |
| In a Markdown preview or a prose diff on an **English** page, a bold, linked or changed phrase inside Hebrew words traded places with its neighbour, so the sentence read in the wrong order | Anyone reading a file or a diff that mixes the two                        | `markdown-phrase-english-page`                    |
| In the file editor on an Arabic page, `run(1);` read `;run(1)` and line numbers stood at the right; on an English page a Hebrew line's full stop stood at its start                          | Anyone editing a file on such a page, on every line of code               | `file-editor-phone`                               |
| A waiting card in a deck was held back when swiped toward Next's side of the page, and flew back across the screen when swiped the other way                                                 | Every swipe on a right-to-left phone                                      | `deck-swipe-phone`                                |
| A fold's words stood at one edge and its arrow at the other: the contents list, the work widgets' folds, a prose diff's unchanged sections, a worktree with a Hebrew name on an English page | Every such fold                                                           | `work-phone`, `worktree-title-english-page`       |
| A file tree's counts read "2− 2+" and "1+ new", and Right, which opens a folder, pointed away from its names                                                                                 | Every right-to-left page with a file tree                                 | `file-tree-phone`                                 |
| A board card's grip stood at the start of its title and pushed the title in from the words below it                                                                                          | Every card on a right-to-left board                                       | `board-card-phone`                                |
| "Me · Waiting on Claude" was torn to opposite edges on a phone, and a task's arrow pointed away from where it stood                                                                          | Every row of the work plan and the task list on a right-to-left page      | `work-phone`                                      |
| A gloss's explanation was ragged at the side its lines start from                                                                                                                            | Every explanation of two lines or more on a right-to-left page            | `gloss-phone`                                     |
| A timeline's step times read "s 4.5" (Firefox)                                                                                                                                               | Every right-to-left page with a timeline, in Firefox                      | `timeline-times-firefox`                          |
| A metric with an Arabic or Hebrew unit showed the unit before the number                                                                                                                     | Every such metric, on a page in either direction                          | `metric`                                          |
| A file conflict's menu hung out past the editor's edge                                                                                                                                       | A conflict on a right-to-left page: rare                                  | none                                              |

The commits on this branch give each one's cause.

## Found and not mended

### The margin's buttons stand on the contents map

On an Arabic page with `lf-toc` and a comment, in a window 1100 to 1200 px wide, the
comment's button and the question's cover the contents map and its words. The map stands
in the start gutter, the right one there. `main` keeps its wide gutter at the end, the
left one, for the buttons, and the buttons go to the right all the same. At 1440 px they
miss the map, but the thread's card opens in the left gutter, on the far side of the page
from the button it belongs to. Everyone who comments on a right-to-left page with a
contents map in that range of widths meets it. Picture:
`not-mended-margin-buttons-over-contents-map`.

| Window | Comment's button (x) | Contents map (x) |
| ------ | -------------------- | ---------------- |
| 1440   | 1246–1283            | 1368–1408        |
| 1280   | 1166–1203            | 1208–1248        |
| 1200   | 1126–1163            | 1128–1168        |
| 1100   | 1042–1073            | 1028–1068        |

This is `browser/runtime/`, so it stops here. `margin-layout.ts` takes the rail's edge
from `proseRect(marginColumn()).right` (`railEdge`), places it at
`columnRect.right + hang` (`railInner`) and measures its room to `shellRight()`, as
`content-layout.ts` and `margin-placement.ts` do. The smallest change is for those to ask
for the column's end edge and the window's end edge, by the column's direction. The
module's header calls it the "right rail", so say with it that the rail stands at the
end.

### Small ones, left as they cost more than they give

- **`lf-table`'s "proposed" key** loses the 3 px between its ring and its word on a
  right-to-left page: the margin follows the page and the word reads left to right.
- **`lf-table` on a phone, English page, Hebrew answer**: "proposed" stands between the
  ring and the answer, since the line turns with the answer's first letter. Each part is
  readable.
- **`lf-trace`'s "after Click" badge** stands at the left of the picture on a right-to-left
  phone and covers the start of the recorded page's title, where at the right it covers
  nothing. It follows the page, and the recording could be of either kind of page.
- **`lf-inbox`'s "← Queue"** is text, so its arrow points left on a right-to-left page.
  The inbox is Leaf's own page and in English.
- **Leaf's English lines start at the left on an Arabic page** ("No questions",
  "Something else…", a file's name in the editor's header on a wide window). #11364
  chose this.

## Looked at and not faults

- An author's Hebrew sentence with a bracket or a full stop at its end, in an option, a
  card, a note or a heading on an English page, lays out as it does on a plain page. An
  author who wants it otherwise writes `dir="auto"` or `<bdi>`.
- "16 min" in an author's table cell reads "min 16" on an Arabic page, as on a plain one.
- Before stands at the right and After at the left in `lf-shot` on a right-to-left page,
  and its slider's handle goes the way the arrow points.

## What stays left to right

Code, patches, call trees, charts, the filter's bars, timelines, recordings
and motion studies already did. The file editor's code, the file tree's counts, and in
Firefox the timeline's list of times did not, and now do.

## Keys, by what each does on a right-to-left page

| Widget                                                 | Left                      | Right                      |
| ------------------------------------------------------ | ------------------------- | -------------------------- |
| Tabs, either list; the dial; `lf-shot`'s views         | the one drawn at the left | the one drawn at the right |
| Deck                                                   | next card                 | previous card              |
| Board, a card held                                     | the column at the left    | the column at the right    |
| Chart, timeline, motion, recording, `lf-shot`'s slider | moves left                | moves right                |
| File tree                                              | folds                     | opens, as it is now drawn  |
| `lf-table`, `lf-filter`, `lf-toc`                      | no sideways keys          | no sideways keys           |

Dragging a board card and a range across the filter's bars, commenting on words that cross
the two directions, the mark left on them, the thread's card and the panel, and a pointer
selection across the two directions all did what an English page does. No widget here has
a column a person can make wider.
