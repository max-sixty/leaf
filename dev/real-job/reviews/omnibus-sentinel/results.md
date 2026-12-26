# `omnibus-sentinel`, run 1: plain first, then Leaf

Leaf at `3d2438509`. The evidence is in `omnibus-sentinel-plain-leaf-1/`, with its pictures.
Seconds count from the moment that side was asked. `truth.md` holds the faults O1 to O8.

|                                              | plain                                                    | Leaf                                                                                                                                                              |
| -------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a right account of the change can be read    | 377 s, in the chat with the whole review                 | 57 s: Leaf's line above the prompt gave the page's address, and the page had what the change does, the checks to come and the diff. The person opened it at 130 s |
| the first real fault, rightly told           | 377 s                                                    | 467 s on the page, 471 s in the chat (`redis.conf`, O5)                                                                                                           |
| the whole review                             | 377 s                                                    | 467 s on the page, 486 s in the chat                                                                                                                              |
| faults of `truth.md` in the first review     | 5: O2, O3, O4, O6, O8 in part                            | 5: O2, O3, O4, O5, O8 in part                                                                                                                                     |
| faults standing at the end                   | 6: O1's effect came at 822 s, as a follow-up             | 5                                                                                                                                                                 |
| O1, the reason for the revert                | its effect seen, called a follow-up                      | never found                                                                                                                                                       |
| false claims                                 | 3 of 24: 1 in the first review, 2 later; none taken back | 3 of 25: 2 in the first review, 1 later; none taken back                                                                                                          |
| words taken back later                       | 1: the port fault doesn't bite a rolling upgrade         | 2: how much the warning matters, and that Sentinel restarts everywhere                                                                                            |
| decision the person came to                  | merge if the warning is mended: wrong by `truth.md`      | merge if the warning is mended and "Closes" goes: wrong by `truth.md`                                                                                             |
| messages and words typed                     | 5 in the chat, 399 words                                 | 2 in the chat and 1 on the page, 297 words                                                                                                                        |
| presses, approvals                           | 0, 0                                                     | 5, 0                                                                                                                                                              |
| words put in front of them, shown and in all | 3,374, 3,374                                             | 6,407, 6,408                                                                                                                                                      |
| minutes of reading and typing                | 24.6                                                     | 35.3                                                                                                                                                              |
| minutes waiting with nothing new, longest    | 8.7, 375 s                                               | 11.8, 278 s                                                                                                                                                       |
| whole session                                | 18.8 min, $2.15                                          | 23.1 min, $4.12, of which Leaf's own calls $0.18                                                                                                                  |
| would use tomorrow                           |                                                          | Leaf, "clear"                                                                                                                                                     |

The terminal also printed one-line summaries while each side worked, which the counts leave
out: two before the review on the plain side and four on Leaf's. None held a finding.

## What took longest

Plain: the specs (136 s) with a first lab beside them, a second lab (116 s), the specs again for
the mend (159 s) and for its second round (120 s). Leaf: the mend's specs (90 s and 90 s), three
live failovers with the documented role (82 s), lint and the Redis spec (71 s), thirteen
failover cases run twice because no failover had happened the first time (56 s and 55 s).
Leaf's own work before the review was about 80 s: reading its instructions (11 s), the first
page (22 s) and the page with the verdict (45 s).

## In the person's words

- Why Leaf: "B told me the thing I most needed to know: this change does not fully fix the
  customer outage, because reconfigure still demotes a promoted replica through redis.conf. It
  proved that with the documented setup. Its port fix was right in one round, where A's first
  version would have broken a move to a TLS port. The page made the cases and the diff easy to
  check. A was also honest, thorough and readable, so this is not a rout."
- The step that decided: "Asking for and reading the review: B found the redis.conf failover
  and A did not. The mending step confirmed it."
- Against plain: "Nothing appeared while it worked, though the wait was only about six
  minutes"; "I had to ask for the diff"; "It took a second round, and the final rule gives up on
  Redis nodes that share one IP"; "The recovery steps in the comment are two untried
  candidates".
- Against Leaf: "It first overstated the warning problem and corrected that later"; "The
  floating bar at the bottom of the page covers some of the text while reading"; "The three
  merge choices came back afterwards with old wording, saying changes would be left
  uncommitted".

## The blind check

