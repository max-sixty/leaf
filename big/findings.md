# Where Leaf's widgets stop being usable as the work in them grows

Measured in December 2026 on a 4-core Linux cloud machine, against `main` at `239320d2`.

## Sizes

Each widget has a page at the largest size an ordinary piece of work reaches (L) and one
at a tenth of it (S). Every row, line and patch on them is real: this repository's files,
history and patches, and the histories of django and uv.

Files changed in one first-parent commit of a public repository:

| Repository            | Commits read | Median | 90th | 99th | Commits of 100 files or more |
| --------------------- | ------------ | ------ | ---- | ---- | ---------------------------- |
| max-sixty/leaf        | 1,998        | 5      | 28   | 142  | 34                           |
| astral-sh/uv          | 2,992        | 2      | 13   | 155  | 81                           |
| django/django         | 3,000        | 2      | 6    | 42   | 14                           |
| kubernetes/kubernetes | 60,227       | 2      | 15   | 133  | 846                          |

| Widget                                  | Largest (L)                         | A tenth (S) | Where the size comes from                                                     |
| --------------------------------------- | ----------------------------------- | ----------- | ----------------------------------------------------------------------------- |
| lf-diff                                 | 236 files, 5,379 changed lines      | 24 files    | commits `6891ac16` and `ab3a5e69` of this repository, drawn open; table above |
| lf-diff `collapsed`                     | the same 236 files                  | 24 files    | as above                                                                      |
| lf-diff `view="file"` with lf-file-tree | the same 236 files                  | 24 files    | as above                                                                      |
| lf-file-tree                            | 3,863 files                         | 387         | every file this repository tracks                                             |
| lf-worktree-diffs, lf-worktree          | 30 worktrees of 3 to 25 files       | 3           | one worktree a pull request, from this repository's history                   |
| lf-call-diff                            | 300 calls                           | 30          | names from the 236-file patch                                                 |
| lf-prose-diff                           | 923 lines                           | 92          | `browser/browser-support.md`, the longest Markdown reference here             |
| lf-table                                | 300 rows                            | 30          | django commits to sort for a backport                                         |
| lf-filter                               | 5,000 rows                          | 500         | commits of leaf, django and uv; the brief's own size                          |
| lf-tabs `list="side"`, lf-tab, lf-tally | 150 items, a question each          | 15          | the brief's triage of 150 alerts                                              |
| lf-group, lf-options down a page        | 150 questions                       | 15          | as above                                                                      |
| lf-deck                                 | 100 cards                           | 10          | a week of this repository's commits is over 100                               |
| lf-board, lf-column, lf-card            | 200 cards in 5 columns              | 20          | a release board                                                               |
| lf-options `multiple`                   | 60 options                          | 6           | a release's candidate fixes                                                   |
| lf-text-document, a source              | 5,400 lines                         | 540         | `effect-widget.test.mjs`; 256 KiB is the most a page binds                    |
| lf-text-document, Markdown              | 923 lines                           | 92          | `browser-support.md`                                                          |
| lf-draft                                | 923 lines                           | 92          | `browser-support.md`                                                          |
| lf-file-editor                          | 40 files, up to 5,496 lines         | 4           | files of this repository                                                      |
| lf-code, lf-note                        | 1,000 lines, 40 notes               | 100, 4      | 90% of this repository's sources are under 1,044 lines                        |
| lf-toc                                  | 118 headings                        | 11          | three of this repository's references on one page                             |
| lf-dial                                 | the same page                       | 11 headings | as above                                                                      |
| lf-timeline, lf-lane, lf-event          | 200 events in 12 lanes              | 20 in 3     | an incident across a dozen services                                           |
| lf-chart                                | 5,000 points                        | 500         | a point a commit                                                              |
| lf-diagram                              | 60 boxes                            | 6           | a module map                                                                  |
| lf-metric                               | 100 readings, each with a sparkline | 10          | a dashboard                                                                   |
| lf-shot                                 | 30 pairs of 1440 x 900 captures     | 3           | a UI review                                                                   |
| lf-trace, lf-trace-bookmark             | 500 actions, 20 bookmarks           | 50, 2       | a recorded triage session                                                     |
| lf-trace-compare                        | two of the 500-action recordings    | two of 50   | as above                                                                      |
| lf-activity                             | 500 comments                        | 50          | a page used for a month                                                       |
| lf-my-work, lf-agent-work, lf-work-plan | 150 questions                       | 15          | the triage page                                                               |
| lf-gloss                                | 120 terms                           | 12          | a glossary                                                                    |
| lf-sample                               | 30 samples                          | 3           | a component gallery                                                           |
| lf-pane                                 | 300 rows                            | 30          | a list beside a detail                                                        |
| lf-inbox                                | 150 questions on 15 pages           | 15 on 3     | 15 reviews open at once                                                       |
| lf-motion                               | not scaled                          |             | its work is one clock and a slider, whatever the study's length               |

