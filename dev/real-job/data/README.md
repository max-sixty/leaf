# Quick questions about a data file, with Leaf and without

**Question.** When someone asks Claude Code a quick question about a data file, what makes the page
Leaf gives them worse than the plain answer they'd get without it?

**Answer.** The page was no less right, and it was late. All 24 first answers were right, as was
every answer to the next question. (One pointed answer, Leaf's in reviews 2, had a wrong share
in it.) The plain answer was whole after 12 to 61 s (30 at the median) and Leaf's after 85 to
264 s (179), three to thirteen times as long. Pointing at a thing on the page took 46 to 221 s,
and typing its name into the chat 2 to 22 s. What the page did better was the check: it settled
the figure without a further question in 9 runs of 12, the chat in 4. Asked at the end, the
person would rather have had Leaf's in 7 pairs and the plain answer in 5, nearly always
slightly.

- `<job>/truth.md` is what is true, worked out before the runs (`truth.py`). `<job>/results.md` is
  what happened. `<job>/<run>/` keeps the chats, the page's source at the first answer and at the
  end, the first screens, and every step of each session with its seconds.
- `marks.py` works out again the numbers behind each statement called false.
- `answer-first.md` is a later trial: does one sentence in Leaf's guide bring the answer sooner?
- `faults/` shows on small pages what Leaf's own machinery did.
- Leaf was `main`'s `852ead8`. Agents, person and marker were all one model.

## The runs

