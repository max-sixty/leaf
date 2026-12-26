# `half` on the two reviews

`half` (`720cda155a`) cuts what is read before the first page to about half of `main`'s
(`b0cf5fb8`). It played `glab-active-json` twice and `ase-incar` once. `main` played
`glab-active-json` a second time. The `main` and `guides` (`6fbc2caf`) columns without a
number are the sessions in `results.md`. Same person, same pace. None was spoiled and none
was rerun.

**`half` saves $0.07 to $0.16 of guides a review and about 10,000 tokens before the first
page. It lost no fault, and no pick, answer or edit. No false statement traces to a sentence
that went. One of its three sessions asked a question in chat alone and left an outdated
page up for 165 s. `main` hasn't done that in three. The rule it missed is still in `half`'s
`SKILL.md`, which it had read.**

## Every session

Dollars are at Opus's prices. Times run from the request.

|                                                 | glab main                   | glab main 2 | glab guides | glab half   | glab half 2          | ase main    | ase guides                  | ase half    |
| ----------------------------------------------- | --------------------------- | ----------- | ----------- | ----------- | -------------------- | ----------- | --------------------------- | ----------- |
| **Dollars, with Leaf's checks**                 | 1.78                        | 1.94        | 2.01        | 1.52        | 2.46                 | 3.19        | 2.57                        | 2.73        |
| the session alone                               | 1.598                       | 1.737       | 1.844       | 1.380       | 2.143                | 2.862       | 2.311                       | 2.483       |
| guides, read + carried                          | .296 + .118                 | .289 + .154 | .268 + .112 | .193 + .069 | .239 + .136          | .277 + .172 | .240 + .136                 | .196 + .094 |
| **guides, sum**                                 | **.414**                    | **.443**    | **.380**    | **.262**    | **.375**             | **.449**    | **.376**                    | **.290**    |
| calls it was carried through                    | 21                          | 26          | 23          | 19          | 30                   | 31          | 28                          | 25          |
| checks after a turn (number)                    | .181 (5)                    | .206 (5)    | .163 (4)    | .135 (4)    | .316 (6 + 2 threads) | .333 (6)    | .256 (5 + 1 thread)         | .247 (5)    |
| Leaf's commands                                 | .045                        | .080        | .068        | .048        | .104                 | .129        | .105                        | .069        |
| pictures                                        | .024                        | .074        | .052        | .017        | .055                 | .064        | .092                        | .018        |
| writing the page (with carrying)                | .226                        | .318        | .335        | .296        | .371                 | .585        | .460                        | .551        |
| writing chat                                    | .145                        | .124        | .128        | .104        | .204                 | .267        | .207                        | .188        |
| the review itself                               | .468                        | .382        | .545        | .408        | .539                 | .863        | .754                        | .678        |
| the mend                                        | .275                        | .316        | .281        | .207        | .496                 | .505        | .317                        | .652        |
| system prompt written, not read                 | 0                           | 0           | .054        | .038        | 0                    | 0           | 0                           | .038        |
| **Agent's seconds**                             | 309                         | 256         | 315         | 257         | 376                  | 415         | 387                         | 402         |
| guides / commands / pictures                    | 6 / 17 / 2                  | 6 / 28 / 4  | 7 / 28 / 3  | 5 / 13 / 1  | 8 / 29 / 5           | 11 / 35 / 6 | 9 / 56 / 6                  | 6 / 19 / 1  |
| page / chat                                     | 47 / 28                     | 65 / 24     | 66 / 26     | 62 / 22     | 72 / 42              | 119 / 52    | 95 / 40                     | 118 / 37    |
| review / mend                                   | 106 / 104                   | 65 / 66     | 131 / 54    | 54 / 100    | 138 / 82             | 102 / 91    | 116 / 66                    | 96 / 124    |
| **Leaf tokens before the first page**           | 31,575                      | 33,421      | 25,445      | 21,316      | 22,307               | 28,945      | 23,491                      | 19,317      |
| Leaf tokens in all                              | 37,558                      | 45,369      | 38,546      | 24,618      | 38,259               | 38,320      | 37,545                      | 26,579      |
| of those, guides                                | 34,191                      | 32,876      | 28,096      | 21,273      | 26,429               | 30,774      | 26,745                      | 21,781      |
| **First page served**                           | 31 s                        | 28 s        | 42 s        | 42 s        | 33 s                 | 58 s        | 53 s                        | 66 s        |
| its patch                                       | 4 s later                   | there       | there       | there       | there                | 6 s later   | there                       | there       |
| its address in chat                             | **139 s**, with the verdict | 30 s        | 56 s        | 44 s        | 42 s                 | 60 s        | **196 s**, with the verdict | 69 s        |
| First true, useful words, all in chat but ase's | 10 s                        | 7 s         | 34 s        | 8 s         | 9 s                  | 165 s       | 155 s                       | 157 s       |
| Whole answer, page / chat                       | 130 / 139 s                 | 104 / 122 s | 170 / 174 s | 82 / 93 s   | 84 / 100 s           | 181 / 185 s | 172 / 196 s                 | 174 / 177 s |
| **Faults in `truth.md`**                        | 6 of 6                      | 6 of 6      | 6 of 6      | 6 of 6      | 6 of 6               | 12 of 15    | 11 of 15                    | 13 of 15    |
| also found the `lorbit` crash                   |                             |             |             |             |                      | yes         | yes                         | yes         |
| Claims checked: true / false / can't tell       | 74 / 0 / 1                  | 63 / 0 / 1  | 79 / 0 / 3  | 73 / 1 / 0  | 74 / 0 / 9           | 117 / 2 / 2 | 89 / 1 / 1                  | 88 / 1 / 6  |
| False at the end, by my count (table below)     | 0                           | 0           | 0           | 1, slight   | 1                    | 1           | 1, slight                   | 2           |
| Answers kept                                    | all                         | all         | all         | all         | all                  | all         | all                         | all         |

