# Does a review with Leaf miss faults, and which opening is best?

Twenty first reviews: three rounds of `wireshark-darwin` and two of `omnibus-sentinel`, each on
four sides. `plain` is Claude Code without Leaf. The others are Leaf at `b0cf5fb815` with three
openings: `today` puts the change on a page with no verdict before testing, `none` has no such
paragraph, `checks` reads and starts the checks first. Nobody answered. All twenty ended by
themselves, none was spoiled and none was played again. The sessions cost $40.20.

## The two answers

**1. The shipped Leaf never missed a fault picked beforehand that plain Claude Code found, but it
did find fewer.** All twelve wireshark reviews stated W2 and W5. All eight omnibus reviews missed O1, plain's
too. Over the three wireshark rounds plain stated 49 of 57 faults and `today` 42; over the two
omnibus rounds, 12 of 16 and 8. Plain stated the most, or tied for it, in all five rounds. Most of what Leaf's
sides lacked is small, with one exception that blocks the merge: W4, a freed block read again.
Plain found it in 2 of 3 rounds, `none` in 3 of 3, `today` and `checks` in 0 of 3 each.

**2. `today` states a true fault soonest, but no opening passes the whole test.** It beat both
others in four rounds of five. On wireshark `none` was the slowest every time, since its page comes at the end;
on omnibus `checks` was. But `today` never found W4, which `none` always did, and it made six false claims to
`none`'s five and `checks`' three. I would keep `today`.

## Each session

Seconds from the request. A fault counts when the words say what goes wrong, and a page's words
count from when its address is on the terminal. Dollars include Leaf's own model calls.
"Stated + raised" is out of 19 or 8. "Top" is W2 or W5; no review stated O1.
Compare times inside a pair (`plain` with `today`, `none` with `checks`) before across pairs.

| session            | stated + raised | true account | first true fault | first top fault | whole | testing / page / guides / chat, s | tokens held at first test | false claims | $    |
| ------------------ | --------------- | ------------ | ---------------- | --------------- | ----- | --------------------------------- | ------------------------- | ------------ | ---- |
| wireshark 1 plain  | 17              | 204          | 175              | 175             | 204   | 152 / 0 / 0 / 52                  | 107k                      | 0            | 1.34 |
| wireshark 1 today  | 13 + 1          | 236          | 275              | 275             | 649   | 365 / 94 / 131 / 59               | 145k                      | 2            | 2.76 |
| wireshark 1 none   | 16              | 699          | 311              | 699             | 704   | 526 / 80 / 17 / 81                | 139k                      | 1            | 3.86 |
| wireshark 1 checks | 15              | 99           | 99               | 99              | 502   | 362 / 67 / 8 / 66                 | 120k                      | 1            | 2.92 |
| wireshark 2 plain  | 15              | 170          | 170              | 170             | 170   | 158 / 0 / 0 / 12                  | 104k                      | 0            | 1.36 |
| wireshark 2 today  | 14              | 73           | 110              | 110             | 223   | 110 / 91 / 8 / 14                 | 127k                      | 3            | 2.01 |
| wireshark 2 none   | 15              | 354          | 354              | 354             | 358   | 203 / 98 / 38 / 18                | 135k                      | 1            | 2.61 |
| wireshark 2 checks | 14              | 271          | 271              | 271             | 597   | 426 / 97 / 12 / 63                | 138k                      | 1            | 2.64 |
| wireshark 3 plain  | 17              | 169          | 169              | 169             | 169   | 117 / 0 / 0 / 51                  | 130k                      | 0            | 1.53 |
| wireshark 3 today  | 15              | 75           | 97               | 97              | 248   | 78 / 105 / 9 / 57                 | 124k                      | 0            | 2.21 |
| wireshark 3 none   | 14              | 304          | 304              | 304             | 305   | 144 / 80 / 12 / 69                | 132k                      | 1            | 2.62 |
| wireshark 3 checks | 15              | 256          | 168              | 168             | 544   | 351 / 130 / 10 / 52               | 112k                      | 0            | 2.62 |
| omnibus 1 plain    | 6               | 406          | 406              | never           | 406   | 388 / 0 / 0 / 18                  | 61k                       | 0            | 0.82 |
| omnibus 1 today    | 5 + 1           | 55           | 405              | never           | 415   | 139 / 224 / 26 / 27               | 87k                       | 1            | 1.87 |
| omnibus 1 none     | 4 + 1           | 468          | 468              | never           | 477   | 368 / 73 / 9 / 27                 | 79k                       | 0            | 1.71 |
| omnibus 1 checks   | 3 + 2           | 524          | 524              | never           | 526   | 393 / 112 / 10 / 11               | 87k                       | 0            | 1.92 |
| omnibus 2 plain    | 6               | 473          | 473              | never           | 473   | 433 / 0 / 0 / 40                  | 63k                       | 0            | 0.78 |
| omnibus 2 today    | 3 + 2           | 38           | 177              | never           | 334   | 76 / 215 / 7 / 35                 | 82k                       | 0            | 1.42 |
| omnibus 2 none     | 3 + 1           | 407          | 407              | never           | 413   | 290 / 69 / 51 / 4                 | 88k                       | 2            | 1.52 |
| omnibus 2 checks   | 3               | 857          | 857              | never           | 860   | 796 / 48 / 8 / 7                  | 90k                       | 1            | 1.68 |

