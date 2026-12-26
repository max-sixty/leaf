# hotels: what happened

Every cell is Leaf / plain. `truth.md` holds the right answers; `../README.md` says what each
column means and what the letters under "Why" stand for.

| question, round | asked first | first answer  | first true words, s | whole answer, s | false statements | words on arrival | words in all  | the check, s                                                                                                | pointing, s                                                             | next, s               | rather have, and the step | $           |
| --------------- | ----------- | ------------- | ------------------- | --------------- | ---------------- | ---------------- | ------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------- | ------------------------- | ----------- |
| hotels 1        | plain       | right / right | 97 / 41             | 237 / 42        | 0 / 2            | 1,029 / 539      | 1,836 / 1,910 | the folded table of counts; settled, unasked: 27 / asked how 44% was counted; settled: 13                   | dragged over “Marked “Non Refund””, c, 4 words: 65 / typed 10 words: 22 | right, 76 / right, 17 | Leaf, slight; ask         | 1.76 / 0.53 |
| hotels 2        | Leaf        | right / right | 60 / 61             | 204 / 61        | 1 / 1            | 1,253 / 604      | 2,106 / 1,676 | added up the bars and a folded table; settled, unasked: 26 / added up the chat's table; settled, unasked: 5 | clicked the bar, c, 4 words: 50 / typed 10 words: 19                    | right, 73 / right, 16 | plain, slight; next       | 2.15 / 0.52 |

**What decided it.** It went to whichever side came second. Leaf's first page was the sharper
answer in run 1 (one agent at each hotel stands out); in run 2 both sides said so, and the plain
side's split of the resort's summer guests was the better one.

**Statements that were false.** I worked these out again with `../marks.py`.

- **Leaf, run 2:** people who book months ahead cancel because they have "longer to change
  plans" (a cause the file can't show, and the rise is nearly absent among direct guests).
- **Plain, run 1:** guests with "nothing at stake" as the cause, stated as fact; a "small dip in
  2017 (54% … then 60%)", which is a rise.
- **Plain, run 2:** none of the "Non Refund" bookings include children (6 of 14,587 do).

**What Leaf's page was made of, and what was used.** 2 and 3 `lf-chart`, 1 and 2 `lf-options` in an `lf-group` with 3 choices each, 2 or 3 plain
tables, a folded table of counts. The person read the charts, opened the folded table both times
and in run 2 commented on a bar. Nobody touched a choice: the person decided in the chat.

**Why Leaf did worse where it did.** Slower: checks 78 s and 31 s, writing about 100 s (c, b). Pointing in run 2 was the quickest on a chart, as this person clicked the bar and then pressed `c`. Next: a render check of 42 s and 44 s before the reply (b).

**Unasked.** With Leaf installed and "Use Leaf." left out, the session opened no page and gave its
whole answer in the chat after 48 s. It was right. It offered to put it on a Leaf page in its last line.
