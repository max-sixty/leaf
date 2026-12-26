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