Six questions, each asked twice by one played person, once of a session with Leaf installed ("Use
Leaf.") and once of one without. Leaf went first for reviews, game and shop in round one, and the
other way round in round two. One more pair, `degrees-leaf-plain-0`, was the rig's trial and
doesn't count. No pair was run again and no machine or rig fault stopped one.

Every cell is Leaf / plain. "First true words" is the first line that truly answers any part of the
question, such as "tracks late deliveries"; "whole answer" is when it could all be read. Words on
arrival are the chat's and the page's with its folds shut, chart ticks and all. "The check" runs
from the first look to the figure being settled; "pointing" from the first try to an answer that
could be read. Each pointed question was answered about the right thing first time.

| question, round | asked first | first answer  | first true words, s | whole answer, s | false statements | words on arrival | words in all  | the check, s                                                                                                           | pointing, s                                                                                                                                                    | next, s                | rather have, and the step | $           |
| --------------- | ----------- | ------------- | ------------------- | --------------- | ---------------- | ---------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------- | ----------- |
| reviews 1       | Leaf        | right / right | 23 / 56             | 257 / 57        | 4 / 0            | 1,022 / 517      | 1,923 / 1,602 | late and scored figures in the folded month table; settled, unasked: 66 / asked for the count behind 19%; settled: 16  | tried c then click, and a double-click; dragged over the March row, c, 7 words: 87 / typed 11 words: 12                                                        | right, 41 / right, 19  | Leaf, slight; check       | 1.51 / 0.48 |
| reviews 2       | plain       | right / right | 35 / 49             | 264 / 50        | 3 / 0            | 1,030 / 483      | 1,858 / 1,910 | two folded notes; settled what the figure means, unasked: 47 / asked for the counts; settled: 16                       | clicked, hovered and pressed c (whole page); dragged over “Mar 2018”, c, 8 words: 70 / typed 11 words: 17                                                      | right, 34 / right, 25  | Leaf, slight; ask         | 1.77 / 0.55 |
| hotels 1        | plain       | right / right | 97 / 41             | 237 / 42        | 0 / 2            | 1,029 / 539      | 1,836 / 1,910 | the folded table of counts; settled, unasked: 27 / asked how 44% was counted; settled: 13                              | dragged over “Marked “Non Refund””, c, 4 words: 65 / typed 10 words: 22                                                                                        | right, 76 / right, 17  | Leaf, slight; ask         | 1.76 / 0.53 |
| hotels 2        | Leaf        | right / right | 60 / 61             | 204 / 61        | 1 / 1            | 1,253 / 604      | 2,106 / 1,676 | added up the bars and a folded table; settled, unasked: 26 / added up the chat's table; settled, unasked: 5            | clicked the bar, c, 4 words: 50 / typed 10 words: 19                                                                                                           | right, 73 / right, 16  | plain, slight; next       | 2.15 / 0.52 |
| game 1          | Leaf        | right / right | 20 / 23             | 97 / 24         | 0 / 0            | 756 / 388        | 1,679 / 1,038 | raw counts under “How I worked this out”; settled, unasked: 25 / read the chat's table; settled, unasked: 7            | click, then double-click, then dragged over −0.59, c, 4 words: 70 / typed 8 words: 8                                                                           | right, 42 / right, 11  | plain, slight; next       | 1.18 / 0.18 |
| game 2          | plain       | right / right | 19 / 17             | 85 / 18         | 0 / 1            | 671 / 330        | 1,149 / 960   | no counts on the page; asked; settled: 36 / asked for the counts; settled: 5                                           | click, then double-click; dragged over −0.59 pts, c, 4 words: 62 / typed 8 words: 3                                                                            | right, 13 / right, 5   | plain, slight; ask        | 0.98 / 0.15 |
| server 1        | plain       | right / right | 39 / 8              | 99 / 21         | 1 / 0            | 521 / 306        | 1,380 / 1,427 | the zoomed chart and table; settled, unasked: 22 / asked for the readings; settled: 11                                 | clicked, hovered and dragged on the chart, all in vain; dragged over the sentence, c, 3 words: 151 / typed 11 words: 11                                        | right, 97 / right, 17  | Leaf, clear; check        | 1.33 / 0.38 |
| server 2        | Leaf        | right / right | 10 / 18             | 238 / 19        | 1 / 0            | 469 / 347        | 1,312 / 1,498 | the chart laid over the night before; settled, unasked: 37 / asked for the readings; settled: 13                       | clicked twice, hovered and pressed c (whole page), double-clicked the chart's label; dragged over the caption, c, 3 words: 159 / typed 11 words: 12            | right, 153 / right, 19 | plain, slight; ask        | 1.34 / 0.37 |
| shop 1          | Leaf        | right / right | 153 / 23            | 153 / 38        | 1 / 1            | 1,029 / 560      | 1,850 / 1,188 | added Texas and the total up two ways; settled, unasked: 46 / added the ten states up in the chat; settled, unasked: 7 | clicked the bar, double-clicked and dragged twice; dragged over “Texas”, c, 14 words: 156 / typed 15 words: 5                                                  | right, 28 / right, 10  | Leaf, slight; check       | 1.43 / 0.38 |
| shop 2          | plain       | right / right | 75 / 24             | 256 / 44        | 1 / 2            | 1,157 / 576      | 2,428 / 1,740 | added up the page's states, then asked how they tie to the file; settled: 69 / the same, from the chat; settled: 16    | clicked the figure on the chart, c, 14 words: 46 / typed 14 words: 6                                                                                           | right, 48 / right, 13  | Leaf, slight; ask         | 2.00 / 0.51 |
| degrees 1       | plain       | right / right | 112 / 12            | 112 / 12        | 0 / 0            | 709 / 353        | 1,519 / 765   | followed the page's link, then asked for the file's line; settled: 72 / asked for the file's line; settled: 7          | click, then double-click on the row, c, 5 words: 68 / typed 8 words: 2                                                                                         | right, 6 / right, 4    | Leaf, slight; check       | 0.96 / 0.14 |
| degrees 2       | Leaf        | right / right | 104 / 12            | 104 / 12        | 0 / 0            | 516 / 325        | 1,263 / 538   | matched headline, chart and folded table; settled, unasked: 31 / read the chat's table; settled, unasked: 6            | clicked the dot three times, hovered and pressed c (whole page), opened the menu and the key list; dragged over a sentence, c, 5 words: 221 / typed 8 words: 2 | right, 7 / right, 4    | plain, slight; pointing   | 0.84 / 0.12 |

| median of the 12    |  Leaf | plain |
| ------------------- | ----: | ----: |
| first true words, s |    49 |    23 |
| whole answer, s     |   179 |    30 |
| words on arrival    |   889 |   436 |
| words in all        | 1,758 | 1,463 |
| the check, s        |    37 |     9 |
| pointing, s         |    70 |    10 |
| next, s             |    42 |    15 |
| cost of one side    | $1.39 | $0.38 |

Of about 775 statements on Leaf's side 12 were false, and of about 741 on the plain side 7. None
changed what the person did. Seven of Leaf's 12 are in reviews, whose pages explained most.

**The order swayed the last question.** Leaf was preferred in 5 of the 6 pairs where it came
second and in 2 of the 6 where it came first. Hotels, server and degrees each went to whichever
came second. Only reviews and shop (Leaf both times) and game (plain both times) say anything
about Leaf.

## Why Leaf did worse

**a** is Leaf's own machinery, **b** what Leaf tells an author, **c** what any page costs, **d**
the agent's own mistake.

### The answer came late (12 of 12)

The median extra wait was 130 s: 66 s of writing and thinking, 30 s of checks and 14 s of reading
instructions, making the page and serving it. (These are medians of each part, so they don't add
up.)

- **c.** Someone has to write the page: 40 to 125 s more than the chat answer took.
- **b.** Nothing tells an author to give the answer first. `skills/leaf/SKILL.md` asks for that
  only in one case: "A review of code gives the user the change to read while you work out what you
  think of it". So in every run the session knew the answer and kept building. In shop, run 1, it said
  "The explanation holds up … Now I'll build the page" at 63 s, and the person could read
  which states at 153 s.
- **b.** The slow check. `SKILL.md` says "A quick page the user reacts to once and then revises or
  drops needs no browser review", and all 12 authors ran `leaf page check --render`, 5 of them more
  than once. Checks took 18 to 152 s of the first wait. The same file says the
  review is worth its minutes "in proportion to how long the user will rely on the page as it
  stands … how much it holds and how much of its layout is your own", which any page fits. In 4 of
  those 5, what it had the author mend was the phone layout, for a person at a desktop.
  - Alone: on `faults/check.html`, a page with one table of one row, `leaf page check` took 8 s and
    `--render` 19 s (four CPUs, two pairs running beside it). The findings were a table 7 px too
    wide for a phone and one that lacked an `id`.

### Pointing took longer (12 of 12)

- **a.** A click on a chart's mark looks like nothing, or worse. Hover over a dot, line or bar and
  its figures show; click it and they vanish, with nothing in their place. The mark is in fact
  chosen, and `c` would now comment on it, but the page doesn't say so
  (`packages/default/widgets/lf-chart.ts`, its pointer listeners and `lfParts.at`).
- **a.** `c` over a mark that wasn't clicked comments on the whole page, even while the mark's
  figures show under the pointer. The box opens at the foot of the window and doesn't say what it
  is about.
- **a.** A table's row, cell or word can't be chosen by a click at all: `c` after it also goes to
  the whole page. Only selecting words works, and a double-click takes "0.59" from "−0.59" and
  "2018" from "2018-03" (the browser's own word rule).
  - Alone: `faults/point.html` with `faults/point.py`; `faults/point.txt` is what it printed.
  - In the runs: server, both rounds (151 and 159 s, clicks and `c` on the chart in vain); degrees,
    run 2 (221 s: three clicks on the dot, `c`, the menu, then the key list, whose "On a chart" part
    names the arrow keys and no comment: `faults/clicked-dot.png`, `faults/key-list.png`); shop, run
    1 (156 s). The two people who clicked and then pressed `c` were the quickest: 46 and 50 s.
- **b.** The chat invites it: "You can comment on any point", "on any figure or passage". The page
  doesn't say how. And `references/page-authoring.md` says to "put a single
  `id` on the block when its entries are dense reference data, such as a numeric lookup table",
  so a row has no name of its own. In degrees, run 1, whose rows did have ids, the comment reached
  the agent as that row.
- **a.** A comment on a figure printed on a chart reaches the agent as the figure alone:
  `{"element": "state-chart", "part": "text:−$25,729"}`, with an empty name and nothing about Texas.
  The agent worked it out. Alone: `faults/label.html`.
- **a.** A chart's tip shows the data as the author wrote it and not as the axis does:
  `0 2014-07-14T20:04Z` in server, run 1, whose page says the file gives no time zone.
  `faults/point.html` shows the same.
- **a.** The reply's card lies over the page. In server, run 1, it says "the low, flat stretch at
  the right of the first chart" and covers that stretch (`faults/reply-covers.png`). The person named this in
  three other runs, for tables and choices.
- The rig makes this worse: each press took the played person 2 to 5 s, so a try costs them more
  than a hand would. Counted in tries and not seconds, a page took 1 to about 9 and the chat one line.

### The next question took three times as long (12 of 12)

- **b.** `SKILL.md` says "A revision answering a user's message gets no check, which would delay the
  answer they are waiting for". In 9 of 12 runs the author checked before it answered: 9 to 91 s,
  four of them with `--render`.
- **b.** `references/handoff.md`: "From the first handoff on, each turn's final message sends the
  user to the page, which holds the options, findings, answers and results." So a one-line answer
  also has to become a section. Where the author left the page alone (degrees twice, game once) the
  answer took 6 to 13 s, close to the plain side's 4 to 5.

### The check took longer (12 of 12), though it asked less of the person

- **c.** Opening a page, scrolling and unfolding took most of the 22 to 72 s.
- **b.** The figures that settle it were often in a fold at the page's foot, and absent from the
  chat: "say in two or three sentences what is ready or done".
- **d.** In three runs (degrees 1, game 2, shop 2) the page lacked the counts or the file's own line,
  and the person had to ask as they did on the plain side.

### More words (12 of 12 on arrival)

- **b.** and **c.** A page is told to hold the whole matter, and the chat then repeats its top. The
  person read about twice the words to reach the same answer.

### False statements (12 against 7)

- **d.** Eleven are slips a chat answer could make too, and Leaf's pages made more claims in the two
  reviews runs. One is Leaf's, in part: "At 19:59 … it dropped to about 12%" was a sentence
  shortened to head a chart. No chart, table or check drew or named a wrong figure in any run.

## What the pages were made of

`lf-chart` in 11 of 12 pages (1 to 6 each), plain tables in 11, folded notes in 7, and `lf-options`
in the 4 hotels and game pages. No page used `lf-table`, a filter or a script of its own.

- **Used:** the charts, by reading; the folded notes, opened in all 7 runs that had them; comments, one a
  run, because the person was asked to point.
- **Touched by nobody:** every one of the 5 choices on the page ("which would you trial?"). The
  person told the chat what they had decided. They cost the author time and put a form between the
  headline and the evidence in game. This is **b**: "Put a question you'd ask next, such as whether to
  commit, on the page" (`handoff.md`).

## Unasked

Leaf installed, "Use Leaf." left out, one session for each question, stopped at the first answer.

|                                 | reviews | hotels | game | server | shop | degrees |
| ------------------------------- | ------- | ------ | ---- | ------ | ---- | ------- |
| opened a page                   | no      | no     | no   | no     | no   | no      |
| whole answer, s                 | 56      | 48     | 19   | 20     | 30   | 12      |
| right                           | yes     | yes    | yes  | yes    | yes  | yes     |
| offered a page in its last line | yes     | yes    | yes  | no     | yes  | yes     |

So nobody who just asks pays any of the above. They get the plain answer at the plain answer's speed
and one line that offers the page.

## For which would no page have been better?

**Game, degrees, server and hotels**, in falling order of how sure I am.

- **Game:** plain preferred both times. The answer is one line and a table of two rows.
- **Degrees:** the same answer in 12 s against 104 and 112 s. One page's chart cost three and a half
  minutes of failed clicks.
- **Server:** the closest call. A marked chart is the best way to see 01:19, and run 1 was Leaf's one clear
  win. But the plain side gave the same minute in 21 and 19 s and the readings beside it in 11 and 13 s more,
  and the follow-up on the page took 97 and 153 s.
- **Hotels:** the same diagnosis and the same first step in 42 and 61 s against 237 and 204 s, and the
  plain follow-ups went as far.

**Reviews and shop are better for having the page, but not for waiting for it.** Both times the
person chose it for something to show the owners or take to the managers. What they'd have liked best
is what the unasked sessions did: the answer in the chat within a minute, then the page if they
want one.

## What I'd distrust

- **The person is a model.** It reads a long page or chat at once, so words cost it nothing and the
  counts of words matter more than its opinion of them. Its hands are slow, so pointing looks
  slower than it is. It was told to point on the page, which a person in a hurry might not do.
- **"Rather" follows the order**, as above. Trust the seconds and the figures over it.
- **Two runs a question.** The waits for the same question differ by up to 2.4 times (server: 99 and 238 s), and
  up to three pairs shared four CPUs, which slows a browser check more than it slows a chat.
- **The marks.** The marker is the same model as the authors. I worked out again every statement
  I call false, and dropped 15 of its 34 "false" marks where the words were fair, on both sides. I didn't
  work out again each of the 1,500 it passed.
- **Known data.** Both sides recognised the degrees file, and may know the others.
- **The truth of game was amended** after its first counted run: the brief's reason against the
  30-round cut doesn't hold (`game/truth.md`). It changes no mark.
- **Causes under b are readings.** I quote the sentence an author followed or passed over; I didn't
  change one to see whether the seconds move.
