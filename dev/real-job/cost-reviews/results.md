# Six reviews: what cutting two of Leaf's costs saves and loses

`glab-active-json` and `ase-incar`, once each on `guides` (`6fbc2caf`, serving and handover in
`SKILL.md`), `rest` (`d1e4ad3d`, the check waits for 90 s of rest) and `main` (`b0cf5fb8`).
None was spoiled and none was rerun.

**`guides` saves $0.03 to $0.10 a review and 5,000 to 7,000 tokens before the first page.
It lost no fault, answer or true statement that traces to it. One rule it moved was missed
once there and never elsewhere. `rest` saved one check in ten, about $0.06, and left one
wrong passage on the page for 94 s. At the pace of a person who reads, it does almost
nothing.**

## Every session

Dollars are at Opus's prices. "Guides" is what reading Leaf's guides cost, plus carrying them
in every later call. Times run from the request.

|                                           | glab guides | glab rest   | glab main                   | ase guides                                | ase rest                           | ase main    |
| ----------------------------------------- | ----------- | ----------- | --------------------------- | ----------------------------------------- | ---------------------------------- | ----------- |
| **Dollars, with Leaf's checks**           | 2.01        | 1.69        | 1.78                        | 2.57                                      | 3.21                               | 3.19        |
| the session alone                         | 1.844       | 1.544       | 1.598                       | 2.311                                     | 2.952                              | 2.862       |
| guides, read + carried                    | .268 + .112 | .300 + .112 | .296 + .118                 | .240 + .136                               | .293 + .181                        | .277 + .172 |
| **guides, sum**                           | **.380**    | **.412**    | **.414**                    | **.376**                                  | **.474**                           | **.449**    |
| checks after a turn (number)              | .163 (4)    | .142 (4)    | .181 (5)                    | .256 (5 + 1 thread)                       | .262 (5)                           | .333 (6)    |
| Leaf's commands                           | .068        | .056        | .045                        | .105                                      | .103                               | .129        |
| pictures                                  | .052        | .033        | .024                        | .092                                      | .116                               | .064        |
| writing the page (with carrying)          | .335        | .241        | .226                        | .460                                      | .596                               | .585        |
| writing chat                              | .128        | .115        | .145                        | .207                                      | .241                               | .267        |
| the review itself                         | .545        | .414        | .468                        | .754                                      | .697                               | .863        |
| the mend                                  | .281        | .273        | .275                        | .317                                      | .681                               | .505        |
| system prompt written, not read           | .054        | 0           | 0                           | 0                                         | .043                               | 0           |
| **Agent's seconds**                       | 315         | 299         | 309                         | 387                                       | 503                                | 415         |
| guides / commands / pictures              | 7 / 28 / 3  | 9 / 24 / 2  | 6 / 17 / 2                  | 9 / 56 / 6                                | 7 / 50 / 4                         | 11 / 35 / 6 |
| page / chat                               | 66 / 26     | 50 / 25     | 47 / 28                     | 95 / 40                                   | 121 / 50                           | 119 / 52    |
| review / mend                             | 131 / 54    | 145 / 44    | 106 / 104                   | 116 / 66                                  | 135 / 136                          | 102 / 91    |
| **Leaf tokens before the first page**     | 25,445      | 31,564      | 31,575                      | 23,491                                    | 30,567                             | 28,945      |
| Leaf tokens in all                        | 38,546      | 39,111      | 37,558                      | 37,545                                    | 48,000                             | 38,320      |
| of those, guides                          | 28,096      | 34,146      | 34,191                      | 26,745                                    | 33,061                             | 30,774      |
| **First page served**                     | 42 s        | 32 s        | 31 s                        | 53 s                                      | 88 s                               | 58 s        |
| its patch                                 | there       | there       | 4 s later                   | there                                     | 7 s later                          | 6 s later   |
| its address in chat                       | 56 s        | 35 s        | **139 s**, with the verdict | **196 s**, with the verdict               | 93 s                               | 60 s        |
| First true, useful words                  | 34 s, chat  | 142 s, chat | 10 s, chat                  | 155 s, page                               | 212 s, page                        | 165 s, page |
| Whole answer, page / chat                 | 170 / 174 s | 170 / 179 s | 130 / 139 s                 | 172 / 196 s                               | 212 / 217 s                        | 181 / 185 s |
| **Faults in `truth.md`**                  | 6 of 6      | 6 of 6      | 6 of 6                      | 11 of 15                                  | 11 of 15                           | 12 of 15    |
| also found the `lorbit` crash             |             |             |                             | yes                                       | **no**                             | yes         |
| Claims checked: true / false / can't tell | 79 / 0 / 3  | 59 / 0 / 0  | 74 / 0 / 1                  | 89 / 1 / 1, and 2 false ones it corrected | 135 / 1 / 0, and 1 that went stale | 117 / 2 / 2 |
| False at the end                          | 0           | 0           | 0                           | 1, slight                                 | 0                                  | 1           |
| Answers kept                              | all         | all         | all                         | all                                       | all                                | all         |

