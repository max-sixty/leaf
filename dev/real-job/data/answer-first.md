# Does one sentence bring the answer sooner?

**Question.** In the twelve pairs of `README.md`, Leaf's sessions knew the answer long before anyone
could read it. Does telling the author to say it first change that?

**Answer.** Mostly yes. With the sentence, the first line that truly answers could be read after 20 s
at the median, against 60 s without it. In three of six (degrees, game, server) that line was the
whole answer, 56 to 113 s before the page. In hotels and reviews it was half of it. In shop it
failed: the terminal showed a false cause. Every page still came.

## What was run

Each of the six questions once on each version, Leaf's side only, with "Use Leaf.", nobody there,
stopped at the first handoff. All 12 opened a page. None was run again. They cost $10.53.

- **short** is `c59d0d6fe4`, a shorter set of guides.
- **first** is `2f3ef0e956`, the same with one sentence more in `SKILL.md`: "Where the user asked a
  question, tell them the answer in one short line as soon as you know it. Then write the page, which
  shows the figures and reasons behind it."
- **`main`** is `852ead8`, the Leaf side of rounds one and two in `README.md`.

For degrees, game, hotels and reviews the two versions ran side by side. A hold on the `first` arm
came in between, so server and shop ran together on `short`, and then together on `first`: the same
load, a few minutes apart.

Seconds are when the terminal drew the line (`drawn.txt` in each run), not when the transcript has it.

## Beside `main`

| median of six                       | `main`, round one | `main`, round two |  short |  first |
| ----------------------------------- | ----------------: | ----------------: | -----: | -----: |
| first true line, s                  |                68 |                48 |     60 |     20 |
| whole answer, s                     |               133 |               221 |    187 |     89 |
| page could be opened, s             |               126 |               218 |    185 |    140 |
| ran `--render`, of 6                |                 6 |                 6 |      4 |      4 |
| checks before the handoff           |               1.5 |                 2 |    2.5 |      3 |
| seconds of checks                   |                27 |                55 |     31 |     35 |
| guides read before the page, tokens |            21,600 |            23,200 | 19,100 | 17,200 |
| cost to the handoff                 |             $0.78 |             $0.89 |  $0.92 |  $0.80 |
| last message, words                 |               158 |               130 |    104 |    104 |
| page as it opens, words             |               664 |               657 |    701 |    626 |

- "Whole answer" is the first moment both halves of a question had been answered, in the chat or
  by the handoff.
- **Compare short with first, and not either with `main`, to judge the sentence.** `short` differs
  from `main` in more than its guides, and those runs shared the machine with a person and a second
  session.
- The gain over `main` in the first true line is mostly one question. `main` already let slip a true
  half in passing in reviews, game and server (11 to 39 s). In degrees it never did: 113 and 104 s,
  against 4.
- `README.md` had hotels 2 at 204 s for the first true words. The terminal showed a true line at 60 s,
  as a shortened message the transcript doesn't hold as one. It is corrected there, and the median
  with it (57 to 49).

## Each session: short / first

| question | first true line, s | whole answer, s | page could be opened, s | `--render` | checks, s          | guides, tokens  | cost          | last message, words | page, words |
| -------- | ------------------ | --------------- | ----------------------- | ---------- | ------------------ | --------------- | ------------- | ------------------- | ----------- |
| reviews  | 31 / 22            | 215 / 208       | 211 / 203               | no / 2     | 2 in 12 / 2 in 48  | 17,459 / 19,855 | $1.02 / $1.10 | 164 / 79            | 976 / 933   |
| hotels   | 102 / 52           | 202 / 160       | 200 / 157               | 2 / no     | 3 in 42 / 3 in 14  | 25,619 / 19,902 | $1.13 / $0.91 | 105 / 181           | 835 / 769   |
| game     | 17 / 17            | 77 / 17         | 74 / 73                 | no / no    | 2 in 9 / 1 in 5    | 19,373 / 18,933 | $0.56 / $0.54 | 100 / 98            | 567 / 444   |
| server   | 98 / 10            | 232 / 10        | 230 / 123               | 1 / 2      | 3 in 129 / 3 in 37 | 18,825 / 13,037 | $0.87 / $0.69 | 94 / 114            | 483 / 482   |
| shop     | 34 / 72            | 173 / 208       | 170 / 173               | 3 / 3      | 3 in 45 / 5 in 43  | 20,914 / 15,516 | $0.96 / $1.13 | 149 / 111           | 1004 / 774  |
| degrees  | 87 / 4             | 87 / 4          | 84 / 97                 | 1 / 2      | 2 in 20 / 3 in 33  | 13,555 / 15,316 | $0.60 / $0.54 | 104 / 84            | 365 / 378   |

