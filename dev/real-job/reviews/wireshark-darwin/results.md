# `wireshark-darwin`, run 1: Leaf first, then plain

Leaf at `3d2438509`. The evidence is in `wireshark-darwin-leaf-plain-1/`, with its pictures.
Seconds count from the moment that side was asked. `truth.md` holds the faults W1 to W19.

|                                              | Leaf                                                                                                                                                                                                    | plain                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| a right account of the change can be read    | 83 s: Leaf's line above the prompt gave the page's address, and the page had the change's aim, the checks to come and the patch. The agent sent the address at 100 s, and the person opened it at 111 s | 103 s, in the chat with the whole review           |
| the first real fault, rightly told           | 267 s in the chat, 288 s on the page with three faults and their lines                                                                                                                                  | 78 s in the chat ("The write path corrupts files") |
| the whole review                             | 513 s on the page, 541 s in the chat                                                                                                                                                                    | 103 s                                              |
| faults of `truth.md` in the first review     | 16: all but W6, W12, W13                                                                                                                                                                                | 17: all but W6 and W13, with W12 in part           |
| faults standing at the end                   | 17: W13 came with the mend                                                                                                                                                                              | 17                                                 |
| real faults beyond `truth.md`                | 2 in the first review, 4 at the end                                                                                                                                                                     | 3 in the first review, 5 at the end                |
| false claims                                 | 0 of 28                                                                                                                                                                                                 | 1 of 27, in the first review; taken back at 153 s  |
| decision the person came to                  | don't merge, "very" sure: right                                                                                                                                                                         | don't merge, "very" sure: right                    |
| messages and words typed                     | 3 in the chat, 278 words                                                                                                                                                                                | 4 in the chat, 294 words                           |
| presses, approvals                           | 4, 0                                                                                                                                                                                                    | 0, 0                                               |
| words put in front of them, shown and in all | 11,169, 11,169                                                                                                                                                                                          | 3,114, 3,114                                       |
| minutes of reading and typing                | 55.5                                                                                                                                                                                                    | 20.9                                               |
| minutes waiting with nothing new, longest    | 3.6, 62 s                                                                                                                                                                                               | 1.2, 27 s                                          |
| whole session                                | 13.2 min, $4.60, of which Leaf's own calls $0.29                                                                                                                                                        | 4.7 min, $2.10                                     |
| would use tomorrow                           | Leaf, "slight"                                                                                                                                                                                          |                                                    |

The words shown on Leaf's side are an upper bound: the person pressed the button that opens
every file of the patch, and its code counts as words put in front of them.

## What took longest

Leaf: three waits of 58 s for its own build, and 50 s, 35 s and 30 s for its own builds and
test runs after that. It configured a build with AddressSanitizer at 14 s, before it had looked
in `build/`, and later built `master` too. The branch's build had stopped on a compiler
warning, seen only at 167 s. Plain looked in `build/run` at 29 s, found the change already
built, and used it with valgrind: its longest commands were 18 s and 7 s.

## In the person's words

- Why Leaf, slightly: "Both led me to the same decision with the same confidence, and both
  answered questions honestly by running things. A's evidence was stronger: comparison with
  master, a real plugin test, and wider suites. Its page let me read the code beside each
  finding and the fix without asking. B reached nearly the same review in well under half the
  time and in one screen of chat, so on a day when speed matters most I would happily use it."
- The step that decided: "Mend: A's diff was already there to read and it had been checked
  against more suites; the stronger evidence in the review pointed the same way."
- Against Leaf: "The final verdict took roughly ten minutes, clearly longer than B, though
  progress notes kept coming"; "The page is long. The first version missed the plugin override
  crash and filed the wrong-process bug under follow-up."
- Against plain: "It wrongly said the block-type override works; it crashes. It corrected this
  when I asked"; "To see the code behind a finding I would have had to look up the line
  myself"; "It described the change but didn't show the code, so I had to ask for the diff";
  "It ran only the one test file, not the other suites."

## The blind check

