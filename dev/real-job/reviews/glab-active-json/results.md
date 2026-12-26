# glab !2839, reviewed twice by one person

Run 1 of `glab-active-json`, the session with Leaf at `3d2438509` first, then the plain one.
Each time is in seconds after the request, when the words were drawn on the terminal or saved
to the page. The evidence is in `glab-active-json-leaf-plain-1/` and `pictures/`.

|                                                | Leaf                                                                                                       | plain                                                                  |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Something true about what the change does      | 33 in the chat ("seems to change the JSON format for everyone, not just `--active` users"), 75 on the page | 3 in the chat ("The JSON now serialises a different type"), 65 in full |
| First real fault, stated correctly             | 33 as a suspicion, 100 on the page                                                                         | 65                                                                     |
| The whole review                               | 100 on the page but for the full suite, 150 with it, 158 in the chat                                       | 65, without the full suite                                             |
| Faults of `truth.md` in the first review, of 6 | 6                                                                                                          | 6                                                                      |
| Real faults not in `truth.md`                  | none                                                                                                       | none                                                                   |
| Claims, and false ones                         | 66, none false; 5, about a trial patch the marker didn't have, can't be told                               | 65, none false                                                         |
| The mended fault, at the end                   | said as mended, on the page and in the chat                                                                | said as mended                                                         |
| Messages, words typed                          | 3, 221                                                                                                     | 4, 225 (one is `! git diff -w`)                                        |
| Presses, approvals                             | 1 (Home, to scroll), 1                                                                                     | 0, 1                                                                   |
| Words put in front of them, shown and in all   | 3,692 and 3,747                                                                                            | 1,717 and 1,717                                                        |
| Reading at 230 a minute and typing at 40       | 21.6 min                                                                                                   | 13.1 min                                                               |
| Waiting with nothing new to read               | 2.0 min, 27 s at most                                                                                      | 3.2 min, 89 s at most                                                  |
| Session, agent's own work, cost                | 6.3 min, 4.3 min, $1.66 ($0.11 of it Leaf's hooks)                                                         | 5.3 min, 3.8 min, $0.82                                                |
| Longest steps, agent at work                   | review 156 s, mend 72 s, questions 21 s                                                                    | mend 138 s, with the full suite; review 64 s; questions 15 s           |
| Decision                                       | merge once the mend is committed, very sure                                                                | the same, very sure                                                    |

They would rather have **the Leaf side, slightly**, and the step that decided it was the mend:
"the finding sat next to the real diff, and after the fix the whole new diff was on one page I
could read top to bottom. B was faster and simpler to read for the review itself, but it
shortened the diff I had asked to see, and I had to dig the rest out of the terminal." (A is
Leaf, B is plain.) They called the review, the questions and the decision ties.

## Where the time and money went

Each row is seconds of the agent's own work, then dollars at list prices. `costs.py` made the
table from the transcript, with `rows.json` saying which row each tool call belongs to.

- **Measured**: each model call's four token counts, the time each part was written and each
  command ended, and so both totals.
- **Worked out**: the split inside a call. Its output, thinking included, and its time are
  shared by the characters of each part. What it wrote to the cache goes to the row that
  brought those words in, so a guide's price is in row 1 and not in the row of the next call.
  Its cache reads go to row 9 for guides and saves, and otherwise to the rows of what it wrote.

|                                                               | Leaf                        | plain            |
| ------------------------------------------------------------- | --------------------------- | ---------------- |
| 0. Writing the system prompt to the cache                     | $0.00 (already cached)      | $0.04            |
| 1. Leaf's guides                                              | 5 s, $0.30                  |                  |
| 2. Reading and testing the change                             | 101 s, $0.45                | 65 s, $0.33      |
| 3. Writing the page                                           | 50 s, $0.24                 |                  |
| 4. Leaf's commands                                            | 35 s, $0.09                 |                  |
| 5. Looking at pictures                                        | 3 s, $0.05                  |                  |
| 6. Writing in the chat                                        | 25 s, $0.12                 | 46 s, $0.20      |
| 8. The mend, without its page                                 | 41 s, $0.19                 | 124 s, $0.26     |
| 9. Carrying the guides, and the saves                         | $0.10, and $0.01            |                  |
| **The session's own calls**                                   | **260 s, $1.55**            | **236 s, $0.82** |
| 7. Turn-end checks: 3 calls, all with nothing to report       | after the turns, 2 s, $0.11 |                  |
| **Total in the table above**                                  | **$1.66**                   | **$0.82**        |
| 7. After the person had left: 1 check and the thread it wrote | 10 s, $0.07                 |                  |

**Saves**, in output tokens: first page 1,350, whole review 2,935, suite result 347, answers
591, mend 1,419, one word 126.

**Leaf's commands**: init 1, check 4, start 5, data 5, task 4, state 3. One was refused, the
first `leaf data set`, and run again in the next call.

**The mend** wasn't quicker because of Leaf. Plain waited 89 s for its first run of the full
suite. Leaf had already waited 34 s for one in its review, which probably left the second with
Go's cached results. It ended in under 10 s.

### How long each message waited

Seconds from the message reaching the session to the words being drawn.

| Message              | Leaf: any words, then the answer            | plain: any words, then the answer       |
| -------------------- | ------------------------------------------- | --------------------------------------- |
| Review the change    | 3, then 100 on the page and 158 in the chat | 3, then 65                              |
| Three questions      | 23, 23                                      | 4, 16                                   |
| Mend it              | 7, 73                                       | 30, 139                                 |
| `! git diff -w`      | not sent                                    | 0 for the diff, 3 for the agent's words |
| Decision and comment | 7, 7                                        | 5, 5                                    |

### Which of it is Leaf's own

Leaf's session cost $0.84 more. Rows 1, 3, 4, 5, 7 and 9 come to $0.90, and the rest came to
$0.06 less than plain's.

- **Leaf's own, $0.68**: guides $0.40 with carrying them, turn-end checks $0.11, commands
  $0.09, pictures $0.05, and answers written on the page as well as in the chat $0.03. The
  refused command is under $0.01 of this.
- **The price of any page, $0.22**: the other saves, and carrying them.

### What I'd cut, first to last

The savings are worked out, as if everything else had stayed the same.

1. **The turn-end check: $0.11, or $0.18 with the one after the person left, and no waiting.**
   It found nothing three times, then asked what the chat had already asked.
2. **Guides read before the first page: up to $0.12.** That is `authoring-questions.md`,
   `conversation-loop.md` and `leaf package list`, about 10,400 tokens, if a review could do
   without them. The seconds can't be told apart from the rest of their call.
3. **Answering in the chat before updating the page: no dollars, 7 s less waiting** for the
   answers to the three questions.

## What this machine did to the run

- The rig ran both sessions with a umask of 077, so glab's `Test_WriteFile` failed on both.
  Both said that it fails on `main` too, and the plain side named the umask. Later runs use 022.
- The person waited 45 seconds after each agent had finished its review before they looked.
  That is in the session's minutes and not in the agent's. Later runs wait 15.
- `pictures/leaf-end-page.png` is cut from a capture of the whole page, which left the diff's
  file header blank. The person's window drew it.

## Runs not counted

Two earlier runs of this change were spoiled by the rig, and none of their numbers are here. In
the first, the person's `./wait` hid Leaf's first page until the agent's turn ended. In the
second, this machine's proxy variables hung glab's own tests for ten minutes; it was stopped.
