# The store of unsent words

`browser/runtime/records/drafts.ts` rebuilt on atoms. This is the report on that change.
The refused send, its second half, is reported apart.

## Design

This document's copy of each draft is an atom, and what it is sending is another. Both
live as long as the document. Every reading is derived from them, and an edit, a send or a
settlement only sets one. The `Drafts` Layer follows both: a draft whose generation
changed is written to the server, and a new send has the browser keep its words. Two
copies of one draft meet only in `adopt`, which joins them with a plain function,
`bothCopies`.

The brief asked for one atom for all the copies. With it, every question on a page read
its drafts again at each letter, and `leaf-dev bench` put that newly over its limit. An
atom for each draft gives the growth `main` has.

## Commits

| Commit     | What it does                                                           |
| ---------- | ---------------------------------------------------------------------- |
| 3a03158fde | holds the words in atoms the Layer follows                             |
| a2c1dfed5c | cuts three conditions                                                  |
| ae8ee6c685 | has the page's news retry lost writes and tell of unsent words         |
| e26f09aefc | takes `readDrafts` off the service                                     |
| 8f5e428631 | tests that typing in one draft sends no other draft's lost write again |
| d564234b81 | gives each draft's copy an atom of its own                             |
| b266d7248f | leaves a widget's words with it over a reload (case 2)                 |
| b15a64acf8 | says so with the "Draft kept" notice Leaf already had                  |

## Lines

Against `main` at 0c25fbd871, merges left out:

|                                            | in  | out |
| ------------------------------------------ | --- | --- |
| `drafts.ts` and `draft-resume.ts`          | 402 | 593 |
| the same, without comments and blank lines | 292 | 363 |
| instructions (`extending-leaf.md`)         | 3   | 0   |
| tests and their fixture                    | 445 | 9   |
| generated files                            | 403 | 595 |

## The mended cases

Each case has a test, and every one of those tests passes. "Kept" means that the condition
is still in the code because a person would lose something without it.

| Change                 | What it added                                                                           | Now                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| #10661, #10823         | leaving asks first over an unanswered gesture or words no write carries                 | kept                                                                                              |
| #10950                 | Resume writing drops a place whose draft holds no words                                 | kept                                                                                              |
| #11014                 | the browser keeps unsent words, takes them in at the next opening and says so           | kept; `tellUnsent` had a twin, now one function; clearing a withdrawn thread's writing place went |
| #11049                 | an answer from another delivery still says that words landed                            | kept                                                                                              |
| #11076                 | a passage's own words alone are no draft                                                | kept                                                                                              |
| #11090                 | a page going, or not yet heard from its store, also keeps saved words                   | kept                                                                                              |
| #11114                 | a send has the browser keep its words                                                   | gone as a call: the Layer follows the send                                                        |
| #11142, #11265         | the "Not sent" notice stands only while the words do                                    | kept                                                                                              |
| #11217                 | Drafts lists a widget's words only while the widget is absent                           | kept, as a derived reading                                                                        |
| #11405                 | a verb with units keeps a draft for each                                                | kept                                                                                              |
| #11608                 | a write names this document's own unanswered writes                                     | kept                                                                                              |
| #11770                 | the words of a message written on from, still unanswered, are kept                      | kept                                                                                              |
| #11777, #11787, #11827 | attempts named by browser; the words still waiting, for checks; an action's own attempt | kept                                                                                              |
| #12030                 | words that met another device's stand apart from a send                                 | kept                                                                                              |
| #12047, #12177         | two payloads are joined field by field                                                  | kept                                                                                              |
| #12048                 | two copies of the words are joined by paragraph                                         | kept, as the maintainer chose                                                                     |
| #12070                 | a hidden page keeps its words                                                           | kept                                                                                              |
| #12079                 | Resume writing goes to the newest place still standing                                  | kept                                                                                              |
| #12093                 | settling a draft passes the errors over it                                              | kept                                                                                              |
| #12111                 | a reading equal to the last one tells nobody                                            | kept, and now covers every reading; the comparison by hand went                                   |
| #12194                 | the notice names the draft it is about                                                  | kept                                                                                              |
| #12207                 | the server refuses only the generations a write names                                   | kept: `writtenOver` is the one place that names them                                              |

