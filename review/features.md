# What the browser runtime could do without: versions, travel, the library, and the same job done twice

Eight cuts, each its own commit on `dfa2026fce`, then `main` merged at `a00d830c2` and row 6
finished in a file that had been busy. Lines are code without comments or blank lines, in
`.ts` and `.css` outside `tests/`. Together they take out 1,097 lines and put in 487: **610
fewer**. Tests lose 87 lines and gain 26.

Each commit passed `tsc` and the staged pre-commit hooks. `check:e2e` ran on row 4, the first
made, and on the last commit; `effect-census --check` on those two and row 7. "Side by side" is `leaf-dev probe --base --journey`, which ran the same presses on
`main` and with every cut in, and compared what came back.

After the last cut, `leaf-dev bench --read count` on the `threads` and `document` pages at three
sizes, beside `main`, showed no growth order raised for loading, a reply or Design mode. The
hooks of `pre-commit run -a --hook-stage manual` passed on the eight cuts.

| #   | What goes                                                                                                                                                                                     | Files                                                                                                                                                                                                                                                    | Out / in (tests)       | What proves it                                                                                                                                                                                                                                                                                          | The fault it was for                                                                                                                                                           | Ran and tried                                                                                                                                                                                   | What could still go wrong                                                                                                                                                                                             | Commit                                        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 1   | Ten hand-written functions that walk two lists, maps or records to say whether a reading changed, and two further copies of the function that compares two passages                           | `annotations/annotation-overlay/{margin-card,margin-layout,margin-projection}.ts`, `annotations/composing/page-search.ts`, `features/inline-contributions.ts`, `records/thread/{card,held-news,inline,outlets,primary-reader}.ts`, `threads.ts`          | 149 / 28               | `Equal.equals` compares lists, maps and plain objects by value and DOM nodes, ranges and functions by identity (`node_modules/effect/src/Equal.ts:263`, `isDomReference`). About fifty readings already used it. `sameMatch` and `samePassages` were `sameSegments` (`readings/resolved-target.ts:136`) | None: each came with the view it served (#6527, #9420, #9470, #9923, #10149), to stop a redraw where nothing changed, which `Equal.equals` still does                          | Chromium 367 of 369, Firefox 84, runtime 2,172. The two failures are `main`'s (below). Side by side: margin entries and their places on three pages, a comment on a diff's line sent and seated | A reading whose parts are equal but newly made no longer wakes its readers. That is wrong only where a reader tells two equal things apart, so `sameFields` stays for the thread opening and the comparison, which do | `26e8032d2`                                   |
| 2   | What `?focus=` keeps by hand to show one decision of a page inside another: its record of marked and hidden elements, two landing counters, a walk `closest` does, and two fields nobody read | `features/focus-mode.ts`                                                                                                                                                                                                                                 | 208 / 100              | `questionCount` and `source` were written into the snapshot and read nowhere (search of the tree). `keepsOnOne` and `keepsOnEach` (`lib/keeps.ts`) keep a mark on one element or several                                                                                                                | None: it is as first written (#11313)                                                                                                                                          | Chromium 6, Firefox 6, runtime 2,172. Side by side: `?focus=` with an id, `widget:` and a name nothing has, reading the slice, the hidden elements and focus                                    | An element added beside the slice by a script, with no change of the page's source or state, stays shown, as before                                                                                                   | `c6500a2a9`                                   |
| 3   | Seven components that each report a set of keys and turn a press into an act                                                                                                                  | `dom/keyboard/key-scopes.ts`, `annotations/composing/drawing.ts`, `annotations/design.ts`, `panel/page-keys/{go-to-sequence,page}.ts`, `panel/page-walk-keys.ts`, `document-root.ts`                                                                     | 194 / 89               | The seven bodies differed only in the scopes they read and the Command they ran. `scopeKeys` is that body once                                                                                                                                                                                          | None: each came with the move of its keys into views (#10077, #11706)                                                                                                          | Chromium 287, Firefox 104, runtime 2,172. Side by side on three pages: every row of the command reference in order, Go-to, Design and Draw modes, `t`, `q`, `d`, `u`                            | The reporters are keyed by place in the list rather than by name. They hold no state, so a scope that takes another's place only reports itself                                                                       | `d60c4bca7`                                   |
| 4   | A failure's box drawn over a custom element's own children, or in its shadow stage, with a record of each box                                                                                 | `lib/failure.ts`, `shadow-stage.ts`, `dev/leaf_dev/in_page/state_drives.ts`                                                                                                                                                                              | 67 / 8 (86 / 25)       | Nothing in `browser/`, `packages/`, `examples/`, `docs/` or `skills/` calls `failSoft` or `showFailure`; one `stills` state and tests did. A view draws `failureView`, and a failed task gets `failureBox` (`host/pending-tasks.ts`)                                                                    | #7901: an element that failed on every tick wrote the same box each time. Nothing draws that way now                                                                           | `startup/projected-data.spec.ts` 12, `test_render_startup.py` 7, runtime 2,172. Side by side: a custom element whose task fails, and the `failed-widget` still, the same to the pixel           | A page that imports `failSoft` from the library by path fails to load that module. The author's guide never named it                                                                                                  | `9810d15ec`                                   |
| 5   | The handle, types and sentinel between a widget's `HoldReading` and the object that holds the reading                                                                                         | `effect-widget.ts`, `records/thread/held-news.ts`                                                                                                                                                                                                        | 100 / 47 (1 / 1)       | `createHeldReading` had one caller and passed each call on. `HeldReading.hold` had none                                                                                                                                                                                                                 | #8212 let a held reading outlive its mount, and let null count as a reading. Both stay: the mount keeps the baseline by its owner, and the baseline is wrapped, so null is one | Chromium 20, Firefox 2, runtime 2,172. Side by side on the triage board: with its activity list open, moving a card offers "Show 1 new", and still does after a reload                          | A caller whose `shown` returns undefined, which its type forbids, would now be read as passing none                                                                                                                   | `23d7caad1`                                   |
| 6   | One row of keys wrapped, compared, checked and announced by hand in seven places                                                                                                              | `dom/keyboard/outside-keys.ts`, `annotations/annotation-layer.ts`, `annotations/composing/aim.ts`, `features/thread-routes.ts`, `panel/page-keys/command-reference.ts`, `records/{draft-resume,thread/read}.ts`; then `annotations/composing/capture.ts` | 142 / 89, then 27 / 13 | The seven wrappers were the same but for the row and the act                                                                                                                                                                                                                                            | None found                                                                                                                                                                     | Chromium 528, Firefox 27, runtime 2,172. Side by side: `g` then `b`, `i`, `u` and `H`                                                                                                           | Back to last thread says it ran before it looks up the thread rather than after. Its row runs only while there is one                                                                                                 | `fe4baa1be`, then `dac7c2fc2`, which needs it |
| 7   | Three climbs of the page's source that ask whether one element holds another, and a hand-made frozen copy of an anchor                                                                        | `application.ts`, `features/version.ts`, `records/work/place.ts`, `state/page-source.ts`                                                                                                                                                                 | 92 / 43                | `underSource`, `inSource` and `sourceSectionInRegion` were one loop. `immutable` (`base/snapshot.ts:45`) freezes a value whole                                                                                                                                                                          | None: #8629, #9420, #8165. A widget still gets a frozen anchor (`tests/in_page/render_application_boundary.ts`)                                                                | Chromium 277, Firefox 14, runtime 2,172. Side by side: a page with changes marked, its contents list counting them, and a comment seated in a diff                                              | Little: the three keep their own conditions, and only the loop is shared                                                                                                                                              | `e64caa048`                                   |
| 8   | A component bound to each box drawn over the page (change and work bars, Design mode's legend and name, key chips) so that it kept its node between stands                                    | `annotations/design.ts`, `features/margin-bars.ts`, `readings/key-badges/chip-seats.ts`, comments in `readings/target-paint-geometry.ts`                                                                                                                 | 118 / 70               | `annotations/composing/drawing-ink.ts` draws its marks in their stands directly. These boxes hold no focus, scroll, transition or words, and `standMount` gives a new node its style before its draw commits                                                                                            | #9986, #10144 and #10244 kept the node as a property of the design and name no fault                                                                                           | Chromium 170, Firefox 48, runtime 2,172. Side by side: the place, size and words of every legend box, chip and bar, before and after a scroll                                                   | A legend or a set of chips compares all its shown boxes when its stands change, where each used to be skipped by its props. Only boxes near the window are drawn                                                      | `f0c525aee`                                   |

Each of the eight picks alone onto `dfa2026fce`, `main` before the merge, and type-checks
there; I tried it. Rows 3 and 8 both edit `annotations/design.ts`, in different places. **No
cut touches anything busy**: not `dom/motion.ts`, the `heldDraft` subscription in
`annotations/composing/box.ts`, or `unsentLayer`, `Unsent` and `notSent` in
`records/undo.ts`.

## What failed

Two tests in `margin/card-reply.spec.ts`, "a full card's draft keeps its first line as lines"
and "an edit landing as a card's last turn grows shows at its end", under row 1. Both failed
on `main` at `dfa2026fce` when I ran them there. `main` has since mended them (#12056): with it merged, the
last commit passed 308 tests in Chromium, 71 in Firefox and 2,174 runtime tests, `card-reply`
among them. Nothing else failed.

## Cuts that would change something a person sees or an author can do, unmade

| What                                                                                                                                                                              | What would differ                                                                                                                                        | Guess |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `PrimaryReader`, `ThreadPart` and `ThreadAction`, with the primary reader a package registers                                                                                     | A package could no longer draw threads in a reader of its own. No bundled widget does; the feature gallery's conversation workspace and test fixtures do | 700   |
| The three kinds of gap a removal can stand in (`emptied`, `sharedWith`, `gapBefore`, `gapAfter`, `gapIn` in `version-comparison.ts`), replaced by "before the block that follows" | The short bar for a paragraph cut from the end of a `details` or a tab would stand below that element rather than in it                                  | 90    |
| The view saved as the page leaves (`savedView`, tab key `lf-view`), kept beside the entry's checkpoint                                                                            | Following a link back to a page revised since would open it at the top rather than where the user left it                                                | 45    |
| The work pulse kept in step between the margin and the Page Map (`syncAgentArrival`)                                                                                              | Opening the Page Map just after work starts would play the pulse from its beginning                                                                      | 40    |
| `mountSample`, the Promise form beside `mountSampleEffect`                                                                                                                        | A page's own script, which runs no Effect, couldn't mount a live sample                                                                                  | 25    |

## Names I'd take from the package interface

- `LeafServices`, `DrawOverrides` and `PageSearchState` (types, `effect-widget.ts`), and
  `ActiveComposition` (`threads.ts`): nothing imports them from there.
- `growthIsSeen` (`widget-api.ts`): only `lf-sample` calls it. `HoldReading` answers the same
  question for every other widget.
- `alreadyShown`: only `lf-trace` calls it, to skip a scroll to the centre where its viewport
  already shows. That is one widget's choice, and `scrollIntoView` could make it for all.
- `composing` on what `readThreads` returns: `lf-diff` alone reads it, for the datum the comment
  box is on, and the author's guide doesn't mention it. A widget needs only "is the box
  seated here", which could be a flag.
- `frameFor` and `dressCode`: no bundled widget uses either; three example pages do.
- `Contribute`, `Generate` and `FetchFromConnection` have no bundled user either, but each is
  the only way to a feature, so they stay unless the feature goes.

## What didn't work

- **`sameFields` in favour of `Equal.equals`** (18 callers). A new ask to open a thread, and a
  change read again for a revision, can equal the last one and still have to be told apart
  (`thread-routes.ts`, `leafMove`; `margin-bars.ts`, `comparing.opened === change`). Left out
  before landing.
- **`sameDrawn` in `effect-widget.ts`** (33 lines). `Html.ref(...).at(key)` gives a new ref
  each time, and `Equal.equals` finds two for one key unequal; I ran it. It can go when
  Effect-TS/effect#11759 lands.
- **`sameBoxes` in `hints.ts`.** A `DOMRect` has no fields of its own to compare, so comparing two
  by value would be unsafe. Not tried.
- **One mode for `HoldReading`.** `lf-activity` passes what it drew, since it keeps that across a
  reload; the others need a release that admits what arrives in the same act
  (`tests/runtime/thread-reading.test.mjs`). Neither mode can serve both.

## The two questions about copies

- **Putting the person back.** `version-continuity.ts` is the only code that records and
  restores a scroller's place. `prepaint.ts` stores the entry's record and reads none of it but
  the typed words. `anchor-travel.ts` and `thread-routes.ts` land the user on a place they
  asked for, or on the same part of a thread that moved, and keep no scroll. The one second
  copy is `savedView`, above.
- **Comparing two versions.** The server compares no two versions' blocks. It folds the log for
  the base (`/api/view`), and the browser reads that and compares painted sources.

## Looked at and kept

- `version-continuity.ts`, holds and their two caps: each tells the reader's scroll from
  layout's. No branch without a case.
- `standWhereLeft`: the page stands at the old offset until its words are drawn.
- `contribution-controls.ts`, the asked focus: a control moving between page and thread takes
  the user along.
- `annotation-inventory.ts`, `keptEntry`: keeps an entry's identity, which the margin's rows
  and the panel's list redraw by. Taking it out saves about 40 and redraws each row on every
  message.
- `anchor-travel.ts`, `navigations`: says why a `switch` Command draws a task late.
- `lib/markdown.ts`, `sourcePositions` and `placedMarkdownTokens` (400 lines): feed the
  field editor, which waits on the maintainer. CodeMirror's own Markdown parser gives
  positions, so ask again once that is settled.
- `lib/text-alignment.ts`: two diff engines. One cleans up a word diff so a redline reads as
  phrases; dropping it changes every redline.
- `lib/tooltip.ts`: the kit draws and places controls' tooltips. `aims` and `hearRest` serve
  chart points and radio labels, which no kit trigger fits.
- `lib/shadow-tree.ts`: `drawnElements` has no caller in the runtime but two in the server's
  render probes.
- `lib/controls.ts`, Enter and Space on a `role="button"` span: the rail and three widgets
  draw such spans so their words can be selected.
- `lib/embed-stage.ts`, `rank.ts`, `time-axis.ts`: used by packages only, as the library is for.
- `check-api.ts`: every name has a test or a probe that reads it.
- `prepaint.ts` and `bootstrap.ts`: run where no module can, so they share nothing.

## For the other readers

- `records/`: `thread-keys.ts` 174 and 413, `outlets.ts` 266 and 296, and `comment-field.ts` 1216
  and 1545 each repeat a block.
- `annotations/`: `margin-rail.ts` writes one block of row attributes four times (486, 529, 547,
  589).
- `panel/` with `dom/`: `threads-list.ts` 47 and 89.
- `state/`: `sameValue` (`projection/model.ts:42`), `sameRecord` (`registry.ts:91`) and `alike`
  (`records/drafts.ts:293`) are one comparison by `JSON.stringify`.
- `readings/`: `addressable-names.ts` 280 and 401 climb the source's parents too, but stop at a
  name rather than a holder.
