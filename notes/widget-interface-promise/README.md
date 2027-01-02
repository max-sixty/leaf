# Which of Leaf's functions should a page's own widgets be able to count on?

Nothing holds still what a page's own widget calls. When `itemMarks` changed (8315ca8a1),
a page that used it opened with `t.key is not a function` where its control had been.

**Use.** I read 55 pages: the repository's 26, 11 from earlier trials, 12 made for
ordinary requests by two sizes of Claude, and 6 for requests that needed a control of
their own. Of the 12, none wrote a widget, and 11 wrote a page script.

| Names Leaf offers           | Offered | Used by a page | Used outside the repository |
| --------------------------- | ------: | -------------: | --------------------------: |
| `/runtime/leaf.js`          |     102 |             47 |                          20 |
| `/runtime/lib/`             |     151 |             28 |                           7 |
| `/vendor/effect-ui.js`      |      67 |             16 |                          14 |
| Tokens, classes, attributes |     152 |             75 |                          35 |

**History, 19 December to 2 January.** 137 commits changed these names. 25 would have
broken a control in an example of their day, 25 removed only names nobody used (295 of
them), and 87 added names or changed them harmlessly.

| Promise                                                | Cost to Leaf                                                                     | What the person meets                                          |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Hold every public name                                 | 47 of those commits become a major version, though 22 would have broken no page  | Controls keep working                                          |
| **Hold the names pages use (chosen)**                  | 90 of 472 names; 13 commits, each a real break                                   | Controls keep working, unless one uses a name outside the list |
| Keep each page on the Leaf its control was written for | About 12 MB for each version kept, and a server that speaks to every old runtime | Controls keep working, but fixes don't reach the page          |

**What is built.** `$promised` in `kernel-registry.json` lists the 90 names: each one a
trial page used, or that three examples use and a guide teaches. From 1.0 the page
protocol's own check also holds their arguments and results
(`build/browser/promised-interface.ts`). Before 1.0 it only refuses a listed name that is
gone.

**Rehearsed at 1.0 with `itemMarks`.** The build refused the change. With the old form
kept and the new one beside it under another name, the page that had failed opened 3
times of 3. With the old form dropped, it failed 3 of 3. Replaying the 46 commits that
changed the committed types, the check refuses 4: that one, and three a person would have
to judge (`readThreads`, `WidgetField` and the `attrs` prop).

**What it can't see.** Effect UI's names are held, but not their arguments. Neither is a
type declared in another file, nor a change in what a function does.

## Before 1.0

|        | Names                                                                                                                     | Why                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Cut    | The 43 exports no page or package imports, 38 of them Effect's, such as `PubSub` and `HttpClient`                         | Nobody loses anything                                 |
| Cut    | The 95 that one bundled package uses, such as `makeMarkdown` and `hoverDwell`: move each into its package where it can go | They are that package's own code                      |
| Rename | `hold`, `named`, `says`, `under`                                                                                          | The names don't say what they do                      |
| Rename | `actionPress`, `buttonAttributes` and `offerAttributes` to one family                                                     | Three ways to dress a button                          |
| Add    | `lf-page-interface` and `data-lf-playground-field-*` to `$promised`                                                       | 19 pages wait for the first, and no list names either |
| Teach  | `widgetProps`, `--lf-sp-1` to `--lf-sp-4`, `--lf-danger`                                                                  | Pages use them, and no guide names them               |
