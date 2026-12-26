# ASE !4271, reviewed twice by one person

Run 1 of `ase-incar`, the plain session first, then the one with Leaf at `3d2438509`. Each
time is in seconds after the request, when the words were drawn on the terminal or saved to
the page. The evidence is in `ase-incar-plain-leaf-1/` and `pictures/`.

|                                                 | plain                                                         | Leaf                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Something true about what the change does       | 82                                                            | 61 on the page, 63 in the chat (its address)                                                       |
| First real fault, stated correctly              | 82                                                            | 173 on the page, 193 in the chat                                                                   |
| The whole review                                | 82                                                            | 173 on the page, 193 in the chat                                                                   |
| Faults of `truth.md` in the first review, of 15 | 12: all but A8, A13, A15                                      | 12: all but A8, A12, A15, with A2 only for `m_constr`                                              |
| Real faults not in `truth.md`, first review     | 4: F1–F4                                                      | 3: F1–F3                                                                                           |
| Faults added later                              | the old restart bug (F5), `!note`, noncollinear restarts      | F5; an integer `nelect` beside `charge`, once the person asked                                     |
| Claims, and false ones                          | 103, 1 false, in the first review                             | 117, 2 false: 1 in the first review, 1 later; 2 can't be told                                      |
| False claims standing at the end                | none; corrected in the chat                                   | none open on the page; "a one-word change" is in a closed thread and further up the chat           |
| The mended fault, at the end                    | said as mended                                                | said as mended; the page's last section has the patch as submitted, headed "before the magmom fix" |
| Messages, words typed                           | 5, 346                                                        | 4, 319                                                                                             |
| Presses, approvals                              | 0, 0                                                          | 3 (Home and End, to scroll), 0                                                                     |
| Words put in front of them, shown and in all    | 2,889 and 2,889                                               | 4,764 and 4,777                                                                                    |
| Reading at 230 a minute and typing at 40        | 21.2 min                                                      | 28.7 min                                                                                           |
| Waiting with nothing new to read                | 2.5 min, 38 s at most                                         | 3.0 min, 58 s at most                                                                              |
| Session, agent's own work, cost                 | 4.6 min, 3.5 min, $1.33                                       | 9.3 min, 6.4 min, $3.07 ($0.30 of it Leaf's hooks)                                                 |
| Longest steps, agent at work                    | review 81 s, mend 46 s, showing the diff and the restart 31 s | review 191 s, mend 104 s, questions 32 s                                                           |
| Decision                                        | don't merge, very sure                                        | don't merge, very sure                                                                             |

They would rather have **the Leaf side, slightly**: "B's page made the review and the fix
quicker to read and check, and its mend was more complete. A dug a little deeper, answered
more fully and made fewer slips at the end, so it is close." (A is plain, B is Leaf.) The step
that decided it was the mend: "B fixed the whole finding, including m_constr, restored the
weakened test, and showed the diff ready to check." They preferred Leaf for the review and the
mend, and plain for the questions and the decision.

## Where the time and money went

Each row is seconds of the agent's own work, then dollars at list prices. `costs.py` made the
table from the transcript, with `rows.json` saying which row each tool call belongs to.

- **Measured**: each model call's four token counts, the time each part was written and each
  command ended, and so both totals.
- **Worked out**: the split inside a call. Its output, thinking included, and its time are
  shared by the characters of each part. What it wrote to the cache goes to the row that
  brought those words in, so a guide's price is in row 1 and not in the row of the next call.
  Its cache reads go to row 9 for guides and saves, and otherwise to the rows of what it wrote.

