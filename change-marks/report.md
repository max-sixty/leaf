# What the change marks miss, and the fix

**The rule.** What a page draws from its source rather than from words (a drawing, a control, a widget that renders data) has changed when the markup its author wrote for it has, apart from white space and the address its revision's files are served at. Everything else still compares by its words, and a widget that is already its own mark, such as a suggested edit, still compares by its name.

**Fault 1: a changed drawing, picture, chart or control was unmarked.** The panel said "0 changes"; each is now marked and counted ("1 figure / image / chart changed since v1"). `53c0841c5d`, code +41 −50 lines.
![Fault 1](fault-1.jpg)

**Fault 2: the button beside "Renames" belonged to "Tests", the row below.** That row was full, so its button took the seat above it, which in a table is another row. The seat is now refused where another block touches the target. In a full row the button then covers a few letters of its own row. `006007409b`, +2 −1.
![Fault 2](fault-2.jpg)

**Fault 3: a closed fold said nothing of the change in it, and `h` stuck there for good.** I found no recorded choice for this. The fold's line now carries the bar until it opens, and `h` opens it and goes on. `h` stuck the same way at a tab that isn't showing, which is fixed too. `2d0d0d1fe3`, +35 −2.
![Fault 3](fault-3.jpg)

**Counts** over `examples/` and `docs/` (`from_commits.py` builds the pages, `count.py` runs the browser's own old and new comparison):

| Commits of `main` | Pairs | Marks, old rule | Lost | Gained | Pairs that gain | False by count |
|---|---|---|---|---|---|---|
| 12-15 to 12-22 | 50 | 1291 | 5 | 69 | 19 | 0 |
| 12-18 to 12-22 | 49 | 1208 | 4 | 42 | 17 | 0 |

- Of the 69: 20 inputs, 8 patches, 6 charts, 4 pictures, 3 each of file trees, playground presets and code, 2 each of diagrams and file editors, 6 other widgets, and 12 gaps where something was taken out. The 5 lost are gaps that now stand in another place for the same change.
- Looking at them, I'd call 5 wrong: 2 diagrams and 3 file trees where Leaf's own rename of an attribute changed nothing visible. Most inputs are radio buttons whose label changed too, so they add a bar but no change to the count.
- `docs/examples.html` can't be compared (this Leaf refuses its old source), and 16 old sources were stored unchecked.

**Exclusions.** White space saved 12 false marks of 81. The file address saved every unchanged picture whenever any page file changed. Ids, attribute order, labels, loading hints and renamed files saved none of the real marks, so they aren't excluded: each still marks when planted (6 of 10 planted edits), as does a formatter's trailing comma in a chart. A figure redrawn by matplotlib is always marked, since its ids are new each time.

**Cost.** 200 drawings of 40 KB: 0.6 s before, **2.3 s** after in Chromium; 0.8 s and 3.0 s in Firefox. It runs after the page shows, but that is a visible stall. The added time is walking the old version's source. Real pages are no slower: 50 pairs took 456 ms before and 357 ms after. Reading the old side from its parsed document instead takes about 1.4 s, but marks every `loading="lazy"` picture falsely until patched. I kept the one walk.

**The user's own acts mark nothing:** a slider, typed inputs, a picked option, a reordered card and a saved edit, checked live and after a reload.

**Left unmarked:** data kept outside the document. If the author writes a new version and that file changed too, the widget is not marked; if only the file changed, the page shows the new data and offers no comparison. The same goes for new bytes at the same picture address, and for a change of indentation alone in code.

**Fresh reader's trial** (10 edits; Chromium and Firefox 1440 × 900, Chromium 390 × 844): all 8 visible edits marked, both source-only edits unmarked, count right. Not fixed: a drawing's change has no card showing the old one, and on the phone the change buttons cover words and the panel clips its count.