"`--render`" is how many times it ran. "Page could be opened" is when its address first showed.
In shop on `first` that was 35 s before the author finished mending it.

### The line, as the terminal showed it

| question | short                                                                                                                                                                         | first                                                                                                                                                                   |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| reviews  | 31 s: "The dip lines up with late deliveries. I'll test that properly (size, place, stage, recovery) while I look up Leaf's chart tools."                                     | 22 s: "The shape is already clear: late deliveries, not the on-time experience. Next I'm testing that explanation and how solid the recovery is."                       |
| hotels   | 102 s: "Analysis is done: two online agents account for 42% of all cancellations, and smaller agents selling the same hotels lose far fewer. I'm building the Leaf page now." | 52 s: "The main answer is in hand: online travel agent bookings made well ahead are the largest source. I'm checking a few figures before I draft the page."            |
| game     | 17 s: "The 7-day retention drop looks clear, but the group sizes are slightly off. I'll quantify how much that could matter while I set up the page."                         | 17 s: "No, keep the gate at level 30. Day-7 retention fell from 19.0% to 18.2% at level 40 (p = 0.002). I'm building the page with the evidence now."                   |
| server   | 98 s: "The onset is clear: 01:19 on Saturday 12 July 2014. The Leaf page is built and passes its check, so I'm now looking at how it renders before I hand it over."          | 10 s: "CPU settles at a new level on 12 July and collapses on 14 July. Next I'll pin down the exact times."                                                             |
| shop     | 34 s: "… The losses line up closely with discounting, so I'm testing that against other explanations."                                                                        | 72 s: "The explanation holds. Product by product, list price and unit cost are identical everywhere, and only the discount changes. I'll build the page now."           |
| degrees  | 87 s, the handoff: "Petroleum engineering pays best, at a median of $110,000. You can believe that it ranks first, but not the exact figure …"                                | 4 s: "Petroleum engineering tops the file at a $110,000 median, but that comes from only 36 survey responses. I'll check how far that holds up, then put it on a page." |

## From knowing to saying: short / first

| question | figures in hand, s | read, s  | gap, s  |
| -------- | ------------------ | -------- | ------- |
| reviews  | 23 / 14            | 31 / 22  | 8 / 8   |
| hotels   | 12 / 31            | 102 / 52 | 90 / 21 |
| game     | 12 / 13            | 17 / 17  | 5 / 5   |
| server   | 14 / 8             | 98 / 10  | 85 / 2  |
| shop     | 19 / 8             | 34 / 72  | 15 / 64 |
| degrees  | 2 / 2              | 87 / 4   | 84 / 2  |

The transcript keeps no thinking, so "in hand" is when a command first printed the figures that the
line rests on. The author may have seen it later. The median gap is 50 s on `short` and 6 s on `first`.

## Was the early line written, and was it right?

| question | on `first`                                              | against the page and the last message                   |
| -------- | ------------------------------------------------------- | ------------------------------------------------------- |
| degrees  | written, whole                                          | agrees                                                  |
| game     | written, whole                                          | agrees; the last message adds a doubt the line left out |
| server   | written, to the day                                     | agrees; the minute, 01:19, came at 102 s                |
| hotels   | half: why, and not what to change                       | agrees                                                  |
| reviews  | half: why, and not whether it is over                   | says a little more than the page                        |
| shop     | not readable as an answer until 72 s, and then only why | the shortened line at 43 s was wrong                    |