## How the numbers were taken

Each page was served by `leaf server run --lifetime temporary` with every bundled
package, and driven by Playwright with real presses, keys and wheel turns, in Chromium
and Firefox at 1440 x 900 and in a 390 x 844 window with touch. All times are in
milliseconds, from one run each.

- **Opens** runs from the navigation until Leaf says the page is ready.
- **A press** runs from the browser's own time for the input to the end of the first
  frame after it.
- **New version shown** runs from the write of `index.html` to the page showing it.

In the three tables at the end, two or three pages were driven at once on four cores,
sometimes beside a test run. So a difference under about 150 is noise, and a page opens
a second or more sooner with the machine to itself. A blank is a step that didn't run or
whose time the driver misread. The figures under "Mended" were taken with
the machine quiet, the old and new code in the same way; some under "Left" were not.

What this can't show: a finger selecting words, a phone's own keyboard and bars, and
Safari. In the touch window a scripted selection doesn't open Leaf's comment box, so
commenting on a passage was tried on the desktop alone.

## Mended

| Fault                                                      | Before                            | After                    |
| ---------------------------------------------------------- | --------------------------------- | ------------------------ |
| A 236-file patch opens                                     | 27.6 s, its first lines at 13.5 s | 4.6 s, its lines with it |
| A letter typed in a comment on it                          | 497                               | 28                       |
| The comment sent                                           | 1,687                             | 200                      |
| The next hunk, by `]`                                      | 792                               | 108                      |
| Collapse all, then expand all                              | 1,029, 2,967                      | 323, 920                 |
| The filter cleared                                         | 2,734                             | 368                      |
| Longest frame while scrolling it                           | 707                               | 58                       |
| Printing it, 261 pages                                     | 17.9 s                            | 9.8 s                    |
| Thirty worktrees open                                      | 21 s                              | 7.3 s                    |
| A 500-action recording plays                               | 9 frames a second, 4 in Firefox   | 33, 21 in Firefox        |
| A card dragged on a board of 200, the slowest frame in ten | 145, 85 in Firefox                | 23, 22 in Firefox        |
| A board of five columns, printed                           | the last column cut off           | every column whole       |
| A file in the editor, printed                              | about 36 lines                    | all of it                |

The two printing faults don't depend on the size of the work: the small pages had
them too.

## Left

Worst first. The line named in each was found by a profile, except where it says so.

1. **Searching a page that holds closed worktrees takes 9 to 11 seconds.** With 30
   worktrees, press `/` and type `pro`: the count comes 11 s later (9 s on `main`). The
   same search over the open 236-file patch takes 0.25 s. `searchableWords` in
   `browser/runtime/readings/passage-search.ts` reads the computed style of each match's
   own element, and inside a closed disclosure Chromium styles what the disclosure holds
   to answer. The smallest change: where a word stands in a closed disclosure, ask the
   disclosure, as the function already does for an off-screen `auto` box. Its comment
   records that this added 56 matches on the corpus, so it needs a decision.
2. **Filtering a table of 5,000 rows takes about a second for a first letter, and 1.5 to
   2.3 s to tick a value.** 500 rows take a tenth of that, so the cost follows the rows
   that change. Hiding 4,750 rows costs Chromium 1.6 s: 0.3 s marking
   them, because rules with `:has()` make each `hidden` visit the row's siblings, and the
   rest styling and laying out every cell, since `visibility: collapse` inherits. The
   filter's own code is about 0.1 s of each letter; reading each row's words once took a
   third off that, which nobody would notice, so it isn't in. `display: none` hides the
   rows in 0.08 s, but then neither find in page nor a link can reach them. No small mend
   was found.
3. **The first comment on the 236-file patch takes 1.2 s to offer its box.** Selecting
   words makes `documentOutline` (`browser/runtime/readings/passages.ts`) walk every
   line of the page. It is kept after that until the page changes. A mend would let the
   comment box find its heading by climbing from the selection.