These went altogether: `PublishingMap`, `publish`, `listing` and `listDraft`, the written
readings and the comparisons that kept them in step; `writeDraft` and `keepUnsent` on the
service, the lookups for them and both callbacks; the two rules that carried `ahead` from
one reading to the next, now one check of its attempt; the checks in `adopt` for a record
already settled; the check of a page draft's text that the list already makes; the rule for
a reading that holds this document's own write; the comparison of a replaced store's copy;
the opening of a retired thread; the flush and notice after every single answer; and
`readDrafts`.

Kept after trying to cut them, with what a person would lose: `putAway` (sent words would
come back), `takesNewReply` (a reply's words), `writtenOver` leaving out what is being sent
(a sent message's words), and a second reading where news outran the first (another
device's words, until the next news).

## The three cases

1. **#12207.** The rule and its tests are kept. They pass in Chromium, Firefox and WebKit,
   and history 800967, which lost such an answer before that change, is among the
   histories below.
2. **A widget's words after a reload.** The brief's single rule stranded words:
   `lf-options` with `closed` still stands with its verb but draws no field. So the rule is
   #12219's. A reload moves nothing from a widget that still stands with its verb and says
   "Draft kept", with Resume writing as its press. That press moves the words to the
   page's comment box where no box takes them. Pressed before the widget has drawn, it can
   only say "Draft kept" again, and it works once the widget is there. Words of a widget or verb that a version dropped still move on
   the reload. Its `pagePresented` half stays, because the test "resume writing pressed
   before the widget has drawn leaves its words there" fails without it. A new test closes
   a question over a half-typed answer.
3. **Two copies of the same words** are joined by paragraph, in `adopt` alone.

## The three to try

- **(a) A file editor's old field.** Not mended, the same as on `main`. A settled copy that
  meets a newer write isn't joined field by field.
- **(b) A second closed tab's words.** Not mended by design. Both tabs' words came back at
  the next opening in 12 of 12 tries on each side, four in each engine, and one earlier try
  on `main` missed one. It depends on which write the server hears first.
- **(c) A file editor taken off the page while its save is on its way.** Not run. The
  letters are held by the widget (`lf-file-editor.ts`), so this store never has them.

## Two questions

- `setSending` needed no `Atom.batch` of its own. It is gone.
- Following each draft's own atom would take more lines than the map: each new draft needs
  its own subscription, the last generation it saw and an end. The map stays.

A send marked `apart` by its own answer: three orders of the answer, a reading and later
typing didn't produce it, on `main` or here, and #12238 changed what the test expects. No
condition was added.

## Mixed histories

300 histories on each side, seeds 800700 to 800999, played one side after the other: the
branch at 038513d16c with case 2 on top, and `main` at 44ebbaf2d. Two went wrong on the
branch and three on `main`. Each was then played five times on both sides. 800967 held on
both.

| Seed   | `main`                                                                  | Branch                        | Played again: held on `main`, on the branch | Why                                                                                                                                                                                                    |
| ------ | ----------------------------------------------------------------------- | ----------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 800766 | a sent reply still in a box as unsent, joined to another device's words | held                          | 5 of 5, 5 of 5                              | a race that five tries didn't show again, so not traced                                                                                                                                                |
| 800791 | held                                                                    | words sent to the wrong place | 5 of 5, 5 of 5                              | the player misread it: "r12.ally w1" is the half-typed start of w12, which another device had joined to its own words, and the player took it for w1. The rule that joins by paragraph is `main`'s too |
| 800807 | words lost                                                              | held                          | 4 of 5, 5 of 5                              | the player misread it: the box holds the words, run together ("r11.ally w112.ally w12") as another device's words came in under the caret                                                              |
| 800812 | words lost                                                              | held                          | 0 of 5, 0 of 5                              | a fault of the letter widget that both sides have, told below                                                                                                                                          |
| 800954 | held                                                                    | a playground's setting lost   | not finished, 5 of 5                        | the setting was never sent, and its tab ended with no signal. The playground keeps such settings in its tab, not in this store                                                                         |

### What becomes of the three `main` lost, and the two the branch lost

- **800766 stays.** The other device took in the saved half of a reply, joined its own words
  to it and saved the result, just as this device sent the reply. `adopt` then takes that
  joined copy whole while the send is out, since it can't tell which of its paragraphs went.
  The person sees the reply sent, and a box still holding it beside the other device's
  words. This is read from the log and the code, as no replay showed it again.
- **800807 loses nothing, on either side.** The words of the other device came into the box
  as the person typed there, so two marks ran together and the player didn't know them.
  Every letter is in the box, though the two sentences are mixed. `bothWords` joins as
  `main` does.
- **800812 stayed when this was written; #12305 has since mended it.** One device types on in a letter
  while the other saves the same draft and undoes that save. The first device's editor then
  closes without its save, with nothing said, and the letter shows the text that stands.
  The words are in the draft, where Resume writing reaches them, but as words an undo gave
  back, which the letter's Edit doesn't open on (`unsentEdit`, `lf-draft.ts`). Typing after
  Edit writes over them. The fix belongs in `lf-draft`, so none is added here.
- **800791 loses nothing.** See the table.
- **800954 isn't the store's.** The setting was kept in the tab (`Kept`), and the tab was
  killed.

## Tests and checks

| What ran                                                                                | On         | Result                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| runtime suite                                                                           | b266d7248f | 2209 passed                                                                                                                                                                            |
| `drafts`, `outbox`, `folded-field`, `render-drafts`, `application-boundary` in Chromium | b266d7248f | 633 passed, 5 skipped, 1 failed                                                                                                                                                        |
| `folded-field` in Chromium, Firefox and WebKit                                          | b15a64acf8 | 29 passed, 1 skipped                                                                                                                                                                   |
| all the brief's browser tests in Chromium                                               | d564234b81 | 1879 passed, 12 skipped                                                                                                                                                                |
| the same in Firefox                                                                     | d564234b81 | 2 failed: `margin/card-placement.spec.ts:1235`, which fails on `main` too, and `widgets/playgrounds.spec.ts:4514`, which passed 50 of 50 when run again and also failed once on `main` |
| `drafts`, `outbox`, `application-boundary`, `thread-view` in WebKit                     | d564234b81 | 602 passed, 17 skipped, 17 failed, the same 17 as on `main`                                                                                                                            |
| `effect-census --check`, types                                                          | b15a64acf8 | clean                                                                                                                                                                                  |
| bench of `threads` and `asks` at 16, 32 and 64                                          | d564234b81 | nothing newly over its limit                                                                                                                                                           |

The Chromium failure, `drafts/anchored-comment-box.spec.ts:544` (another-passage), came
while histories were also running: one undo took back one word rather than two. Run
20 times more in both its forms, it passed 40 of 40 on the branch and 38 of 40 on `main`.

`threads` and `widgets` ran in WebKit only where a test asks for it (114 passed). Firefox
and WebKit ran again after d564234b81 only for `folded-field` here; the report on the refused
send gives them for the head.

## What a person sees differently

- After a reload, half-typed words stay in a widget that still stands, and the page says
  "Draft kept" and offers Resume writing. Before, they moved to the page's comment box.
- "Not sent. Kept as a draft" comes with the news of the write rather than with its answer,
  a moment later.
- Where another tab's reply under a withdrawn comment survives this tab's discard while the
  user types on, that reply can come back beside the new words.

## For the maintainer to weigh

- One atom for each draft, in place of the one atom the brief named.
- The rule for case 2 above.
