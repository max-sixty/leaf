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