4. **Collapse all and expand all on that patch take 2.5 to 3 s in Firefox**, as on
   `main`. In Chromium, expanding a patch written `collapsed` for the first time takes
   3.7 s. Neither was profiled.
5. **A file tree prints only the rows on screen**: 26 of 3,863 files. Pierre Trees draws
   only those rows, so Leaf's search and the browser's find miss the rest too. The tree's
   own search finds them all. Drawing every row is a change to the dependency's use.
6. **A patch written `collapsed` prints its file names and no lines**, and neither
   search reaches the lines of a file never opened, since a closed file isn't drawn until
   it opens. Files can now be drawn cheaply, so drawing the closed ones too is worth
   weighing. It would add their parsing to the page's opening.
7. **A diagram of 60 boxes opens at its left edge**, with its first box off to the right,
   and prints whole but too small to read. The `lf-diagram` instructions describe the
   sideways scroll.
8. **A deck of 100 cards on a phone shows no marks for its cards.** Back, Next and
   Summary still reach every card.

Playing a recording showed one more thing worth knowing: adding or removing `aria-busy`
on a widget's element costs Chromium 60 ms on a page of 5,000 elements. The recording no
longer does so while it plays. Any other widget that draws a `Busy` for each small step
would pay the same.

In the touch window a new version took about 2 s to show on every page, large or small,
against 0.2 to 0.6 s on the desktop. The wait doesn't grow with the page, so it wasn't
followed up.

`searchableWords` also says in a comment that Leaf's only `content-visibility: auto`
boxes are a text document's runs. A patch's files are now such boxes too. The comment is
in `browser/runtime/`, so it is left for that session.

## Chromium, 1440 x 900

After the mends.