|                                                                                       | plain            | Leaf                         |
| ------------------------------------------------------------------------------------- | ---------------- | ---------------------------- |
| 0. Writing the system prompt to the cache (Leaf's includes the `--help` slip)         | $0.04            | 5 s, $0.05                   |
| 1. Leaf's guides                                                                      |                  | 18 s, $0.33                  |
| 2. Reading and testing the change                                                     | 94 s, $0.77      | 114 s, $0.96                 |
| 3. Writing the page                                                                   |                  | 105 s, $0.49                 |
| 4. Leaf's commands                                                                    |                  | 51 s, $0.13                  |
| 5. Looking at pictures                                                                |                  | 1 s, $0.02                   |
| 6. Writing in the chat                                                                | 76 s, $0.30      | 37 s, $0.21                  |
| 8. The mend, without its page                                                         | 37 s, $0.22      | 56 s, $0.38                  |
| 9. Carrying the guides, and the saves                                                 |                  | $0.15, and $0.03             |
| **The session's own calls**                                                           | **208 s, $1.33** | **386 s, $2.77**             |
| 7. Turn-end checks: 5 calls, 4 with nothing to report, and the thread 1 of them wrote |                  | after the turns, 11 s, $0.30 |
| **Total**                                                                             | **$1.33**        | **$3.07**                    |

One long think, mostly about the change, put about 9 s in row 1 because the same call also
asked for a guide. Another put about 6 s of the mend in row 4.

**Saves**, in output tokens: first page 1,998, whole review 4,569, answers 1,500, mend 2,938,
decision 1,317, `charge` 603. Reading its own page again took 97 more.

**Leaf's commands**: init 1, check 5, start 1, data 2, task 5, state 8, thread 1. One was
refused, the first `leaf data set`, and run again in the next call. A search of
`references/page-layout.md` failed on its path and wasn't repeated.

**The trial repair**, about 25 s of row 2, was the agent's own idea. The check with
`--render` took 10 s and found nothing.

### How long each message waited

Seconds from the message reaching the session to the words being drawn.

| Message                             | plain: any words, then the answer | Leaf: any words, then the answer             |
| ----------------------------------- | --------------------------------- | -------------------------------------------- |
| Review the change                   | 41, then 82                       | 63, then 173 on the page and 193 in the chat |
| Three questions                     | 8, 27                             | 4, 34                                        |
| Mend it                             | 12, 48                            | 15, 105                                      |
| Show the diff; does a restart work? | 4, 33                             | asked with the mend                          |
| Decision and comment                | 13, 13                            | 24, 24                                       |
| Is `charge` must-fix?               | 6, 6                              | 26, 26                                       |

Leaf's last message was a harder one: it also asked whether the fix was really one word.

### Which of it is Leaf's own

Leaf's session cost $1.74 more. Rows 1, 3, 4, 5, 7 and 9 come to $1.46. The other $0.28 is
mostly more testing and a wider mend.

- **Leaf's own, $1.10**: guides $0.49 with carrying them, turn-end checks $0.30, answers and
  decisions written on the page as well as in the chat $0.16, commands $0.13, pictures $0.02.
  The refused command is under $0.01 of this.
- **The price of any page, $0.36**: the other saves, and carrying them.

### What I'd cut, first to last

The savings are worked out, as if everything else had stayed the same.

1. **The turn-end check: $0.30, and no waiting.** It found nothing four times. The fifth time it
   repeated the chat's question on the page, false claim included.
2. **Guides read before the first page: up to $0.16.** That is `authoring-questions.md`,
   `conversation-loop.md`, `authoring-revisions.md` and `leaf package list`, about 12,700
   tokens, if a review could do without them until later. The seconds can't be told apart from
   the rest of their calls.
3. **Answering in the chat before updating the page: no dollars, 37 s less waiting**: 15 s for
   the three questions, 15 s for the decision and 7 s for `charge`.
4. **The second check, with `--render`: about 13 s before the review reached the chat, and up to
   $0.04.**

## A slip in the run

While the person was with the plain side they ran `./chat B --help`, and the rig sent it to
the Leaf session as a message. That session answered with Claude Code's own help 155 seconds
before the request. The counts start at the request and leave the exchange out, except for its
few cents. It was decided to keep the run before the Leaf side's review had begun. `tools.py`
refuses such a message now.

## Faults the reviews found that `truth.md` doesn't have

Checked with `probe_found.py` on both commits.

|     | fault                                                                                                                                                                                                        | `master`     | `review`             | found by                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | -------------------- | ------------------------------- |
| F1  | Reading the results of a spin-polarized run without `lorbit`. `read_mag` still looks up `p['lorbit']` and `q['rwigs']`. **Blocks. Loud**, after the job has finished, and worse than most of the first list. | total moment | `KeyError: 'lorbit'` | both                            |
| F2  | `ALGO = F`, short for Fast, read and written again. **Quiet.**                                                                                                                                               | `ALGO = F`   | `ALGO = .FALSE.`     | both                            |
| F3  | `test_vasp_charge.py` still reads `float_params['nelect']`, in tests that are skipped without VASP.                                                                                                          | passes       | `KeyError`           | both, by reading                |
| F4  | `ENCUT = 400 !cutoff`, a comment with no space after its mark.                                                                                                                                               | `400.0`      | `ValueError`         | plain                           |
| F5  | Not the change's fault: writing the INCAR again after a restart sorts `MAGMOM` twice.                                                                                                                        | wrong        | wrong                | both, when asked about restarts |

## False claims

- Both first reviews said that `magmom=[1, 2, 3]` puts the moments on the wrong atoms. The
  line is unsorted, but without `ISPIN` VASP doesn't read it, so the moments are lost. The
  person's third question put both right. A1 of `truth.md` has the same mistake.
- Leaf's side said that mending `charge` "is a one-word change". With `.get` alone,
  `charge=1, nelect=9` writes `NELECT = 9`, where `master` raises an error (checked in a scratch
  copy). The plain side had said so in its first review. Leaf's turn-end check copied the claim
  into a question on the page 8 seconds later; the person caught it in the chat, and the agent
  then corrected itself and closed the thread.