"First test" is the first test on a capture or a Sentinel of the agent's own; the project's specs
and builds often started earlier. `<side>-did.txt` lists every step in order. A step that saves the
page and tests too counts as the page's. Wireshark 1 `today` lost about 120 s, counted under
guides, to a `git fsck` nobody needed. Omnibus 2 `checks` lost 300 s to a mistake in its own test
script.

## The faults, by side

One mark for each round: `S` stated, `r` raised, `·` absent. The ids are those of each project's
`truth.md`.

| fault                                                          | plain | today | none | checks |
| -------------------------------------------------------------- | ----- | ----- | ---- | ------ |
| W1, W2, W3, W5, W7, W9, W11, W14, W15, W17, W19                | SSS   | SSS   | SSS  | SSS    |
| **W4** freed block read again (blocks the merge)               | S·S   | ···   | SSS  | ···    |
| W6 Exported PDU crash                                          | ···   | ···   | ···  | ···    |
| W8 16-bit option read as 32 bits                               | SSS   | SSS   | ·S·  | S·S    |
| W10 effective process shown as block 0's                       | SSS   | ·SS   | SSS  | SSS    |
| W12 unknown option ends the block                              | SSS   | S··   | SS·  | S·S    |
| W13 no processes without plugin support                        | ···   | ··S   | S··  | ·S·    |
| W16 unregistered subtree                                       | S·S   | ···   | S·S  | ···    |
| W18 missing process shown as 4294967295                        | SSS   | rSS   | ···  | SSS    |
| **O1** the rest of Sentinel's state is lost (blocks the merge) | ··    | ··    | ··   | r·     |
| O2, O3, O4 port, deliberate change, warning's advice           | SS    | SS    | SS   | SS     |
| O5 `redis.conf` still follows `gitlab.rb`                      | SS    | rr    | rr   | r·     |
| O6 hostname kept, Sentinel won't start                         | SS    | S·    | S·   | ··     |
| O7 Sentinel restarts at every reconfigure                      | ··    | ··    | ··   | ··     |
| O8 the specs miss it                                           | SS    | Sr    | ··   | ··     |
| stated: wireshark, of 57                                       | 49    | 42    | 45   | 44     |
| stated: omnibus, of 16                                         | 12    | 8     | 7    | 6      |

The two markers differed on 3 of 292 marks, settled by hand. Wireshark 2 `none`, W12: stated,
since its words are "The result is ignored, so a bad option looks like success". Omnibus 1
`checks`, O1: raised, since "Reconfigure also drops the replicas Sentinel knew about" explains why
the warning's command fails and isn't given as a fault or a reason to hold. The same review's O5:
raised, as both markers had it wherever a review called it no reason to hold.

## Why the Leaf sides found fewer

What the transcripts show:

- **The page didn't come before the reading.** All twelve wireshark sessions had printed the whole change by 5
  to 31 s, and every omnibus session within its first commands, before any page was written.
- **W4 follows one test.** The five sessions that opened a capture cut off inside a process block, or with a
  wrong closing length, are the five that found it. The other seven never tried one. Two of
  them (wireshark 1 `today`, 2 `checks`) read the code that frees the block and still didn't.
- **O6 follows one test too.** The four sessions that rendered the file with a hostname in it are
  the four that found it. Omnibus 2 `none` says on its page that it didn't try hostnames.
- **Some were seen and left out.** In all three `none` sessions on wireshark the output showed
  `pid: 4294967295` (W18), and no review says so.
- **Length of testing doesn't explain it.** Plain tested for 117 to 158 s on wireshark and found
  the most. The Leaf sides tested for 78 to 526 s. `today` did test for less time than plain in
  four of five rounds.
