# What the margin and the comment box could do without

Area: `browser/runtime/annotations/`. Seven cuts, 411 fewer lines of code (660 out, 249
in). Lines leave out comments, blanks and compiled `.js`. Each commit is on `main` at
dfa2026fc, and each picks alone without a conflict but the third, which needs the seventh
first (they touch the same lines of `margin-projection.ts` and `margin-rail.ts`). None
touches a busy file. A later merge brings in `main` at a00d830c2. After it, 3307d1e75 lays
out the imports of the first and fourth cuts as the formatter does and drops a test's unused
variable, which the lint of the whole tree found. Pick it with them. The counts include it.

| What goes                                                                                                                                                                                                                                                           | Files                                                                                                                                                                                                    | Lines out / in (tests) | What proves it                                                                                                                                                                                                                                        | What it was added for, and why that can't come back                                                                                             | What could go wrong                                                                                                                                                                        | Commit                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| Five views that only report a list of keys and run a command for a press, for Draw mode, Design mode, Go-to, the page's own keys, and the reading and question walks, plus a sixth that wrapped one of them for Changes. One helper, `reportedKeys`, replaces them. | `dom/keyboard/key-scopes.ts`, `annotations/design.ts`, `annotations/composing/drawing.ts`, `panel/page-keys/page.ts`, `panel/page-keys/go-to-sequence.ts`, `panel/page-walk-keys.ts`, `document-root.ts` | 191 / 76 (0)           | Each had the same `init`, `update` and `view`; only the scopes and the command differed.                                                                                                                                                              | No fault: each was written as its keys moved to Effect UI.                                                                                      | A scope's reporter is keyed by its scope with its thread or title, so two scopes with all of those alike in one list would clash. None do today. This reaches into `panel/`, another area. | 7623ea778                  |
| Waiting for Floating UI to load, in the thread card: a promise of the module, a table of its wrapped `autoUpdate`, the anchors' boxes read ahead of the wait, and the module and its functions handed from caller to callee.                                        | `annotation-overlay/{margin-card,floating,comment-placement}.ts`, `annotation-overlay/composing/floating-response.ts`                                                                                    | 131 / 52 (31 / 23)     | `floating.ts` imports the module statically, and its header says it loads with the page. The comment box already placed itself without waiting.                                                                                                       | The anchor boxes were captured early so they matched the rectangle read before the wait (7bd43bc53). With no wait, both are read in one task.   | Two placements asked for in one task now both start, where the first used to be dropped unstarted. The first still writes nothing, since its number is stale.                              | 1441cbd7e                  |
| Five callbacks, five messages and five branches that told the margin which kind of control in a row was pressed. The control's id, which the rail already draws and lands by, says it.                                                                              | `annotation-overlay/{margin-rail,margin-projection}.ts`                                                                                                                                                  | 88 / 40 (0)            | `drawnControl(id)` already found every control by id.                                                                                                                                                                                                 | No fault.                                                                                                                                       | A new kind of control needs its id recognised in `pressRow`.                                                                                                                               | e719958b8, after b462dc30f |
| The comment marks' own copy, seven times, of "hold this until the scope closes"; and a round trip in which the view heard the new marks, messaged itself, and ran a command asking the service they came from to read the pointer again.                            | `annotations/comment-marks.ts`                                                                                                                                                                           | 84 / 37 (0)            | `registered` (`lib/effect-helpers.ts`) is that helper. The service now subscribes to its own reading, `markReadingAtom`.                                                                                                                              | The second reading is for marks that move under a still pointer (4595ac0a7). It is still made, in the same frame pass.                          | The reading is asked for just before the view draws rather than after. Both fall ahead of the frame's pass.                                                                                | 3dbe74569                  |
| Four messages and a second command that renamed each event of the card's thread before acting on it, and a field-by-field copy of the frame a send hands over.                                                                                                      | `annotation-overlay/margin-card.ts`                                                                                                                                                                      | 70 / 26 (0)            | `ThreadCardEvents` is already a schema a message can carry.                                                                                                                                                                                           | No fault.                                                                                                                                       | The card now also runs a command, which does nothing, for the two events it ignores.                                                                                                       | 09fd02001                  |
| The comment box's own hearing of `lf-layout`, and a flag that dropped solves while the box hung from its words.                                                                                                                                                     | `annotation-overlay/composing/floating-response.ts`, `floating.ts`                                                                                                                                       | 45 / 6 (0)             | `page-geometry.ts` turns every `lf-layout` into `pageMoved`, which the box follows. The box's scroll listener already cleared the flag at each scroll and solved again.                                                                               | The flag spared a repaint from solving again (172530099). A solve that changes nothing writes nothing (`anchoredAt`, `lastAnchorStand`).        | An open box solves in some frames where it didn't, such as when a picture loads above it. I measured no timing.                                                                            | 420ee760e                  |
| Three shapes for "the margin control to go back to", a search for one among the drawn controls before asking the rail for it, four copies of a node lookup, and an option of the card no one passes (`placedAt`).                                                   | `annotation-overlay/{margin-projection,margin-rail,margin-card}.ts`                                                                                                                                      | 54 / 15 (0)            | The search ran as the reactions closed, before the rail redrew, when the control it sought was hidden by definition (`covered`). The rail lands on a drawn or a coming control alike. No caller passed `placedAt`; the projection's type left it out. | The first landing dates from before the rail drew itself, and lent the control a tab stop. The rail's landing uses the same `focusDestination`. | If the rail ever drew inside the write that closes the reactions, the user would land one draw later.                                                                                      | b462dc30f                  |

## What was run

- On every cut: `node build/typescript.mjs`, `tsc` on `browser/types`, `check:e2e`,
  `effect-census --check` (one fewer) and the pre-commit hooks on what it changed. On the
  merged branch, the hooks on the whole tree.