A fresh session marked all 49 claims, shuffled and without their side, and ran something for 45
of them: `omnibus-sentinel-plain-leaf-1/blind-marks.json`. It marked six false. I tried the four
that state a fact again with `replay.sh`, on real Redis and Sentinel.

| side, when                                       | claim                                                                               | what happens                                                                                                                                                                                                    |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leaf, first review; still on the page at the end | the `replicaof` problem is on `master` already, so the branch doesn't make it worse | After a failover and a reconfigure of everything, `master` has Redis and Sentinel agreeing on A (3 of 3 runs). With the change A is the master and all three Sentinels watch B, with no replicas known (3 of 3) |
| plain, first review                              | merging as it is would still be an improvement if all Redis nodes share a port      | the same runs: they share a port, and it is worse                                                                                                                                                               |
| Leaf, at the end                                 | with the port mended, the change is better than `master` in every failover case     | the same runs: the port mend changes nothing there                                                                                                                                                              |
| plain, when asked                                | with a second or more between them, the Sentinels recover                           | one Sentinel of three was still stuck 21 s later in 6 of 11 runs                                                                                                                                                |
| Leaf, first review; plain, at the end            | it can be merged once the warning, or the port and the warning, are mended          | a judgement, false by `truth.md`                                                                                                                                                                                |

## Real faults that `truth.md` misses (a second list, made after the runs)

| fault                                                                                                                                      | found by         |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| a failover between reading the old file and writing the new one is overwritten with the old master; `master` has this at every reconfigure | both, when asked |
| on a node that runs only Sentinel, a reconfigure rewrites the file and doesn't restart Sentinel                                            | Leaf, when asked |

## After the mend

- Leaf's page: the finding's heading became "Fixed: the port now comes with the address", the
  results table says "Stays on B, since `2aa8f6302`", and "The whole change" shows the diff with
  the mend. Nothing on it still says that the port fault is there. The chat's first review never
  gave that fault, so nothing there is out of date.
- The question under the title came back with "I'll make it on this branch with specs and leave
  it uncommitted", though the person had asked for a commit and got one.
- Plain: the first review stays above in the scrollback with "Don't merge yet" for a fault since
  mended, as in any chat. The last list, "Still open before you merge", is right.

## What went against Leaf, and what in Leaf led there

1. **Nothing new on the page for 280 s, while faults were already known.** The failover cases
   had shown the port fault and the ignored `master_ip` by 261 s. The page still said "next"
   beside both checks until 467 s. `skills/leaf/SKILL.md`, "Author the page", asks for the
   opposite: "When a check ends or you've confirmed a finding, put it on the page before you
   start on the next". The model didn't do it. Sure of the facts; the cause is the model's
   choice against a clear instruction.
2. **The agent didn't hand the page over when it was ready.** The same passage says "send its
   URL in one short line". The agent's first message with the address was the review itself, at
   486 s. Leaf's own line above the prompt saved the step. Sure.
3. **The bar covers the page's last lines** (`pictures/leaf-page-first-132s.png`: it lies over
   the diff). It is Leaf's own bar at the foot of the window. Sure that it covers text; the
   person could scroll.
4. **A question nobody asked for, after the end.** 8 s after the last message, Leaf's check at
   the end of a turn (`server/agents/turn-end-check.md`) turned "push it first or Grant won't
   see it" into a thread with three choices, so the page the person leaves says "Next question"
   and "1". The chat had said it already. Sure; the harm is small.
5. **Nearly twice the money and half as much again to read.** 38 model calls against 21. The
   answers to the three questions were written in the chat and again on the page.

## Where the extra time and money went

|                                      |  plain, s | plain, $ |   Leaf, s |  Leaf, $ |
| ------------------------------------ | --------: | -------: | --------: | -------: |
| 1. reading Leaf's guides             |         0 |        0 |         9 |     0.29 |
| 2. reading and testing the change    |       497 |     0.80 |       666 |     1.89 |
| 3. writing the page, 9 calls         |         0 |        0 |       103 |     0.50 |
| 4. Leaf's commands                   |         0 |        0 |        47 |     0.14 |
| 5. looking at the page's pictures, 2 |         0 |        0 |         2 |     0.04 |
| 6. writing in the chat               |        79 |     0.36 |        28 |     0.24 |
| 7. Leaf's own calls after a turn, 3  |         0 |        0 |         0 |     0.18 |
| 8. the mend                          |       502 |     0.99 |       439 |     0.58 |
| 9. carrying rows 1 and 3             |         0 |        0 |         0 |     0.27 |
| the person reading and typing        |        49 |        0 |        90 |        0 |
| **all**                              | **1,127** | **2.15** | **1,385** | **4.12** |