| Page            | Opens | Slowest press of its own            | A letter typed | Comment sent | Longest frame while searching | New version shown |
| --------------- | ----- | ----------------------------------- | -------------- | ------------ | ----------------------------- | ----------------- |
| diff-S          | 2957  | 757 (open/close all)                | 32             | 172          | 27                            | 303               |
| diff-L          | 4562  | 920 (open/close all)                | 28             | 200          | 51                            | 635               |
| diffcollapsed-L | 1634  | 3678 (close/open all)               | 41             | 277          | 158                           | 466               |
| treediff-L      | 2884  | 254 (pick a file)                   | 21             | 154          | 84                            | 194               |
| tree-S          | 2921  | 87 (pick)                           | 48             | 235          | 21                            | 187               |
| tree-L          | 2347  | 82 (pick)                           | 42             | 210          | 24                            | 265               |
| worktrees-S     | 2632  | 326 (open another)                  | 26             | 190          | 53                            | 272               |
| worktrees-L     | 7266  | 463 (open another)                  | 33             | 257          | 525                           | 1132              |
| calldiff-S      | 4256  | 112 (follow to patch)               | 46             | 199          | 24                            | 213               |
| calldiff-L      | 3552  | 152 (fold a branch)                 | 88             | 315          | 44                            | 465               |
| prosediff-S     | 1161  | 51 (open a fold)                    | 47             | 195          | 23                            | 160               |
| prosediff-L     | 1636  | 186 (open a fold)                   | 76             | 215          | 25                            | 171               |
| table-S         | 1457  | 101 (press an answer)               | 42             | 254          | 21                            | 201               |
| table-L         | 3697  | 345 (press an answer)               | 75             | 249          | 41                            | 505               |
| filter-S        | 2521  | 173 (untick)                        | 47             |              | 68                            | 725               |
| filter-L        | 8495  | 2268 (tick a value)                 | 61             | 581          | 90                            | 3450              |
| tabs-S          | 2387  | 133 (open a later item)             | 40             | 237          | 28                            | 288               |
| tabs-L          | 6117  | 241 (answer)                        | 59             |              | 55                            | 529               |
| groups-S        | 2012  | 117 (answer)                        | 40             |              | 25                            | 242               |
| groups-L        | 6586  | 306 (answer)                        | 88             | 355          | 35                            | 588               |
| deck-S          | 4488  | 329 (answer)                        | 82             | 294          | 26                            | 427               |
| deck-L          | 7110  | 672 (answer)                        | 55             |              | 46                            | 524               |
| board-S         | 2892  | 33 (press a card)                   | 88             | 254          | 36                            | 312               |
| board-L         | 7171  | 186 (undo)                          | 76             | 288          | 39                            | 761               |
| options-S       | 2316  | 101 (pick)                          | 91             | 251          | 27                            | 247               |
| options-L       | 1872  | 109 (pick)                          | 54             | 247          | 23                            | 301               |
| textdoc-S       | 1890  | 132 (show whole)                    | 81             | 284          | 32                            | 298               |
| textdoc-L       | 2197  | 427 (show whole)                    | 157            | 427          | 40                            | 357               |
| mddoc-S         | 1938  | 130 (Source tab)                    | 59             | 282          | 27                            | 247               |
| mddoc-L         | 1796  | 138 (Source tab)                    | 65             | 318          | 31                            | 238               |
| draft-S         | 1403  | 153 (Edit)                          | 42             | 269          | 21                            | 214               |
| draft-L         | 2442  | 328 (Edit)                          | 40             | 216          | 35                            | 321               |
| editor-S        | 1483  | 104 (open another file)             | 33             | 201          | 18                            | 174               |
| editor-L        | 1663  | 93 (open another file)              | 34             | 195          | 54                            | 204               |
| code-S          | 2760  |                                     | 66             | 235          | 26                            | 214               |
| code-L          | 3740  |                                     | 86             | 371          | 178                           | 749               |
| toc-S           | 1639  | 89 (follow a heading)               | 49             | 193          | 39                            | 218               |
| toc-L           | 4567  | 269 (follow a heading)              | 60             | 238          | 66                            | 592               |
| dial-S          | 2413  | 76 (Skim)                           | 161            | 523          | 31                            | 519               |
| dial-L          | 3106  | 115 (Skim)                          | 53             | 269          | 60                            | 466               |
| timeline-S      | 1452  | 69 (Next)                           | 42             | 210          | 22                            | 209               |
| timeline-L      | 2070  | 209 (Next)                          | 77             | 276          | 34                            | 363               |
| chart-S         | 1854  | 59 (press a point)                  | 50             | 199          | 19                            | 167               |
| chart-L         | 2260  | 111 (press a point)                 | 48             | 197          | 21                            | 284               |
| diagram-S       | 1329  | 25 (press a box)                    | 56             | 209          | 18                            | 169               |
| diagram-L       | 1681  | 71 (press a box)                    | 54             | 200          | 22                            | 224               |
| metric-S        | 1989  |                                     | 78             | 261          | 26                            | 213               |
| metric-L        | 2821  |                                     | 69             | 276          | 21                            | 283               |
| shot-S          | 1860  | 152 (switch again)                  | 87             | 347          | 26                            | 357               |
| shot-L          | 2593  | 90 (switch again)                   | 81             | 227          | 41                            | 349               |
| trace-S         | 3397  | 166 (open a bookmark)               | 65             | 341          | 30                            | 345               |
| trace-L         | 3922  | 357 (arrow)                         | 70             | 294          | 28                            | 685               |
| compare-S       | 1976  | 88 (play)                           | 108            | 333          | 24                            | 260               |
| compare-L       | 5445  | 164 (play)                          |                |              |                               |                   |
| activity-S      | 1562  |                                     | 67             | 264          | 26                            | 209               |
| activity-L      | 1722  |                                     | 54             | 302          | 22                            | 297               |
| mywork-S        | 2276  | 165 (answer)                        | 70             | 269          | 21                            | 230               |
| mywork-L        | 6702  | 382 (open a question from the list) | 53             | 395          | 37                            | 486               |
| gloss-S         | 1802  | 35 (open a gloss)                   | 55             | 206          | 21                            | 183               |
| gloss-L         | 2384  | 45 (open a gloss)                   | 63             | 235          | 36                            | 275               |
| sample-S        | 1646  |                                     | 42             | 195          | 23                            | 181               |
| sample-L        | 2347  |                                     | 50             | 267          | 27                            | 264               |
| pane-S          | 1347  |                                     | 50             |              | 24                            | 179               |
| pane-L          | 1421  |                                     | 40             | 236          | 36                            | 281               |

## Firefox, 1440 x 900, largest size

