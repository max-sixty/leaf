# Jobs widgets share

What the widgets people answer in and read from do besides their own subject, and where,
as of 28 December 2026. It covers `packages/default` (all but `lf-draft`, `lf-code`,
`lf-sample`, `lf-gloss`, `lf-group` and `lf-tally`), `deck`, `detail`, `timeline`,
`inbox`, `motion`, `monitoring`, `table` and `work`. A change that finds a widget doing
one of these jobs for itself can look here for another that does the same.

Each cell says who does the job, then the line as of commit `33c5ec8b5f`. **R** is the runtime or its library,
**B** the browser, **K** Effect UI or its kit, and "own" the widget. An empty cell means
that the widget has no such job.

## Widgets people answer in

Files: `lf-options.ts` and `option-face.ts` ("face"), `lf-tabs.ts`, `lf-board.ts` and
`lf-card.ts` ("card"), `lf-filter.ts` and `filter-numbers.ts` ("numbers"),
`lf-table.ts`, `lf-inbox.ts` with `inbox-model.ts` ("model") and `inbox-stage.ts`
("stage"), `lf-deck.ts`, and the three widgets of `packages/work`.

| Job                                              | options                                     | tabs                   | board, card               | filter                              | table                             | inbox                       | deck                                  | work                                                   |
| ------------------------------------------------ | ------------------------------------------- | ---------------------- | ------------------------- | ----------------------------------- | --------------------------------- | --------------------------- | ------------------------------------- | ------------------------------------------------------ |
| Keep a choice for the tab                        | R `Kept` 802, 811                           | R views 275            |                           | R `Kept` 371                        |                                   | R `Kept` 119                | R views 349                           | R `data-lf-open-key`, my-work 143, 169, agent-work 155 |
| Keep the reader's place                          | R `scrollIntoView` 470                      | R 255, 304             | R region 783              |                                     | R `scrollIntoView` 172            |                             | own floor 331, R `scrollIntoView` 763 |                                                        |
| Follow a size                                    |                                             | R `sizeObserver` 357   |                           |                                     | R each row 225                    |                             | R 473                                 |                                                        |
| Step through a list                              | R `rowWalk` face 64, own key rows, face 113 | K `ListNavigation` 381 | K card 131, own slots 659 |                                     | R `rowWalk` 175, own key rows 274 | own `Step` 253              | K 868                                 |                                                        |
| Open and close                                   | own row, settled 37                         | B popover 527          |                           | B popover 311                       |                                   | own button 556              |                                       | B `details` my-work 140                                |
| Show busy or failed                              |                                             |                        |                           | R `reportFailure` 135               | R `reportFailure` 232             | own words 520               |                                       | own words, three rules                                 |
| Write a number                                   |                                             | R `counted` 213        |                           | B, numbers 49, 132                  | own tally 134                     | plain                       | R `counted` 1041                      | own `2 of 5 done`                                      |
| Write a time                                     |                                             |                        |                           |                                     |                                   |                             |                                       | R `lf-age` agent-work 125                              |
| Read a name                                      | R `named` 160, `nameOf` 252                 | R 180                  | own, from `label` 224     | own, a cell's words 151             | own, a cell's words 82            | served                      | R 177                                 | R `nameOf`                                             |
| Escape an address                                | B `CSS.escape` 527                          |                        | B 855                     |                                     |                                   |                             |                                       |                                                        |
| Wait                                             |                                             |                        | R `nextFrame` 864         |                                     | R `nextRender` 225                |                             | K `Effect.sleep` 768                  |                                                        |
| Measure                                          |                                             |                        | own, a token 136          | own, a pointer's share, numbers 209 |                                   |                             | own 447, 483                          |                                                        |
| Move focus                                       | R 469, 481, 529                             | R 293, 319             | R 860, K card 145         |                                     | R 171                             | R 139, stage 35             | R 364, K 1012                         |                                                        |
| Hold off a revision during a drag                |                                             |                        | R `hold` 185              | R `hold` numbers 222                |                                   |                             | R `hold` 620                          |                                                        |
| Search words                                     |                                             | own `searchCounts` 225 |                           | own `searchable` 164, R field 659   |                                   | own, model 107, R field 501 |                                       |                                                        |
| Open a fold on the browser's find                | B `beforematch` 1065                        |                        |                           | B 137                               |                                   |                             |                                       |                                                        |
| Pass messages between a parent and what it holds |                                             |                        | K scope 390               | K scope 68                          |                                   |                             |                                       |                                                        |

## Widgets people read from

Files: `lf-chart.ts` with `chart-points.ts` ("points") and `chart-drawing.ts`
("drawing"), `lf-activity.ts`, `shot-component.ts`, `lf-toc.ts`,
`lf-text-document.ts`, `dial.ts`, `lf-timeline.ts`, `lf-motion.ts` and `lf-metric.ts`.