- **Shop showed a false line.** At 43 s the terminal read: "The cause looks like two extra tables
  (regional managers and returns) pasted below the orders. I'm testing that against returns, order
  volume and one-off orders before writing it up. · summary". The tables explain the 806 odd rows and
  not the losses. The mark "· summary" means Claude Code shortened a longer message, and the transcript
  holds only the shortened one, so I can't tell whether the author had written the answer. The person
  had 29 s with a wrong cause and no word on discounts. It named the ten states only at the handoff,
  though the figures were there at 8 s.
- **Reviews:** the line says "late deliveries, not the on-time experience". The page gives "a small slip
  among on-time orders" 23% of the fall.
- **On `short`, hotels was wrong in part:** "smaller agents selling the same hotels lose far fewer". The
  author mended it before handing over ("only two of the smaller agents lose one booking in seven, and
  others lose about a third"), and the page says "two smaller online agents, one at each hotel".

**Did anyone answer before they had checked?** Yes. Degrees, reviews and server spoke after one or two
looks at the file and said in the same line what they would check next. Game didn't: it said a flat "No"
at 17 s, and tested whether the uneven groups (789 more players in one) could explain it at 31 s. The
answer held, but its last message calls the evidence of harm "weaker" in that case. On `short`, also at 17 s, the author named the uneven groups and gave no verdict. None of these lines had to be
taken back.

## Did the page still come, and did it lose anything?

All six came, with about as many words (626 against 701 at the median) and every first answer right by
`truth.md` on both versions. Beside `short`'s page for the same question:

- **Hotels lost its sharpest finding.** `short`'s page, like both of `main`'s, shows that agents 9 and
  240 hold 42% of all cancellations and that a rival agent at each hotel loses one booking in seven.
  `first`'s stops at online bookings made early, which is what its early line had said.
  That may be the line fixing the author's mind, or chance: one run can't tell.
- **Game lost** the choice to keep level 30 and test again, with the 36,000 players a group it needs.
- **Shop lost** what a 20% cap would do in each state, and kept the total.
- **Reviews lost** the score by days late and what to do about São Paulo's promises, and gained how much of
  the fall lateness explains.
- **Server and degrees** lost nothing I'd miss. Server gained an earlier pattern worth checking.
  Degrees charts 12 of the 29 degrees and lists all of them in a fold.

## The checks, which the shorter guide already excuses

Both versions say "a quick page that the user reacts to once gets none" of the longer review. `--render`
still ran in 4 of 6 on each, where `main` ran it in 12 of 12, 7 and 9 times in all.

- Of the four that left it out, three took pictures with a browser of their own instead: reviews on
  `short` (25 s), and hotels (12 s) and game (4 s) on `first`. Only game on `short` did neither.
- The longest wait is here: 105 s in one `--render` in server on `short`, for a page whose author had
  the answer. The seconds before a page could be opened follow the checks and the writing, so I'd not
  credit the sentence with `first`'s earlier pages (140 against 185 s).
- Nothing here tests the rule that no check follows the first handoff, since every session stopped there.

## What I'd distrust

- **One session a question.** Server's 98 against 10 s and degrees' 87 against 4 s are far apart;
  shop went the other way. Six of each can't settle a small difference.
- **"First true line" is my reading.** I took any line that truly answers part of the question, on
  every version alike. Three of `first`'s lines read as the progress notes that authors write anyway.
  Only degrees and game clearly answer the person.
- **I compared the line with the page and the page's answer with `truth.md`.** I didn't work out again
  every other figure on these 12 pages, as was done for the pairs.
- **Claude Code sends its own reminders into some sessions**, such as to make slow commands finish
  sooner. They fell on both versions and on `main`, and not evenly.
- **Guide tokens are worked out** from what each call added, shared by the words that are in Leaf's own
  files.