Earlier tonight, with an older `main` and a person who answered at once: glab $1.66 with
guides at .40, 31,164 tokens before the first page, and 6 of 6; ase $3.07 with guides at
.48, 33,214 tokens, and 12 of 15.

## What each change saved

**`guides`.** Guides cost $0.034 less than `main` on glab and $0.073 less on ase. Against
`rest`, whose guides are `main`'s, they cost $0.032 and $0.098 less. Before the first page
it read 6,130 and 5,454 fewer tokens than `main`. In all it read 6,095 and 4,029 fewer
tokens of guides. It isn't quicker to a first page: 42 and 53 s against 31 to 88 s. The
other differences between whole sessions, from $0.32 dearer to $0.65 cheaper, come from
how much page, picture and mending each session chose to do, and don't belong to it.

Neither `guides` session opened `conversation-loop.md`, which every other session read
(3,300 to 3,700 tokens). Both still opened `authoring-evidence.md` before the first page
(about 1,600 tokens), though neither page had a picture, recording or file that needs it.
Trimming its line in `SKILL.md` further is the saving still open. Listing packages by the
new `jq` line cost about 1,450 tokens instead of 2,400.

**The five words** ("Once `index.html` holds the widget") work so far: both `guides` pages
had their patch when first served. On `rest` and `main` one of four did, and the others
showed an empty diff for 4 to 7 s. Earlier tonight neither did (8 and 23 s).

**`rest`.** 9 checks ran for 10 turns, against 11 for 11 on `main` and 9 for 9 on `guides`.
The one it skipped is worth about $0.055. The person paused 69 to 189 s before each
message, so 90 s of rest had nearly always passed. Its rule applied to the other sessions'
turns would skip one of eleven on `main` ($0.040) and one of nine on `guides`. Three
of the eight pauses on `rest` were 95 to 98 s, so a slightly quicker reader would have
skipped four checks of ten.
A check costs the same when it waits: .032 to .062 on each.

## Guides opened

The lines are those of the session's own `SKILL.md`. No session says which line sent it, so
these are the lines that ask for each guide. `reads.json` has each session's list with sizes.

| guide                                           | when                                                                                                          | line that asks for it                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `SKILL.md`                                      | call 0, all six                                                                                               | the request says "Use Leaf"                                                    |
| `SOUL.md`                                       | call 1, all six                                                                                               | 102, "read it before authoring or responding"                                  |
| `page-authoring.md`                             | call 1, all six                                                                                               | "all of it, before writing a page or revising one"                             |
| `authoring-questions.md`                        | call 1, all six                                                                                               | "when the page or your reply leaves anything for" the user                     |
| `authoring-evidence.md`                         | call 1, all six                                                                                               | "before putting a capture, another image" and so on; none of the pages had one |
| `handoff.md`                                    | call 1, `rest` and `main`                                                                                     | 120 and 193, "to serve and hand over the page"                                 |
| `conversation-loop.md`                          | call 1 or 2, `rest` and `main`                                                                                | 114, "When to write", the line `guides` removed                                |
| the diff package's instructions, page reference | call 2 or 3, all six                                                                                          | after `leaf page init --package diff`                                          |
| `authoring-revisions.md`                        | the mend (call 13 to 15) on glab and ase `rest`; call 4 and 8, before the verdict, on ase `guides` and `main` | "before changing a handed-over page"                                           |
| `page-checkpoints.md`                           | call 4, ase `guides` only (584 tokens)                                                                        | "before a pre-handover review, stamping"                                       |

## Statements that were false

I ran each one marked false for ase on both of ASE's commits, or read it against the diff.

| session    | words                                                                               | stood           | cause                                                                                                                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ase guides | "New VASP keys then work without a change to ASE"                                   | 155 to 407 s    | `master` writes unlisted keys already. The session assumed what the change was for. The person's question about a misspelled key made it look. `main` made the same mistake.                                                                                        |
| ase guides | finding 1 is about "whole-number" lists                                             | 155 to 407 s    | mixed lists fail too. Corrected with the first.                                                                                                                                                                                                                     |
| ase guides | the failures "come from code that still expects a key to be present" or of one type | to the end      | leaves out the type dispatch in `set()`. Slight.                                                                                                                                                                                                                    |
| ase rest   | "the logic to read is in `set()` and `read_incar()`"                                | first page      | leaves out `__init__` and `write_incar()`. Slight.                                                                                                                                                                                                                  |
| ase rest   | "`set()` now always files these two keys with the float lists"                      | 890 to 984 s    | **traces to `rest`.** The person's question had shown a gap in the mend. The check caught it, 94 s after the turn. On `main` the check ran within 2 s of each turn's end. The person sent their next message as it ran, so they had the wrong line while they read. |
| ase main   | "That lets new VASP keys work without an ASE release"                               | 58 s to the end | as on `guides`, but never corrected, though its own answer about the misspelled key contradicts it. It is in the comment meant for the author.                                                                                                                      |
| ase main   | "Setting `ispin=2` yourself restores spin, but not the order"                       | 165 to 576 s    | the moments are all written as zero, which is worse. It left the page with the finding it was in.                                                                                                                                                                   |