| Job                                              | chart                                  | activity                        | shot                                 | contents                                | text document                          | dial                 | timeline                          | motion                                   | metric           |
| ------------------------------------------------ | -------------------------------------- | ------------------------------- | ------------------------------------ | --------------------------------------- | -------------------------------------- | -------------------- | --------------------------------- | ---------------------------------------- | ---------------- |
| Keep a choice for the tab                        |                                        | R `Kept` 219                    | R `Kept` 463                         | R `Kept` 580                            | R tabs                                 | R `Kept` 718         | R `Kept` 469                      | R `Kept` 233                             |                  |
| Keep the reader's place                          |                                        | R `HoldReading` 322             | R regions, own sync of two panes 379 | R 528                                   | own `holdSource` 1187                  | R `holdPlace` 655    | K `scrollIntoView` 486            |                                          |                  |
| Follow a size                                    | R box 254, legend 266                  |                                 | R 368                                | R 448                                   | R 934, 1132                            |                      | R 335, fonts 333, print 334       |                                          |                  |
| Step through a list                              | K 127, own series 114                  |                                 | K slider 652                         |                                         |                                        | K radio group 1053   | own 351                           |                                          |                  |
| Open and close                                   |                                        | own button 459                  | B popover 972                        | B `details` 641, held open by the Model | own `more` 1633                        | own folds 853        |                                   |                                          |                  |
| Show busy or failed                              | R `Busy` 621                           |                                 | R `Busy` 787, `ShowFailure` 782      |                                         | R `Busy` 1730, `ShowFailure` 1734      |                      | R `reportFailure` 405             | R `reportFailure` 220, `failureView` 613 | own `no data` 61 |
| Write a number                                   | K Plot's tip                           |                                 |                                      | R `counted` 542                         |                                        | own minutes 90       | R `counted` 475, `elapsed` 117    | own ms 590                               | B `Intl` 72      |
| Write a time                                     | own rewrite of an ISO time, points 694 | R `lf-age` 493, `clockTime` 396 |                                      |                                         |                                        |                      | R `elapsed` 533                   |                                          | R `lf-age` 167   |
| Read a name                                      | own `axisName`, drawing 60             | R 75, 88                        |                                      | R 134, 148                              | served 243                             | R 276                | own, lane and label 280           |                                          |                  |
| Escape an address                                | B 625, own token points 501            | B 416                           |                                      |                                         | B 344                                  | B 300                | B 413                             |                                          |                  |
| Wait                                             | R 263, 272, 530                        |                                 | R two frames 194                     | R 444, `afterPresentation` 453          | R 937, a task 787, 842                 | K `Effect.sleep` 708 | R 328                             | K 640, R 339                             |                  |
| Measure                                          | own, drawing 374, 477                  |                                 | own, two tokens 500                  | own map 297                             | own line length 527, R `textWidth` 547 | own glide 594        | own layout 233, R `textWidth` 240 |                                          |                  |
| Move focus                                       |                                        |                                 | K 601                                | R 529                                   | R 1422                                 | R 644                | K 485                             |                                          |                  |
| Search words                                     |                                        |                                 |                                      | own `searchCounts` 270                  |                                        |                      |                                   |                                          |                  |
| Open a fold on the browser's find                |                                        |                                 |                                      | B 527                                   |                                        | B 743                |                                   |                                          |                  |
| Pass messages between a parent and what it holds |                                        |                                 |                                      |                                         |                                        |                      |                                   | K scope 126                              |                  |

## Two ways that answer different questions

- **`Kept` and `data-lf-open-key`.** An open `<details>` nothing else reads takes the
  attribute, as in `packages/work`. The contents list, the inbox's snoozed rows and a
  settled question keep theirs in the Model: the first holds itself open while focus is
  in it, the inbox's keys walk the rows it shows, and the third is no `<details>`.
- **`holdPlace`, `HoldReading`, and a floor.** The dial holds a place through a fold the
  user asked for, the activity feed holds back news the user didn't ask for, and a deck
  keeps its height so that a shorter card pulls nothing up.
- **A size delivered now or in the next pass.** A measurement that can resize what it
  watches waits for `nextRender` or `nextFrame`, as a timeline's rows of labels do. One
  that only writes a variable, as the contents list's does, runs as it is delivered.
- **`heldMember` and the inbox's next decision.** A deck moves on from a card a revision
  took away. The inbox leaves an answered decision in its pane until the user goes on.
- **Durations.** `elapsed` counts along an axis, a metric gives three significant
  figures in one unit, and a dial gives whole minutes, never none.
- **Search.** A filter marks where a number starts, so that `6` doesn't find `16`. The
  inbox matches any part of a title, page or agent.
- **Scopes that pass messages on.** Effect UI lets only a headless component share, so
  a board, a filter and a motion study each need one that draws nothing.

## Copies only the runtime can end

- **Search fields.** The filter, the inbox, Fleet, a diff and three of the runtime's own
  surfaces each mount `asSearchField` on their field. If Leaf knew the field by the marks
  `searchFieldMarks` gives it, no widget would call it.
- **The keys of a walk.** `lf-table.ts` and `option-face.ts` state the same four rows
  for ArrowUp, ArrowDown, Home and End beside a `rowWalk` that already has their id and
  noun. `rowWalk` could give the rows too.