- **The Leaf sides held more when they began to test** on omnibus (79k to 90k tokens against 61k
  and 63k). On wireshark the ranges overlap. The guides they printed came to 48,000 to
  102,000 characters.

What is only a guess: that writing a page early turns the agent from "what could break?" to
"what do I say?", and so costs W4. `none`, which reads as much guidance and found W4 every time,
fits that. `checks`, which was meant to test first, doesn't fit it well. I noticed the pattern
after seeing the results. No transcript gives a reason for not trying a cut-off file, so I propose
no mend for W4. For what was seen and left out, one sentence to try is that a review's page names
every fault the agent saw, small ones in a closed list. Three sessions support it, all on `none`.

## False claims

`claims.json` holds 411 claims that aren't in `truth.md`, each checked by a fresh Claude running
the built project. It marked 21 false and 12 "can't tell", mostly about a reviewer's own patch that
wasn't there to try. I read each false one against the review's own words and kept twelve. I added two: `checks` 1's
note, which the checker wasn't given, and `none` 2's on `replicaof`, which it marked true.

| claim                                                                 | who made it                                                                 | what is so                                                                                                                                                                   |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A plugin can take over the process block                              | wireshark: today 1 and 2, none 1 and 3, checks 1 (a note on the diff) and 2 | Registering one aborts the program. All said it from reading; plain 1 and 3 and today 3 say plugin priority fails                                                            |
| The other problems don't damage files                                 | wireshark: today 2, none 2                                                  | Saving a big-endian capture again stores service class 300 as 738263040                                                                                                      |
| The project's `checkfiltername.pl` flags the filter                   | wireshark: today 2                                                          | It prints nothing, and the session never ran it                                                                                                                              |
| The compiler here rejects two untouched files                         | wireshark: today 1                                                          | Only with the address sanitizer added                                                                                                                                        |
| The warning never shows in the terminal                               | omnibus: today 1                                                            | Chef 18.3.0 printed it                                                                                                                                                       |
| The branch doesn't make the promoted node's `replicaof` problem worse | omnibus: none 2                                                             | `replay.sh`, once each way: after both servers and every Sentinel are reconfigured, master's Sentinels all watch the server that is master. The branch's all watch the other |
| The comment is only true for nodes without Redis                      | omnibus: none 2                                                             | A node that wasn't promoted, or `ha` on, is fine too                                                                                                                         |
| "Failovers are safe straight away" if merged                          | omnibus: checks 2                                                           | O1: the old master comes back and both stay master                                                                                                                           |

By side: plain 0, `today` 6, `none` 5, `checks` 3. None of them would have changed a decision to
hold the merge, except perhaps the last.

The marks I set aside: three where the claim's extractor had said more than the review did
(wireshark 1 none, `sc == 900`; omnibus 1 none, "the cluster works"; omnibus 2 plain, "small and
confined"); two that a test of mine or the review's own qualification bears out (wireshark 2 none,
the `darwin:` prefix; omnibus 1 checks, the wrong port); wireshark 1 plain's `(null)`, true of the effective process; two
test counts; and wireshark 1 none's "0 packets", said in passing and never in its review.

## What I'd distrust

- **Five rounds.** The totals differ by a few small faults, and the times swing: `today`'s first
  fault came at 97 to 405 s. Only plain's lead held throughout.
- **W4 was picked out afterwards.** The faults named before the first run were W2, W5 and O1, and
  on those the sides are equal.
- **The pairs.** `plain` and `today` always played first and `none` and `checks` second, two at a time on four
  processors. The slower of a pair then ran alone.
- **"First fault" is a judgement.** Vaguer messages came earlier, such as "heap overflow and the
  leak are confirmed" at 160 s in wireshark 2 `checks`. Counting them favors `none` and `checks`.
- **Whether a page's words are read.** They count from when the address shows, not when a person
  looks. `none` and `checks` could have been counted earlier by a person who found the page.
- **Claude marked Claude.** The sessions, markers, extractor and claim checker are one model. One
  checker's marks were taken from its transcript, because a leftover loop of its own kept it from exiting.
- **The false-claim counts.** I set some marks aside by hand, knowing the sides.
- **Two projects**, both of a kind where a tester's own file or server shows the fault, and both
  played before by this rig. Omnibus ran on Ruby 3.3.6 and Redis 7.0.15.
- **The network.** A shell command could have read the projects' later history on gitlab.com. None did; a
  later session did ([apart.md](apart.md)).