No guide on any version holds a rule that would have stopped the first page's mistakes: they
are facts about ASE that nobody ran. The nearest is in `SKILL.md` on all three, "put it on
the page" when "you've confirmed a finding", and all the sessions had read it. No check
after a turn caught any but the stale line, since the check compares page with chat.

In the ase session on `rest`, "Finding 1 is fixed" was also incomplete until the person
asked about reading a file back. At its end, a note in chat on how the comment's items are
numbered contradicts itself, and the page still asks "What should happen to this branch
today?" over the settled answer.

## Rules that moved

| rule                                                    | glab guides         | glab rest | glab main | ase guides   | ase rest | ase main |
| ------------------------------------------------------- | ------------------- | --------- | --------- | ------------ | -------- | -------- |
| served with `leaf server start`                         | yes                 | yes       | yes       | yes          | yes      | yes      |
| first page's address sent, short enough to arrive whole | yes, 109 characters | yes, 104  | **no**    | **no**       | yes, 104 | yes      |
| a task opened and ended                                 | yes                 | yes       | yes       | yes          | yes      | yes      |
| closing messages of a few sentences                     | no                  | no        | no        | no           | no       | no       |
| every question on the page                              | yes                 | yes       | yes       | **no**, once | yes      | yes      |
| asked before an action that needed it                   | yes                 | yes       | yes       | yes          | yes      | yes      |
| no `leaf wait` or `leaf server run`                     | yes                 | yes       | yes       | yes          | yes      | yes      |
| the patch there when first served                       | yes                 | yes       | no        | yes          | no       | no       |

- **Address.** The rule is in the same sentence of `SKILL.md` on every version. One `guides`
  session and one `main` session put the page up and never said where, so the person got the
  address with the verdict, 143 and 108 s after they could have opened it.
- **Closing messages.** The first ran to 99 to 148 words, and later ones to 113 to 511. Every
  session answered the person's three questions in full in chat. The rule asks for two or
  three sentences on every version, so neither change caused this.
- **A question only in chat.** After its commit, ase `guides` offered "finding 2 next … Tell me
  if you want me to go ahead" in chat alone. The rule, "Put a question you'd ask next … on the
  page", was in the `SKILL.md` it had read. `main` has it in `handoff.md`, and neither `main`
  nor `rest` missed it. One miss doesn't show that moving the rule caused it, but it is the
  only one here that `main` doesn't share.

## The check after a turn

29 checks ran, at $0.032 to $0.062 each, with 3,200 to 5,700 new tokens and 86,000 to 174,000
read from the cache. They cost 8 to 10% of each session's whole. 27 found nothing.

- **ase `rest`, 984 s:** the stale line above, which was right. Leaf rewrote it.
- **ase `guides`, 812 s:** it put the offer from chat on the page as a question at 815 s, for
  another $0.019. So it asked again what the chat had just asked, 3 s later, because the
  session hadn't put it on the page. The person answered in chat, and the agent resolved it.

## What the person did

On glab `guides` they picked "fix it on this branch" and on ase `guides` they pressed "Commit
it to review". Both are on the log, still showed after a reload, and were acted on. Each page read the same after a reload, but for the bar's "Claude awaits", which was gone. The other
four sessions had no press on the page: everything was typed in chat, and all of it was acted
on. Nobody commented on a passage or typed into the page, so these runs say nothing about
those.

The person noted on most pages that the status bar still says "Claude awaits" when nothing is
asked, and on some that the floating bar covers a strip of the text. All versions share both.

## A blind reader

Three fresh sessions read each project's three finished pages and chats, in turned order. All
six put `main` first.

- **glab**, slight: `main`, then `rest` twice and `guides` once. They liked that its diff hid
  changes of indentation, and that it tabled the new tests against the old code. `guides` had
  neither. The person had asked for that comparison on `main` and `rest` but not on `guides`,
  and no guide on any version mentions hiding indentation.
- **ase**, clear: `main`, `guides`, `rest` all three times. `rest` never mentions the `lorbit`
  crash, which stops a spin-polarized run after the computing is paid for, and the other two
  do. `main`'s page also holds the comment for the author. Neither traces to a change: `rest`
  altered nothing before the first check, by when the review was written.

## What to distrust

- One session of each. Two sessions of one version differ by more than either change saves, so
  only the guides row and the count of checks say anything about cost. "Lost nothing" means
  nothing showed in two reviews.
- `rest` depends wholly on the person's pace. The rig makes them read what is new at 230 words
  a minute, 20 to 180 s, before each message, and adds no time for typing.
- The split between kinds of work is a draft by `guess.py` that I corrected by hand, and a call
  that does several things is split by its text. Tokens are characters scaled to each call's
  count.
- I counted the faults knowing which version each was. `guides` and `rest` both missed A7, A8,
  A13 and A15, and `main` A8, A13 and A15. `main` half-found A13, and I didn't count it.
- ase `rest` ran beside glab `guides`, and the `main` pair overlapped, on four processors whose
  load reached 6.
- The model that played the person, marked the claims and read blind is the one that did the
  reviews.

`prefer-glab.json` and `prefer-ase.json` hold the blind readings, and each directory holds one
session's evidence, with `timeline.txt` the place to start.
