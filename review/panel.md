# What the floating panel, focus, keys and geometry can do without

The area is `browser/runtime/panel/` and `browser/runtime/dom/`, 22,564 lines of code
before and 22,042 after, on `a83529142`. Lines of code leave out comments and blank
lines, in `.ts` and `.css` outside `tests/`. Six cuts take out 522. None touches a file
marked busy.

Each cut merges onto `a83529142` alone and type-checks there, and only the first and the
sixth touch one file (`panel-view.ts`, in different functions). The compiled `.js` beside
each `.ts` is committed, but `panel-state.js` and `panel-view.js` were first compiled
before their source was formatted, so `faac6863c` also carries the final `panel-state.js`
and `168fa96d0` the final `panel-view.js`. A cut picked alone may conflict in those two
files: take either side and run `node build/typescript.mjs`.

## The cuts

| What goes                                                                                                                                                                                                                                                                                                      | Files                                                              | Code | Tests | What proves it                                                                                                                                                                                               | The fault it was for                                                                                                                                                                                                                       | Run and tried                                                                                                                                                                                                                                                      | What could still go wrong                                                                                                                             | Commit      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **A command, a service and a layer for each button in the panel.** Each of the 46 presses was written as a message, a Command that ran one call, and a handler joining them; 19 also had a service class and a Layer. One Command now takes the press as an argument, and one table says what each press does. | `panel/presses.ts`, `panel-view.ts`, `panel.ts`, `panel-events.ts` | −257 | 0     | The Commands decided nothing and gave nothing back. `browser/AGENTS.md`, "Effects", says that one service takes such acts, "with the act in its args".                                                       | None. It was how the panel was moved onto Effect UI.                                                                                                                                                                                       | Panel runtime tests. In Chromium, 792 tests over the panel, controls, threads and keys. By hand: tabs, Expand, Back, Close, Resolve and undo, Escape, and posting a comment, with the same focus, title, size and words after every step on `main` and on the cut. | A press that no test makes could be tied to the wrong act. The table is typed by the message, so a missing press doesn't compile.                     | `68adf5ddf` |
| **Two of the three ways each change to the panel's state was written**: a tagged action, its case in a reducer, and a function that sent the one to the other. Each change is now one function.                                                                                                                | `panel/panel-state.ts`, `panel-nav.ts`                             | −67  | 0     | `git grep PanelAction` and `reducePanel` found only this module and its tests, so only it sent actions and only it received them.                                                                            | A check that an offer of "Next unread" belongs to the opening it was made in. The sender read that opening from the same store as it sent, so the check compared a value with itself.                                                      | Panel, walk and thread runtime tests (1,681). The same Chromium tests and hand trial as the first.                                                                                                                                                                 | Little. The functions keep their names and their callers.                                                                                             | `d8c1b61b4` |
| **The parsers that read `rotate`, `scale` and `object-position`.** `DOMMatrix` reads all three, so the hidden element placed in the page to measure `object-position`, and the cache of its answers, go too.                                                                                                   | `dom/element-axes.ts`, `dom/element-frame.ts`                      | −59  | 0     | `DOMMatrix` takes a CSS transform list, `calc()` and lengths included, in every browser Leaf supports.                                                                                                       | Marks misplaced on a picture whose `object-position` mixes lengths and percentages (`5c37705cf`, #2140).                                                                                                                                   | Old and new code side by side over 530 boxes and pictures in Chromium 161, Firefox 162 and WebKit 27.2: no difference. In Chromium, the drawing, geometry and aiming tests.                                                                                        | A browser between the oldest supported and those three could read a form differently. Not tried in Chrome 132 or on an iPhone.                        | `430171fe1` |
| **The search for the fewest nodes to move when a message is redrawn**, over a Fenwick tree, and a three-way merge of `class` and `style`. One forward walk puts the nodes in order, and attributes are copied.                                                                                                 | `dom/dom-children.ts`                                              | −56  | 0     | Both served a page's revisions, which another module has drawn since `#8463`. The one caller left draws a message's words, and passed the merge the live value as "the old text", so it never kept anything. | Firefox scrolling the page when a revision dropped a section (`773055979`, #2819). The walk goes past text that stands where an element belongs, so the sections after a dropped one still don't move. The test for it is kept and passes. | `dom-children` tests, and a new one: a link drawn into a sentence moves none of the words around it. By hand: a message rewritten with a link and emphasis, saved, resolved and undone.                                                                            | An edit to a message that moves one paragraph past several now moves the others. Words selected in one of those others could lose the selection.      | `faac6863c` |
| **Finding the user's row inside widgets' shadow trees**, through slots, under keys two nodes share, or beside a hidden copy of the row.                                                                                                                                                                        | `dom/focus-holds.ts`                                               | −43  | −80   | The hold by key has one caller, `panel.ts`, whose rows stand in the page's own tree, each under its own key.                                                                                                 | A draft in a widget's list losing the user as the list was redrawn (`360219fb6`, #2041; `818f6f4f5`, #7780). Widgets no longer call the hold, and no public name offers it.                                                                | `focus.test.mjs` (73). In Chromium, focus, thread readers and the Questions list. By hand: standing on a row in Threads while a second window resolves its thread.                                                                                                 | Someone inside a file tree in a question's card, where a redraw replaces that whole card, lands on the card rather than on the like line of the tree. | `72f3e69d4` |
| **Two maps between a version's row and its Compare button**, built for every view of the panel though only Versions has either, and four fields kept only to tell whether a search is still the same one.                                                                                                      | `panel/panel-view.ts`, `panel/versions-list.ts`                    | −40  | 0     | The two keys differ by the prefix `compare:`, and `v` already read one from the other that way.                                                                                                              | None found.                                                                                                                                                                                                                                | Panel and Versions runtime tests (41). By hand: ↑ ↓ ← → Home End and Enter in a five-version list; a search in the menu with ↑ ↓ and Enter. The same on `main` and on the cut.                                                                                     | Little.                                                                                                                                               | `abcab9a8c` |

## Checks on the six together

On `168fa96d0`, the finished code. Two commits have the whole browser run behind them,
`d8c1b61b4` and `168fa96d0`; the commits between were checked with types and their own
runtime tests.

- `tsc` for the browser, `check:e2e` and `effect-census --check` pass. The census counts six
  fewer atom reads.
- `test:runtime`: 2,176 pass.
- Chromium: 763 of 767 over threads, aiming, drawing, versions, the Questions list, the
  command reference, key scopes and focus. Before that, on the first two cuts, 788 of 792
  over the panel, controls, threads and keys. The Python panel tests: 193 pass.
- Firefox: 211 of 227 in the files nearest the cuts, and 387 of 390 of the tests tagged
  for it over controls, navigation, threads, versions, margin, drafts, anchors and options.
- `pre-commit run -a --hook-stage manual` passes; it reformatted only this file.

What failed, and whether `main` has it:

| Test                                                                       | `main`                                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `rewrites.spec.ts:785` (panel), Chromium                                   | Fails there every time                                                          |
| `visual-parts.spec.ts:285` (the agent's Resolve), Chromium                 | Fails there every time (8 of 8)                                                 |
| `media.spec.ts:248` (comment), Chromium                                    | Fails there some of the time; it passed in the last run here                    |
| `draft-editing.spec.ts:1369` and `:1489`, Firefox                          | Fail there too                                                                  |
| `composing.spec.ts:335`, `:681`, `:717` and `presses.spec.ts:348`, Firefox | Ran past 60 seconds with other tests beside them; pass here with a longer limit |

The rest were skipped by the tests themselves. The hand trials ran the same steps on
`main` and on the cuts with `leaf-dev probe --base`. The box's height as a page opens
differed now and then between two runs of the same code, since it was read mid-motion;
nothing else did. Not run: WebKit, but for the comparison of boxes, and a phone.

## Cuts that would change what someone sees, not made

| What                                                                                                                                                   | What would differ                                                                                                                    | Lines, a guess   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| The motion made only for Expand (`box-motion.ts`: the card held at its resting height, the tweens of the row and its padding, `data-lf-expand-motion`) | Expand would play as any other change of the box's size. The field's padding would jump, and a long draft would re-wrap in one step. | 70, and some CSS |
| The lines at the head of the menu, held while the pointer or the focus is on them (`HoldMenuLines`, `MenuStatus`)                                      | A line about the agent could change or go while someone is pressing it.                                                              | 50               |
| Naming the browser in "About this page" from its user agent                                                                                            | The page would show the browser's own long string, not "Firefox 162 on Linux".                                                       | 30               |
| Fitting a list to its rows again when the window's width changes                                                                                       | A list open while the window is resized would keep its old height, with a gap or a scrollbar.                                        | 20               |

## Tried, and undone or left

- **The watch on container queries in `reach.ts`.** Watching each box's own size did for
  every case but one: a box of fixed size in a container that a query restyles kept an
  old cue about what lies below. It saved 26 lines.
- **Taking a list's room in the draw, not the frame after** (`refit`, `waitRoom` in
  `box-motion.ts`). 29 lines by the code, so not made.
- **One Command for the panel's landings** (`LandOnLine`, `LandInListSearch`,
  `LandInPageField`, `LandOnFirstControl`, `ReturnTo`). They differ in what they look for
  and in the cause they report, so one would hold them all as branches. About 25 lines by
  the code, so not made.
- **Things nothing outside tests reads**, about 30 lines in all and each with a cause of
  its own: `openLayer`, `openerOf` and the panel's `raisePanel` (12), the symbol that
  lets another document ask which layers stand (`NATIVE_LAYERS`, 12), the like branch in
  `heldIn` (3), and the parameters `reachable(from)` and `announceRoom(target)`.

## Looked at and kept

The questions the review asked:

- **Geometry, reach, anchors and scrolling.** The four modules answer different questions:
  where a box is and what cuts it (`geometry.ts`), whether a box that scrolls has more to
  show (`reach.ts`), what a CSS anchor resolves to (`css-anchors.ts`), and who moved a
  scroller last (`scrolling.ts`). Every export has a caller outside its module but
  `readerScroll`, which its own module uses. No caller works out the same answer again.
- **Motion.** `dom/motion.ts` (busy) and `box-motion.ts` already play through the Web
  Animations API. What is left decides which height to play from and to, since the box
  grows from its foot and its rest place has to be known before it gets there. A view
  transition would draw a picture of the box over the field being typed in.
- **The panel's lists.** One walk (`PanelWalk`), one hold of focus, one remembered height
  (`box-motion.ts`, `held`) and one scroll memory serve all of them. `work-lists.ts`
  reads the data, `work-list-view.ts` draws it.
- **One command, described once.** The binding holds the words; the `?` list, the menu
  and the tooltip read them from it (`keyboard/bindings.ts`, `shown-keys.ts`).
- **`widget-elements.ts` and `native-selection.ts`.** Every export has a caller in the
  runtime or a package.

And beyond them:

- `nameOf` in `names.ts`: six bundled widgets use it.
- `frameFor` and `paintsAsked` in `arrivals.ts`: two examples and the server's probes.
- The path without `getComposedRanges`: Chrome 132 to 136 are supported.
- `laidOut` and `anchorDropsTransforms`: Firefox before 164.
- `contentStart`: a plain text that scrolls in a `pre` has no element to measure.
- `travel` and `opened` in `scrolling.ts`: they tell the browser's find from the user.
- `followEnd` and `keepFoot`: each follows a different edge, for a transcript and a box.
- `closedRowRect`: Align measures the page in the same task that closes the panel.
- `judgePress` and `followCaret`: they keep what someone pressed or types in still.
- The baseline and the notice in `threads.ts`, and `seatsAtom` in `work-lists.ts`: an
  answered question stays on its card while the list is open.
- Go-to, the Page Map, the command reference and reading keys: rebuilt this week. Nothing
  there is answered twice.
- `viewBoxFit` in `geometry.ts` could read the parent's matrix, for about 22 lines.
- The panel's sheets: no class, attribute or variable that no code writes.