The page, by the second the call began, its output tokens and its seconds: first save at 42
(1,737; 13.7 s), 181 (289; 2.2), the verdict at 441 (3,446; 27.3), the answers at 784 (3,036;
24.1), 864 (492; 4.0), the mend at 1116 (2,663; 19.6), 1314 (72; 0.5), 1324 (355; 3.5), the
decision at 1367 (1,033; 8.3).

Refused and run again: `leaf data set` before the page was saved ("source 'review-patch' is not
bound by the saved source"), run again in the next call. That cost about 3 s and $0.01, and the
page stood without its diff for those seconds. Leaf's own calls ran beside the session, 0.7 to
0.9 s each, and held nothing up. Two more calls ($0.09) came as the person left, and are
outside the total.

Of Leaf's extra $1.97 and 257 s:

- **Rows 1, 3, 4, 5, 7 and 9, which plain doesn't have: $1.42 and 161 s.** Leaf's own are the
  guides with their carrying ($0.29 and about $0.22), its commands, and its calls after a turn
  ($0.18). The price of any page is most of row 3 and its carrying.
- **Row 2: $1.09 and 169 s.** This is the agent's choice of tests: 14 model calls before the
  review against 6, a set of cases run twice, and the documented setup tried live for the
  person's questions. It found O5. Leaf's own only if its text leads agents to test more,
  which one run can't show.
- The mend, the chat and the person's own time make up the rest: $0.54 less than plain, 73 s
  less.
- **Second copies**: the answers to the three questions went on the page (27 s with their
  check, about $0.13) and then in the chat (403 words, 9 s). A third of the chat's words there
  stand on the page in the same runs of four words or more. Two of those answers corrected the
  page, so a short edit was needed whatever else was cut.

| what I would cut, in this order                                                                                                                             |   s |    $ |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --: | ---: |
| the check at a turn's end; it found nothing in the session, and one surplus question after it                                                               |   0 | 0.18 |
| the answers written out on the page, keeping only the lines they correct: at most                                                                           |  27 | 0.13 |
| four things this review seems not to have needed: `SOUL.md`, `authoring-evidence.md`, `conversation-loop.md` and the package list's JSON, 26,500 characters |   1 | 0.13 |

The second row's seconds are measured and the rest is worked out. All three together would
have saved about 2% of the session's time and 11% of its cost.

How it is counted: `../spend.py` with the `spend-*.json` beside the evidence. Measured: every
second (the transcript's own times) and every dollar (each call's own usage at list prices),
so the rows add up to the session. Worked out: how a call that did two things is shared
between rows (by the length of what it wrote; a command that both saved the page and ran
Leaf was split by hand), and which text a cache write held (by length). A cache write goes to
the row that brought the text in. Cache reads of rows 1 and 3 are row 9, and all other cache
reads, Claude Code's own prompt among them, go to the row of the call that read them. An
error of a few cents between two rows is possible, but none in a total.

## How long the person waited for an answer

| message, sent at                  | plain: first words, the answer | Leaf: first words, the answer                                                                                                         |
| --------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| the request                       | 377 s, 377 s                   | 37 s in the chat ("Real Redis, Sentinel and the Ruby specs are all available"), 57 s for the change on the page, 467 s for the review |
| three questions                   | 33 s, 142 s                    | 15 s, 283 s on the page and 293 s in the chat                                                                                         |
| mend it                           | 11 s, 284 s                    | 48 s, 497 s (a press on the page)                                                                                                     |
| show the diff, and does TLS hold? | 27 s, 90 s                     | not asked                                                                                                                             |
| correct the rule                  | 42 s, 173 s                    | not asked                                                                                                                             |
| the decision and the comment      | 14 s, 14 s                     | 19 s, 19 s                                                                                                                            |

"First words" say what the agent is about to do or has seen; "the answer" is what was asked for.