A fresh session marked all 55 claims, shuffled and without their side, and ran something for
53 of them: `wireshark-darwin-leaf-plain-1/blind-marks.json`. It found one false: plain's
"The plugin override does work for the block type 0x80000001". A plugin that registers it
aborts at startup, as both sides also saw for themselves when the person asked. Leaf's first
review said "Only the process block (0x80000001) has the plugin override", which is true of the
code but leads to the same mistake; Leaf put that right on the page at 627 s.

## Real faults that `truth.md` misses (a second list, made after the runs)

| fault                                                                                                                                | found by                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| a plugin that registers block 0x80000001 aborts the program at startup, since `g_free` is called on a static struct                  | both, when asked                                            |
| a plugin that claims one of the new option codes is never called, where `master` calls it                                            | both, first review                                          |
| an 8-byte option 32769 makes the whole file unreadable; `master` skips it                                                            | both, first review; Leaf also for an empty 0x80000001 block |
| capturing live from two Darwin sources names the wrong process, and saving a joined file makes the wrong name permanent (more of W9) | both the saving, Leaf alone the live case, when asked       |
| the filter names `dpeb_id` and `edpeb_id` became `dpib_id` and `edpib_id`, which breaks saved filters                                | plain, first review                                         |

## After the mend

- Leaf's page: the title says that the save corruption is fixed, a section "Fixed: saving no
  longer ruins a Darwin capture" shows the mend's diff, and the finding left the list of
  problems. But "The whole patch" at the foot of the page is still the commit without the mend:
  `leaf-page-left.txt:2383` has the faulty line
  `return WS_PADDING_TO_4(strlen(optval->stringval));`, and nothing there says so.
- Plain: the first review stays above in the scrollback, as in any chat. The last comment says
  "Save corruption: fix available".

## What went against Leaf, and what in Leaf led there

1. **The whole review came at 513 s against 103 s, with no more real faults in it.** Most of
   it is the agent's own build of a project that was already built. Nothing in Leaf's text asks
   for one. `skills/leaf/SKILL.md`, "Author the page", does say to put up the change first "since
   the project's own checks take minutes", and that the verdict comes "once the last result is
   in", so a slow check holds the verdict back. Sure of the times; unsure how much of the cause
   is Leaf's text and how much is chance, from one run.
2. **What the agent suspected at 79 s wasn't put in front of the person.** "Reading turned up
   several suspected defects" stood in the chat, and the page that went up 2 s later said "No
   verdict yet" and named none of them. The same passage of `SKILL.md` asks for findings when
   "you've confirmed a finding" and has no place for one that is only suspected. Plain wrote the
   same kind of thing in the chat at 78 s: "Two more cases need a memory checker: the DPIB freed
   on a read error, and a UUID option that isn't 16 bytes". Sure.
3. **"The whole patch" leaves out the mend and doesn't say so.** `packages/diff/instructions/author.md:30`
   gives the producer `<base>...<head>`, which reads commits only, and the person had
   asked for no commit. In the `omnibus-sentinel` run the mend was committed and the patch was
   fresh. Sure.
4. **3.6 times the words and 2.2 times the money.** 42 model calls against 19. Leaf's page
   shows each finding with its lines, its output and a note; plain gives a line number.

## Where the extra time and money went

|                                      | plain, s | plain, $ | Leaf, s |  Leaf, $ |
| ------------------------------------ | -------: | -------: | ------: | -------: |
| 1. reading Leaf's guides             |        0 |        0 |      14 |     0.35 |
| 2. reading and testing the change    |      114 |     1.37 |     472 |     2.22 |
| 3. writing the page, 9 calls         |        0 |        0 |     101 |     0.59 |
| 4. Leaf's commands                   |        0 |        0 |      44 |     0.13 |
| 5. looking at the page's pictures, 6 |        0 |        0 |       7 |     0.14 |
| 6. writing in the chat               |       67 |     0.35 |      34 |     0.30 |
| 7. Leaf's own calls after a turn, 4  |        0 |        0 |       0 |     0.29 |
| 8. the mend                          |       62 |     0.38 |      59 |     0.27 |
| 9. carrying rows 1 and 3             |        0 |        0 |       0 |     0.31 |
| the person reading and typing        |       36 |        0 |      58 |        0 |
| **all**                              |  **280** | **2.10** | **789** | **4.61** |