- `test:runtime`: 2,174 pass after the first, second and last cut, and 2,176 on the
  merged branch. In this list, cuts are counted in the order they were made: Floating UI,
  then the key views.
- Browser tests were run on the first cut alone, on the first two together, and then on all
  seven, not on each of the last five alone.
  - Floating UI: 72 of 72 in `send-placement/` and `margin/card-placement`, and 160 of 162 more
    margin, shift-watch and draft tests, in Chromium; 62 of 63 in Firefox.
  - With the key views: 190 key, Go-to, mode and search tests in Chromium, 101 in Firefox.
  - All seven: 694 of 697 in Chromium (all of `margin/`, `send-placement/` and `anchors/`,
    with the marks, threads, drafts, previews, press and write-watch files), 229 of 230 in
    Firefox.
  - The merged branch: 257 of 258 in Chromium (drawing, legend, aim, `?`, panes, threads,
    presses, diffs).
  - Five tests failed, and `main` fails each of them too:
    `margin/card-reply` "a full card's draft…" (always) and "an edit landing as a card's last
    turn…" (sometimes); `margin/card-placement` "in nested panes…" in Firefox (always);
    `drafts/anchored-comment-box` "a box opened again while its picture uploads…
    (another-passage)" in Firefox (1 run in 20); and `anchors/versions-and-diffs` "a diff
    shows native file metadata…" on a phone, which fails 2 of 2 on both at a00d830c2. Before
    the merge it failed once here in a long run, and passed every run alone on both sides.
- By hand, one journey through `leaf-dev probe` on `main` and on all seven, side by side: words
  selected, a draft of two lines, scrolls near and far, two window sizes, a widget's
  `lf-layout`, Send, resolve, undo, Escape, three markers pressed, `e` and the way back,
  each mode in and out, Go-to, the walks, and `?`. Every box, focused control, announcement,
  scroll offset and listed key was equal on `ideas-to-implement`, `review-a-plan` and `ship-review`
  in Chromium and on the first in Firefox. One of three runs of `review-a-plan` read a
  scroll or announcement differently on one key; two repeats were equal.

Not run: WebKit, Safari, a real phone, and any timing.

## Would change something a person sees (not made)

The line counts here are guesses.

1. **Choose the rail's Tab stop when Tab is pressed**, not at each scroll. About 60 lines:
   the watch on markers near the window, its two-frame reading and `watchRoom`. Tab arriving
   from the browser's own bars, or a screen reader's list, could land on an old marker.
2. **Let a growing comment box give at both ends near the window's edge.** About 75 lines
   (`EdgePin`, `shiftBoundary`). Lines added near the head or foot would then move the edge
   that now stays still (#8559).
3. **Let a link's preview come back over a link just pressed.** About 45 lines
   (`previews.ts`, `Suppressed`). The card could cover the place the reader jumped to (#9819).
4. **Show no pin for a target reached while annotations are hidden.** About 45 lines
   (`margin-roving.ts`, `revealHost`). `q` would land beside a row the user can't see.
5. **Follow in Design mode's legend only the attributes the margin follows.** About 25
   lines. A diagram node moved by its `transform` would keep its old frame until
   something else moved.

## Tried or worked out, and dropped

- **Naming the margin's carriers and frames by their anchor and place in line**, in place of
  counters, "first free" and a clean-up pass (`margin-carriers.ts`, about 60 lines by eye). Not
  built: #8493 mended exactly this, since a row leaving renumbers those after it, and the
  margin moves its boxes only to draw what already stood.
- **One list of keys for the three reaction lists** (`reactions.ts`, `reaction-strips.ts`,
  `box-view.ts`). Made, and type-checked: 26 lines. Too small. The lists also differ:
  a reply's doesn't say in `?` which digit is which.

## Looked at and kept

- **How many modules measure one place.** Seven, in one system: client pixels. The layout
  turns them into lane offsets as it writes. `margin-place.ts` measures nothing, `margin-rail.ts`
  only draws, `margin-projection.ts` reads one percentage.
- **CSS anchors and Floating UI** already carry and solve both surfaces. What's left in
  `comment-placement.ts` is rules the maintainer approved (its header).
- **`lf-margin-layout`**: two listeners in the runtime, but the tests and `leaf-dev` wait on
  it, so an invalidation would come beside it, not replace it.
- **The rows' kept seats** (`margin-layout.ts`, `seatings`; about 200 lines): a cache, but
  measured. #5817 took a send from 253 to 154 ms of CPU at 256 sections, and #7614 a late
  layout from 224 to 25 ms.
- **`floatingSelections` and `tenure`** (`floating.ts`, about 70 lines): in the runtime only
  for the suite's shift watch and a probe, which judge every browser test's movement by them.
- **Page modes** share one owner (`dom/page-modes.ts`) and one pointer claim. Only their key
  views were copies. `pointer-claim.ts` and `capture.ts`, read again after #12055 and #12056,
  held nothing of 40 lines.
- **The measuring clone of a rail row** (`restingRail`): a drawn, hidden row would be in every
  page to save about 25 lines.
- **Typing before the editor has loaded** (`text-field.ts`): added so a first comment on a slow
  connection keeps every letter (#11463).
- **`naturalBlockSize`** (`text-field.ts`, 11 lines): only tests read it. Too small alone.
- **The box's passage kept as a live range** (`floating-response.ts`): finds ambiguous words again.
- **The margin's page observer and its exclusions**: a chart's frames would otherwise run a
  pass each.
- **The sheets**: every class and token in the two overlay sheets is written or read somewhere.
- `pin-seating.ts` and `field-editor*.ts` wait on the maintainer. I searched them for uses but
  didn't read them whole.
