# GitLab language server, `lsp-direct-proxy`, reviewed twice by one person

The run, its table and its evidence are in `lsp-direct-proxy-leaf-plain-1/README.md`. This
page says where the time and money went, with Leaf at `3d2438509`.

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
  slow test can look quicker than it was.

| | Leaf | plain |
|---|---|---|
| 0. Writing the system prompt to the cache | $0.05 | $0.05 |
| 1. Leaf's guides | 6 s, $0.31 | |
| 2. Reading and testing the change | 242 s, $1.84 | 197 s, $1.55 |
| 3. Writing the page | 92 s, $0.51 | |
| 4. Leaf's commands | 69 s, $0.17 | |
| 5. Looking at pictures | 5 s, $0.09 | |
| 6. Writing in the chat | 26 s, $0.21 | 42 s, $0.26 |
| 8. The mend, without its page | 108 s, $0.33 | 155 s, $0.73 |
| 9. Carrying the guides, and the saves | $0.20, and $0.04 | |
| **The session's own calls** | **547 s, $3.73** | **394 s, $2.58** |
| 7. Turn-end checks: 4 calls, 3 with nothing to report | after the turns, 5 s, $0.25 | |
| **Total** | **$3.98** | **$2.58** |

**Saves**, in output tokens: first page 2,380, two results 526, verdict 3,472, corrections to
it 640, answers 2,511, "I'm applying the fix" 255, mend 1,600, decision 667.

**Leaf's commands**: init 1, package list 1, check 6, start 4, data 2, the diff's manifest 2,
task 6, state 9. One was refused, the first `leaf data set`. The agent didn't notice, so it ran
again only after the person had complained, 8 minutes later.

### How long each message waited

Seconds from the message reaching the session to the words being drawn.

| Message | Leaf: any words, then the answer | plain: any words, then the answer |
|---|---|---|
| Review the change | 9, then 227 on the page and 264 in the chat | 55, then 168 |
| Three questions | 3, then 98 on the page and 109 in the chat | 4, 53 |
| Mend it | 2, 160 (picked on the page) | 27, 164 |
| "The diff is empty", sent during the mend | 22, 143 | not sent |
| Decision and comment | 7 on the page, 15 | 8 |

### Which of it is Leaf's own

Leaf's session cost $1.40 more. Rows 1, 3, 4, 5, 7 and 9 come to $1.56, and the rest came to
$0.16 less than plain's: more testing and questions, and a smaller mend, one fault and two type errors, where plain made
three commits.

- **Leaf's own, $1.17**: guides $0.51 with carrying them, turn-end checks $0.25, commands
  $0.17, answers and the decision written on the page as well as in the chat $0.16, pictures
  $0.09.
- **The price of any page, $0.39**: the other saves, and carrying them.

### What I'd cut, first to last

The savings are worked out, as if everything else had stayed the same.

1. **The refusal nobody saw: about 31 s and $0.13, and the empty diff itself.** That is loading
   the diff again, then copying the page, serving the copy and driving a browser over it to
   prove the diff was there. If `leaf page check` had named the diff that has no data, the
   first check would have said so at 51 s.
2. **The turn-end check: $0.25, and no waiting.** It found nothing three times. The third of
   the four was right: a sentence on the page still weighed merging without the fix.
3. **Guides read before the first page: up to $0.18.** That is `authoring-questions.md`,
   `conversation-loop.md`, `authoring-revisions.md` and `leaf package list`, about 13,300
   tokens, if a review could do without them until later. The seconds can't be told apart from
   the rest of their calls.
4. **Answering in the chat before updating the page: no dollars, 25 s less waiting** for the
   answers to the three questions, 11 s for the decision, and up to 62 s for the verdict, which
   the agent had when it wrote "The checks are done".
