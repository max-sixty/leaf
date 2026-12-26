# Orbit's ontology archives, `orbit-archives`, reviewed twice by one person

The run, its table and its evidence are in `orbit-archives-plain-leaf-2/README.md`. This page
says where the time and money went, with Leaf at `3d2438509`.

## Where the time and money went

Each row is seconds of the agent's own work, then dollars at list prices. `../../costs.py`
made the table from the transcript, with `rows.json` saying which row each tool call belongs
to.

- **Measured**: each model call's four token counts, the time each part was written and each
  command ended, and so both totals.
- **Worked out**: the split inside a call. Its output, thinking included, and its time are
  shared by the characters of each part. What it wrote to the cache goes to the row that
  brought those words in, so a guide's price is in row 1 and not in the row of the next call.
  Its cache reads go to row 9 for guides and saves, and otherwise to the rows of what it wrote.
  Commands that ran at once are timed one after the other, so a page command that ran beside a
  slow build can look quicker than it was.

| | plain | Leaf |
|---|---|---|
| 1. Leaf's guides | | 6 s, $0.29 |
| 2. Reading and testing the change | 798 s, $1.80 | 835 s, $1.49 |
| 3. Writing the page | | 105 s, $0.54 |
| 4. Leaf's commands | | 57 s, $0.26 |
| 5. Looking at pictures | | 3 s, $0.05 |
| 6. Writing in the chat | 70 s, $0.39 | 29 s, $0.26 |
| 8. The mend, without its page | 697 s, $0.87 | 601 s, $1.22 |
| 9. Carrying the guides, and the saves | | $0.30, and $0.07 |
| **The session's own calls** | **1,564 s, $3.06** | **1,635 s, $4.48** |
| 7. Leaf's own calls after a turn or a comment: 10 | | beside the turns, 26 s, $0.45 |
| Idle, waiting for its own background builds | 0 s | 480 s |
| Idle, the person reading and writing | 117 s | 173 s |
| **Total** | **1,681 s, $3.06** | **2,288 s, $4.93** |

**Leaf's own calls**: six turn-end checks, $0.36, four of them with nothing to report; the two
questions that the other checks put on the page, $0.05; and a first line and a title for the
person's comment, $0.04.

**Saves**, in output tokens: first page 2,265, first finding 538, verdict 4,550, results and
answers 1,628 (the answers themselves went in the comment's thread), "you asked me to fix it"
1,218, mend 2,267, decision 715. The mends differed: plain moved one function off the disk,
and Leaf changed how four commands and the server compare archives, which is most of row 8's
difference.

**Leaf's commands**: init 1, package list 1, check 5, start 1, data 4, the diffs' manifest 4,
task 13, state 6, thread 4. Two were refused: the first `leaf data set`, run again in the next
call, and a reply that closed a question whose words had left the page, run again at $0.05
and 5 s.

### How long each message waited

Seconds from the message reaching the session to the words being drawn.

| Message | plain: any words, then the answer | Leaf: any words, then the answer |
|---|---|---|
| Review the change | 38, 430 | 214, then 662 on the page and 727 in the chat |
| Three questions | 3, 405 | 2 (Leaf's own line), 219 in the thread |
| Mend it | 5, 702 | 31, then 903 on the page and 922 in the chat |
| Commit and show me the code | 17 | not asked; it was on the page |
| Decision and comment | 12 | 11 on the page, 29 in the chat |

### Which of it is Leaf's own

Leaf's session cost $1.87 more. Rows 1, 3, 4, 5, 7 and 9 come to $1.95, and the rest came to
$0.08 less than plain's.

- **Leaf's own, $1.43**: guides $0.59 with carrying them, calls after a turn or a comment
  $0.45, commands $0.26, decisions written on the page as well as in the chat $0.08, pictures
  $0.05.
- **The price of any page, $0.53**: the other saves, and carrying them.

In time, 8 of the extra 10 minutes were the session sitting idle for its own builds, 1 the
agent's own work and 1 the person's. Plain waited for its builds inside
its turn, so its waits are in rows 2 and 8.

### What I'd cut, first to last

The savings are worked out, as if everything else had stayed the same.

1. **The turn-end check: $0.41 with the questions it wrote, and about $0.05 and 5 s for
   closing the first.** It ran six times, three of them while the session was only waiting for a
   build. Its two questions repeated what the chat had just said: "Do you want to merge this
   branch?" and "Have you done both?". The first left out the `/tmp` need, as the agent had.
2. **Guides read before the first page: up to $0.21.** That is `authoring-questions.md`,
   `conversation-loop.md`, the part it read of `authoring-revisions.md`, and
   `leaf package list`, about 12,000 tokens, if a review could do without them until later.
   The seconds can't be told apart from the rest of their calls.
3. **Sending the address when the page is up: no dollars, and up to 200 s less waiting.** The
   first page stood at 218 s, and the chat gave no address until 727 s. The person found it in
   the terminal's status line and opened it at 420 s. The finished verdict stood on the page
   for 65 s before the chat said so, because the same step also waited for a linter.