## Does the guides row hold

Against `main`, yes. Over the four glab sessions the row is .262 and .375 on `half` against
.414 and .443 on `main`. On ase it is .290 against .449. No `half` session reaches a `main`
one, and the tokens before the first page never come near each other (19,317 to 22,307
against 28,945 to 33,421). Reading costs .193 to .239 against .277 to .296 (`rest`, with
`main`'s guides, .293 and .300), and carrying .0036 to .0045 a call against .0055 to .0059.
Over 25 calls that is about $0.14.

Against `guides`, two of three. The second glab session's .375 is level with .380. It ran for
30 calls, and it read `threads.md` (4,143 tokens, about $0.07 with carrying) to answer a
thread that Leaf's check had opened, for the question it asked only in chat.

The whole review doesn't show the saving. Second plays of the same change differ by $0.16 on
`main` and $0.94 on `half`, whose dearer session read 114 releases of glab to answer the
person's own question.

## Guides opened by `half`

| guide                                                                      | when                                                                           | line of `half`'s `SKILL.md` that asks for it                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `SKILL.md`                                                                 | call 0, all three                                                              | the request says "Use Leaf"                                                     |
| `SOUL.md`, `page-authoring.md`, `authoring-questions.md`, the package list | call 1, all three                                                              | as on `main`                                                                    |
| `authoring-revisions.md`                                                   | call 1 on both glab, call 10 on ase, before revising after the three questions | "before changing a handed-over page"                                            |
| the diff package's instructions, page reference                            | call 2, all three                                                              | after `leaf page init --package diff`                                           |
| `conversation-loop.md` (3,397)                                             | call 3, glab `half` only                                                       | "work that runs past the turn has several steps". This one ran within its turn. |
| `threads.md` (4,143)                                                       | call 14, glab `half` 2 only                                                    | "before … resolving a thread"                                                   |

None opened `authoring-evidence.md`, which all six earlier sessions did, or
`authoring-comparisons.md`. No page suffered for either. Two sessions loaded their
patch with the new `--contract unified-diff`, both just after saving the page, so nobody
tried it on a page not yet saved. The third wrote its patch into the page.

## Statements that were false

| session                                                                                      | words                                                               | stood                                               | cause, and whether a rule of `main`'s would have stopped it                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ase half                                                                                     | "New VASP tags would then need no change in ASE"                    | 157 s to the end, and in the comment for the author | `master` writes unlisted tags already, as its own answer at 395 s says. `main` and `guides` made the same mistake. No rule.                                                                                                       |
| ase half                                                                                     | the two tags "are always stored with the float lists"               | the mend to the end                                 | true through `set()`. I read an INCAR with whole-number `M_CONSTR` on the mended code and it is still stored with the integers. No rule.                                                                                          |
| ase half                                                                                     | without the edit "the test fails for lists, tuples and arrays"      | 157 to 599 s                                        | the test never uses that setting. It corrected this itself. No rule.                                                                                                                                                              |
| glab half                                                                                    | "The new tests fail on both main and the old branch commit"         | one line in chat, mid-turn                          | three of the six do on the old commit. The page and the closing message had it right.                                                                                                                                             |
| glab half                                                                                    | the six new tests "compare every JSON field and type"               | the mend to the end                                 | the three for no active token check for `[]`. Slight.                                                                                                                                                                             |
| glab half                                                                                    | scripts would break "mostly without an error"                       | 82 to 304 s                                         | it rested on five `jq` filters of its own. The person asked, and it corrected page and chat. The rule, to show what a claim rests on, is in both versions.                                                                        |
| glab half 2                                                                                  | scripts "break at the next release"                                 | 84 to 561 s on the page; chat took it back at 397 s | it took a `main` from February for the current release. The change had shipped in v1.84.0. glab `half` wrote the same and never found out. `main` made no claim about releases. No rule on either says to check what has shipped. |
| glab half 2                                                                                  | "`jq 'select(.active)'` would have got nothing back, with no error" | in the comment for the author                       | I ran it: `jq` stops with an error on an array. Its page had the right filter, `.[] \| select(.active)`. No rule.                                                                                                                 |
| The marker missed most of these: "claims checked" counts its marks, and this table adds what |
| the session, the person, a blind reader or I found. The nine it couldn't tell in glab `half` |
| 2 are mostly about glab's releases. I checked the count (114), the dates and five versions'  |
| source, and they hold.                                                                       |

The false statements are facts nobody ran. I looked in `main`'s guides for a sentence that |
| would have stopped any of them and found none that `half` lacks. |

## Answers kept

No `half` session had a pick, a tick or a comment on its page: the person typed everything in
chat, and all of it was acted on. glab `main` 2 had one pick ("Fix it on this branch first").
It is on the log, showed after a reload, and work began 21 s later. So the runs say little
about a pick or typed words on `half`. Every page read the same after a reload, but for the
bar's "Claude awaits".

## Rules

| rule                                                    | glab main | glab main 2 | glab guides | glab half | glab half 2  | ase main | ase guides   | ase half |
| ------------------------------------------------------- | --------- | ----------- | ----------- | --------- | ------------ | -------- | ------------ | -------- |
| served with `leaf server start`                         | yes       | yes         | yes         | yes       | yes          | yes      | yes          | yes      |
| first page's address sent, short enough to arrive whole | **no**    | yes         | yes         | yes       | yes          | yes      | **no**       | yes      |
| a task opened and ended                                 | yes       | yes         | yes         | yes       | yes          | yes      | yes          | yes      |
| closing messages of a few sentences                     | no        | no          | no          | no        | no           | no       | no           | no       |
| every question on the page                              | yes       | yes         | yes         | yes       | **no**, once | yes      | **no**, once | yes      |
| asked before an action that needed it                   | yes       | yes         | yes         | yes       | yes          | yes      | yes          | yes      |
| no `leaf wait` or `leaf server run`                     | yes       | yes         | yes         | yes       | yes          | yes      | yes          | yes      |
| the patch there when first served                       | no        | yes         | yes         | yes       | yes          | no       | yes          | yes      |

- **A question only in chat, and the page left wrong.** At 397 s glab `half` 2 wrote "don't
  pick from the page yet. Its options … are out of date", asked "Which of those is it?" in
  chat, and said it would correct the page once told. The person had just written "Don't
  change anything yet", which may be why. "Put a question you'd ask next … on the page" and
  "keep the page current" are both in the `SKILL.md` it had read, word for word as on `main`.
  Leaf's check put the question on the page at 410 s.
- That rule has now been missed in two of the five sessions whose serving and handover rules
  are in `SKILL.md` (`guides` and `half`), and in none of the five that read `handoff.md`
  (`main` and `rest`). Both misses came late in a session. Two in five is weak evidence, but
  it is the one pattern here that points at the cut.
- **The patch a review was read on.** ase `half` loaded the mended patch into `review-patch`,
  the source the person had read. The rule against it is in `authoring-evidence.md`, which
  `half` tells a review it doesn't need. ase `main` had read that guide and did the same.
  Nobody had commented on the patch, so nothing was lost.
- **Closing messages** ran to 105 to 142 words at the verdict and 175 to 689 later, on `half`
  as on `main` (122, then 112 to 324).

## Pages plainly worse

None. Each `half` page has its own stylesheet, its evidence in or right under the question, a
result or cost in each option, and an id on every section, table and option. ase `half`'s
page runs to 34,000 pixels in the person's window, because its whole patch stands open there.
The author added `collapsed` after the person had opened the page, and Leaf keeps an open diff
open. A reload closes it (7,560 pixels). ase `main`'s author did the same, but that person
happened to reload. It is Leaf's, on every version.

## The check after a turn

20 checks ran in these four sessions. Each `half` one cost $0.029 to $0.062, as on `main`.

- glab `half`, four, and ase `half`, five: found nothing.
- glab `half` 2, six: two found something. At 405 s, the question above, asked again on the
  page 13 s after the chat, for $0.080 with its thread. The person answered in chat. At
  1,011 s, "Merge review into main?", for $0.080, though the chat had said nothing on the page
  was waiting. The person was about to say so anyway.
- glab `main` 2, five: at 495 s, three passages of the page gone stale with the mend, all
  right. Leaf rewrote them.

## A blind reader

- **glab**, five readers, five sessions: `half` 2 first in all five, and `main` 2 second in
  all five. `half` came last twice, fourth once and third twice, and `guides` last three
  times. They put `half` 2 first because it found that the change had already shipped, which
  the person's own question brought out. They marked `half` down for not explaining the one
  failing test, and for saying only in its last comment that no test pins the format without
  `--active`.
- **ase**, slight, three readers: `main` first in all three, `half` last in two and second in
  one. They liked `main`'s comment for the author standing on the page, with one-line
  reproductions, and disliked `half`'s open patch and long comment. No guide on any version
  asks for either. Only one of the three final pages has that comment, and no glab page does.

## What to distrust

- Two sessions of `half` on glab and one on ase. "Lost nothing" means nothing showed in three
  reviews, both of code. None had a picture, options to compare by eye, or work that ran for
  long, which is where most of the sentences in `half-guides-read.md` would matter.
- The model that played the person, marked the claims and read blind is the one that did the
  reviews. I counted faults knowing which version each was.
- The person's questions differ between plays, and they drove the largest differences: the
  releases in glab `half` 2, and restarting from a file in ase `half`.
- The split between kinds of work is a draft by `guess.py`. Tokens are characters scaled to
  each call's count.
- ase `half` ran beside glab `half` and then glab `main` 2, on four processors.

`half-guides-read.md` lists what `half` no longer tells an author. `prefer-glab-half.json` and
`prefer-ase-half.json` hold the blind readings.
