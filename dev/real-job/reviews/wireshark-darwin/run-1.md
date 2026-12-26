# `wireshark-darwin`, run 1: Leaf first, then plain

Leaf at `3d2438509`. The evidence is in `wireshark-darwin-leaf-plain-1/`, with its pictures.
Seconds count from the moment that side was asked. `truth.md` holds the faults W1 to W19.

| | Leaf | plain |
| --- | --- | --- |
| a right account of the change can be read | 83 s: Leaf's line above the prompt gave the page's address, and the page had the change's aim, the checks to come and the patch. The agent sent the address at 100 s, and the person opened it at 111 s | 103 s, in the chat with the whole review |
| the first real fault, rightly told | 267 s in the chat, 288 s on the page with three faults and their lines | 78 s in the chat ("The write path corrupts files") |
| the whole review | 513 s on the page, 541 s in the chat | 103 s |
| faults of `truth.md` in the first review | 16: all but W6, W12, W13 | 17: all but W6 and W13, with W12 in part |
| faults standing at the end | 17: W13 came with the mend | 17 |
| real faults beyond `truth.md` | 3 in the review or when asked, and 1 more nobody else saw | 3 in the review or when asked |
| false claims | @FALSE_L@ | @FALSE_P@ |
| decision the person came to | don't merge, "very" sure: right | don't merge, "very" sure: right |
| messages and words typed | 3 in the chat, 278 words | 4 in the chat, 294 words |
| presses, approvals | 4, 0 | 0, 0 |
| words put in front of them, shown and in all | 11,169, 11,169 | 3,114, 3,114 |
| minutes of reading and typing | 55.5 | 20.9 |
| minutes waiting with nothing new, longest | 3.6, 62 s | 1.2, 27 s |
| whole session | 13.2 min, $4.60, of which Leaf's own calls $0.29 | 4.7 min, $2.10 |
| would use tomorrow | Leaf, "slight" | |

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