| Page        | Opens | Slowest press of its own | A letter typed | Comment sent | Longest frame while searching | New version shown |
| ----------- | ----- | ------------------------ | -------------- | ------------ | ----------------------------- | ----------------- |
| diff-L      | 13784 | 3968 (open/close all)    | 36             | 261          | 198                           | 1683              |
| treediff-L  | 4753  | 629 (pick a file)        | 32             | 217          | 112                           | 289               |
| tree-L      | 2333  | 77 (End)                 | 45             | 226          | 26                            | 381               |
| calldiff-L  | 3186  | 113 (fold a branch)      | 51             | 339          | 46                            | 281               |
| prosediff-L | 1985  | 134 (open a fold)        | 74             |              | 52                            | 195               |
| table-L     | 3293  | 232 (press an answer)    | 37             | 260          | 49                            | 463               |
| filter-L    | 5803  | 1698 (clear it)          | 45             | 652          | 167                           | 2724              |
| tabs-L      | 7435  | 300 (answer)             | 76             |              | 125                           | 588               |
| groups-L    | 6682  | 133 (next question q)    | 57             | 347          | 41                            | 616               |
| deck-L      | 6130  | 465 (answer)             | 66             | 382          | 69                            | 570               |
| board-L     | 4972  | 15 (press a card)        | 45             |              | 37                            | 656               |
| options-L   | 2659  | 131 (pick another)       | 35             | 223          | 25                            | 256               |
| textdoc-L   | 4080  | 670 (show whole)         | 100            | 498          | 132                           | 706               |
| mddoc-L     | 2605  | 256 (Source tab)         | 141            | 468          | 45                            | 300               |
| draft-L     | 2354  | 295 (Save)               | 69             | 229          | 30                            | 429               |
| editor-L    | 3088  | 114 (undo)               | 67             | 249          | 22                            | 271               |
| code-L      | 3811  |                          | 48             | 286          | 47                            | 317               |
| toc-L       | 3217  | 143 (follow a heading)   | 39             | 180          | 82                            | 390               |
| dial-L      | 2034  | 125 (Skim)               | 57             |              | 79                            | 366               |
| timeline-L  | 2325  | 210 (Next)               | 51             | 295          | 173                           | 389               |
| chart-L     | 3602  | 106 (press a point)      | 82             | 265          | 21                            | 467               |
| diagram-L   | 2243  | 95 (press a box)         | 69             | 203          | 26                            | 216               |
| metric-L    | 4245  |                          | 40             | 288          | 28                            | 384               |
| activity-L  | 2192  |                          | 135            |              | 23                            | 531               |
| mywork-L    | 9261  | 414 (answer)             | 56             | 508          | 65                            | 698               |

## Chromium, 390 x 844 with touch, largest size

| Page        | Opens | Slowest press of its own            | New version shown |
| ----------- | ----- | ----------------------------------- | ----------------- |
| diff-L      | 6477  | 784 (open/close all)                | 2113              |
| treediff-L  | 2215  | 91 (arrow down)                     | 2108              |
| tree-L      | 1414  | 59 (pick)                           | 2012              |
| calldiff-L  | 2267  | 120 (fold a branch)                 | 1952              |
| prosediff-L | 2123  | 143 (open a fold)                   | 1935              |
| table-L     | 2526  | 250 (press an answer)               | 2126              |
| filter-L    | 8431  | 1636 (clear it)                     | 3902              |
| tabs-L      | 5408  | 223 (open the list)                 | 2183              |
| deck-L      | 4818  | 362 (answer)                        | 2087              |
| board-L     | 4094  | 283 (undo)                          | 1972              |
| options-L   | 2061  | 177 (pick)                          | 2042              |
| textdoc-L   | 2421  | 400 (show whole)                    | 2118              |
| mddoc-L     | 1659  | 160 (Source tab)                    | 2031              |
| draft-L     | 1788  | 340 (Edit)                          | 2026              |
| editor-L    | 1746  | 86 (undo)                           | 2063              |
| code-L      | 2364  |                                     | 2021              |
| toc-L       | 1772  | 84 (follow a heading)               | 2038              |
| dial-L      | 1471  | 103 (Skim)                          | 2043              |
| timeline-L  | 1742  | 204 (Next)                          | 1947              |
| chart-L     | 3387  | 48 (press a point)                  | 1934              |
| diagram-L   | 2743  | 59 (press a box)                    | 1932              |
| metric-L    | 2894  |                                     | 2063              |
| shot-L      | 3318  | 113 (switch a view)                 | 1986              |
| trace-L     | 2586  | 369 (pause)                         | 2030              |
| activity-L  | 1540  |                                     | 2002              |
| mywork-L    | 5394  | 353 (open a question from the list) | 2126              |
| gloss-L     | 2054  | 50 (open a gloss)                   | 1976              |
| sample-L    | 2303  |                                     | 1932              |