The page, by the second the call began, its output tokens and its seconds: first save at 65
(1,732; 13.7 s), the first findings at 269 (2,694; 12.5), 425 (1,300; 8.2), the verdict at 493
(2,817; 23.3), 525 (271; 1.8), 532 (212; 1.9), the answers at 614 (2,012; 15.8), the mend at
715 (2,331; 17.9), the decision at 767 (657; 6.1).

Refused and run again: `leaf data set` before the page was saved, the same refusal as in
`omnibus-sentinel`. The second try cost about 1 s and $0.01, but came 17 s later, so the page
that was up at 81 s had no diff until 98 s. The person opened it at 111 s. Leaf's own calls ran
beside the session, 0.6 to 1.0 s each, and held nothing up; none of the four added anything.

Of Leaf's extra $2.51 and 509 s:

- **Row 2: $0.84 and 358 s, so 70% of the time.** The agent built the project again with
  AddressSanitizer, and `master` too, and waited; plain used the build it found. Commands took
  209 s before the review against 12 s. No line of Leaf asks for the builds, so I count this as
  the agent's choice.
- **Rows 1, 3, 4, 5, 7 and 9: $1.82 and 167 s.** Leaf's own are the guides with their carrying
  ($0.35 and about $0.26), its commands, and its calls after a turn ($0.29). The price of any
  page is most of row 3 and its carrying.
- The mend, the chat and the person's own time make up the rest: $0.16 less than plain, 16 s
  less.
- **Second copies**: the answers to the three questions went on the page (19 s with their
  check, about $0.11) and in the chat (381 words, 7 s). A sixth of the chat's words there stand
  on the page in the same runs of four words or more. Two findings on the page were wrong or
  misplaced and needed the edit.

| what I would cut, in this order                                                                                                                             |   s |    $ |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --: | ---: |
| the check at a turn's end; it added nothing in four turns                                                                                                   |   0 | 0.29 |
| the answers written out on the page, keeping only the lines they correct: at most                                                                           |  19 | 0.11 |
| four things this review seems not to have needed: `SOUL.md`, `authoring-evidence.md`, `conversation-loop.md` and the package list's JSON, 26,500 characters |   1 | 0.14 |

The second row's seconds are measured and the rest is worked out. All three together would
have saved about 3% of the session's time and 12% of its cost. Using the build that was there
would have saved far more, up to the 197 s between the two sides' commands before the review.

How it is counted: `../spend.py` with the `spend-*.json` beside the evidence. Measured: every
second (the transcript's own times) and every dollar (each call's own usage at list prices),
so the rows add up to the session. Worked out: how a call that did two things is shared
between rows (by the length of what it wrote; a command that both saved the page and ran
Leaf was split by hand), and which text a cache write held (by length). A cache write goes to
the row that brought the text in. Cache reads of rows 1 and 3 are row 9, and all other cache
reads, Claude Code's own prompt among them, go to the row of the call that read them. An
error of a few cents between two rows is possible, but none in a total.

## How long the person waited for an answer

| message, sent at             | plain: first words, the answer | Leaf: first words, the answer                                                                      |
| ---------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| the request                  | 30 s, 103 s                    | 19 s in the chat ("I'll start a build now"), 81 s for the change on the page, 513 s for the review |
| three questions              | 17 s, 41 s                     | 66 s on the page and 69 s in the chat, 76 s                                                        |
| mend it                      | 23 s, 69 s                     | 28 s, 82 s on the page and 93 s in the chat                                                        |
| show the diff                | 17 s, 17 s                     | not asked; it was on the page                                                                      |
| the decision and the comment | 16 s, 16 s                     | 23 s, 23 s                                                                                         |

"First words" say what the agent is about to do or has seen; "the answer" is what was asked for.
