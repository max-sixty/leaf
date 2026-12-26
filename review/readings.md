# What the browser runtime can do without: reading the page, and talking to the server

The area is `browser/runtime/readings/`, `state/`, `host/`, `transport/` and `base/`.
Six cuts are made, for 590 lines of code. Each is a commit of its own on `0fca3aaa0` and
can be picked alone onto `460abc56e` too, where its types and compiled files are clean,
except the third, which changes the same lines as the first and conflicts without it.
The one-line commit after the six belongs with `ce7289bbd`: it takes out a test's
variable which that cut left unused. None touches a file listed as being changed now.

Lines are of code, without comments and blank lines, in `.ts` outside the tests, counted
from the finished commits. Three commit messages give an earlier count (82, 74 and 48,
where the finished commits are 94, 73 and 53).

"The checks" means what ran on the six together, except where it says otherwise:

- `tsc` over the runtime, the browser tests, the server and the packages: clean.
- `effect-census --check`: 12 fewer. The pre-commit hooks, manual ones included: clean.
- The runtime tests: 2,166 pass, none fails (2,174 on `main`; the difference is tests
  that covered only what went).
- 658 browser tests in Chromium, in three batches: 151 after the first cut, 169 after the
  first four, 338 after all six. 657 pass. The other, `aim/visual-parts.spec.ts:285` (the
  agent's Resolve on an undrawn part), fails on `main` too, three runs of three.
- In Firefox, 142 tests of placing comments and of drafts, stopped there for time, and 53
  of parts, focus, tabs, undo and freshness. All pass but the same one, which fails on
  `main` in Firefox too.
- With `460abc56e` merged in, the file editor, focus and revision tests in Chromium: 51
  pass. Two fail, "revision releases removed served markup from memory" for a link and
  for a selection (`projection/revision-patches.spec.ts:1484`), and both fail on
  `460abc56e` itself.

| What goes                                                                                                                                                                                                                      | Files                                                                                                                                                                                                                                                                                                       | Lines out / in | Test lines out / in | Why nothing needs it                                                                                                                                                                                                                                                                        | What it was added for                                                                                                                                                                                                             | What ran                                                                                                                                                                                                                  | What could still go wrong                                                                                                                                                                                                  | Commit      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **Two stamps on the page**: how many log events it has drawn (`data-lf-applied`) and which version of its data (`data-lf-data-version`), with the lists of widgets each waited for.                                            | `state/semantic-application.ts`, `state/semantic-state.ts`, `state/projection/model.ts`, `host/{data,state-application,widget-seat,pending-tasks}.ts`, `records/projection/presentation.ts`, `base/{presentation,page-paint}.ts`, `readings/presentation.ts`, `application.ts`, `check-api.ts`, `domain.ts` | 222 / 26       | 278 / 59            | `git grep` for `lf-applied`, `lfApplied`, `lf-data-version` and `lfDataVersion` over the whole tree found only tests. A waiter outside the page asks `pageReadiness` (`readings/presentation.ts`), and a widget already holds the page's presentation until it has drawn (`makeSeatLayer`). | A waiter outside the page that polled the stamps. It asks `pageReadiness` now, so it can't read a stamp too early.                                                                                                                | The checks; 26 Python browser tests that had read a stamp. By hand: a diff's data set, cleared and set again under an open page draws the same on `main` and here.                                                        | The next state answer, and the spoken news of this one, no longer wait for widgets to finish drawing new data. News could be spoken a moment before a slow widget shows it.                                                | `7da4a5068` |
| **Effect's HTTP client**, which every request went through and came back out of as the browser's own `Response`.                                                                                                               | `transport/{http,server-client,interaction-log}.ts`, `host/{state-feed,sample}.ts`, `records/{drafts,widget-loader}.ts`, `panel/{reader,page-status}.ts`, `document-root.ts`                                                                                                                                | 177 / 83       | 19 / 17             | No caller used its retries, status checks or decoding, and trace headers were switched off (`transport/http.ts` before the cut).                                                                                                                                                            | The runtime's services becoming layers (#9168), not a fault.                                                                                                                                                                      | The checks. By hand in Chromium and Firefox, against `main`: a comment sent with the connection dropped and one sent with the server stopped each arrive once in a second open tab; a pick in one tab shows in the other. | A request interrupted at an odd moment. `delivery.test.mjs` covers aborting before the answer and while the body arrives.                                                                                                  | `a6a3e7d22` |
| **Readings of a widget nothing asks for**: which members stand in it, its parent and ancestors, a second map of what the user did without the agent's reports, the server's list of ids for that map, and three unread fields. | `state/{semantic-application,clock}.ts`, `state/projection/model.ts`, `records/widget-descriptors.ts`, `records/pending/dispatch.ts`, `host/widget-seat.ts`, `domain.ts`, `contract.ts`, `server/serving/{served-page.ts,state.schema.json}`                                                                | 106 / 16       | 102 / 8             | `git grep` for `memberships`, `.ancestors`, `outputScope`, `inputProps`, `clockNow` and `.actions` over the tree, packages and stylesheets included. Widgets draw from their own props; an entry's `kind` says whether it is a report.                                                      | Widgets that drew their members from the shared reading. The last package to do so stopped in #7326.                                                                                                                              | The checks; the server's fold and served-page tests: 50 pass, and one can't open an IPv6 socket on this machine, as on `main`. Boards and options in the browser tests.                                                   | The served state has one field fewer, so a page opened before an update and answered after it reloads, as with any change to that state.                                                                                   | `9ad21930a` |
| **The side tables of the page's source index**: one map with three others hung off it, an untyped copy for each message, and a token proving who may drop one.                                                                 | `state/{page-source,widget-output}.ts`, and their readers in `readings/`, `records/` and `panel/` (only an import in `records/undo.ts`)                                                                                                                                                                     | 187 / 103      | 31 / 29             | Every reader now takes `SourceIndex`'s own field. One function sets and drops a message's index, in order.                                                                                                                                                                                  | The token: an older wording dropped after a newer one was set, when the two were done by separate callers (#8629). There is now one caller, which knows the wording that stands.                                                  | The checks: threads, revisions, code and documents, diffs, tabs, questions.                                                                                                                                               | A widget in a message reworded while its thread closes. Nothing covers exactly that moment.                                                                                                                                | `ce7289bbd` |
| **A second way to store what a widget remembers for the tab**: one key per entry with a key listing them, beside the plain one key.                                                                                            | `state/{tab-store,storage}.ts`                                                                                                                                                                                                                                                                              | 87 / 14        | 56 / 24             | One widget used it, the file editor, for unsaved words in two files at once.                                                                                                                                                                                                                | A keystroke in one file rewriting the other's words (#8217, whose message says the maintainer may reverse it). The cost comes back, a storage write of at most 256 KiB for each file with unsaved words; no words are lost by it. | The checks, and the file editor's newest tests with today's `main` merged in. By hand on both: words typed in two files, saving blocked, then a reload, and both come back.                                               | Typing with several very large unsaved files is slower. A tab open across the update reads what it kept in the old form as a value of the wrong shape, so words unsaved in a file editor at that moment may not come back. | `4aa8d31dc` |
| **A second set of functions for a picture's parts**, such as a chart's points: each wrapped one of the first set to drop parts the widget doesn't declare.                                                                     | `state/visual-parts.ts`, `readings/anchor-resolution.ts`, `annotations/{reactions,visual-actions}.ts`, `records/thread/messages.ts`, `check-api.ts`                                                                                                                                                         | 105 / 52       | 10 / 13             | The first set now reads the widget's declaration itself.                                                                                                                                                                                                                                    | Letting any package offer parts, where only the diagram did (#285); not a fault.                                                                                                                                                  | The checks. By hand in Chromium and Firefox, against `main`: a comment on a chart's square stands on the same part, Escape gives the chart focus, and after a reload its marker opens it.                                 | The list of a page's comments no longer sees a part the widget doesn't declare. No thread could stand on one.                                                                                                              | `f470c5b56` |

## Would change something a person or an author sees, so not made

- **Asking every quotation again after each change.** About 330 lines (`landingsOf`,
  `wordsBeside` and `regionsOf` in `readings/passages.ts`, `moved` in the quote search)
  work out which quotations a change could have moved. Without them a long page with many
  comments does work that grows with its size on every change.
- **Seating the keyboard hints more simply** (`seatHints`), about 150 lines. The letters
  would stand in different places, and sometimes over each other's targets.
- **The checks on what a widget contributes**, about 60 lines: unknown options and tones.
  A package author who misspells one would see nothing happen in place of a message.
- **Fewer landmarks for the reading place** (`readings/reading-place.ts`): lines in a
  code block and drawn pictures. A reload partway down a long one would land near the
  line rather than on it. Not counted.

## Tried and undone, or worked out and not made

- **The news stream's state machines** (`host/state-feed.ts`). Plain variables in their
  place took 86 lines (570 to 484) and passed the types. Undone, because the maintainer
  asked for the machines (#8023).
- **The limit on samples loading at once** (`host/sample.ts`): a simpler form saves about
  32 lines, under the bar.
- **The state of each widget in a message** (`units` in `state/thread/model.ts`), which
  nothing outside it reads. The list of ids is still needed to give work to its message,
  so 20 to 35 lines go, under the bar.
- **Three helpers only tests call** (`provideDocumentLayer`, `leafServices`, `agoAt`),
  about 56 lines. They would move to the tests, not go.

## Looked at and kept

- `readings/{reading-place,user-place,reading-regions,landing-scroll}.ts`: they look like
  four descriptions of one place. They are what to come back to after a reload, where the
  person is now, which box takes the reading keys, and how to travel; each has behaviour
  the maintainer chose behind it.
- `readings/target-paint-geometry.ts`: ten modules place or draw something with it, or build on it.
- `readings/passages.ts` and `readings/authored-tree.ts`: one walks the drawn page, the other
  the source as written. They differ wherever a widget draws its own words.
- `state/semantic-application.ts`, `state/projection/` and `host/state-application.ts`:
  not three folds. The first folds, the second holds its rules, the third installs the
  answer.
- `host/data.ts`: delivered data is kept apart from accepted data because it may only be
  drawn once the version it came with is in place.
- `transport/server-client.ts`: state arrives as patches, which keeps an answer small on a
  long page.
- `transport/traffic.ts`: the browser tests' harness and `leaf-dev bench` read it.
- `transport/interaction-log.ts`: the record read when a fault is reported.
- `transport/{notifications,errors}.ts`, `host/{since-seen,semantic-news}.ts`: one owner
  each, no overlap found.
- `transport/copy-control.ts`: `PresentCopy` and `WatchCopy` could be one, for 15 lines.
- `state/storage.ts`, cookies for the host: web storage belongs to one port, and each page is served on its own.
- `base/frame-visibility.ts`: a frame can't tell from inside whether it shows; the file says
  how reading it there fails in both engines.
- `host/{sample,sample-child}.ts`, arrival, height and destroy: public and documented for
  package authors.
- `host/widget-seat.ts`, its loading and failed views: every package widget passes
  through them.
- `USER_VIEW_RESTORE_CASES` and `chromeSharedClasses`: declared in the runtime on purpose,
  for the tests and the sheets to read.
- Activity's words, twice in `activity-words`, as text and as parts: about 20 lines.
