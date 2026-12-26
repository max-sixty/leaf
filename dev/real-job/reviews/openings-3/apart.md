# Does a separate reviewer get a Leaf review back to `plain`'s faults?

`apart` is Leaf at `026bad92e0`, which differs from `today` in one paragraph of
`skills/leaf/SKILL.md`: a subagent reviews from the person's request alone, without Leaf's guides, while
the session puts the change on a page; then the session puts every finding on the page. It was played
three times on each project, with one more round of `plain` and `today` on omnibus-sentinel so that every
side there has three. [results.md](results.md) says how a session is played and marked, and
[why.md](why.md) why the other openings left faults out.

## The answer

**No. `apart` finds as much as `plain` on one project and loses a whole review on the other, and it misses all
three bars taken over both.**

| the bar                                  | `apart`                                                                                                            | met?              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------- |
| faults stated level with `plain`'s       | wireshark 50 of 57, against 49; omnibus 13 of 24, against 17 and `today`'s 12                                      | on wireshark only |
| no more false claims than `plain`        | wireshark 1, 1 and 3; omnibus none. `plain` made none in five earlier rounds and 1 in omnibus 3                    | no                |
| the whole review no later than `today`'s | wireshark 459, 611 and 752 s, against 649, 223 and 248; omnibus 584 s, never and 1,202 s, against 415, 334 and 377 | no                |

The omnibus total is one lost review. In round 4 the subagent was still running tests of its own at the
25-minute limit, so the page never got a verdict or a fault. In the two rounds that finished, `apart`
stated 6 of 8 each time, as `plain` does, plus one that it read in the project's later history.

What works is the review itself. On the capture change `apart` stated 17, 17 and 16 of 19, where `today`
stated 13, 14 and 15, and **no listed fault that a subagent stated was missing from its page or softened
there**. What fails is time: the subagent says nothing until it has finished, and nothing bounds it.

## Each session

Seconds from the request. `plain` and `today` in rounds 1 and 2 of omnibus and 1 to 3 of wireshark are in
[results.md](results.md).

| session           | stated + raised | change on the page | subagent's report | first true fault | whole | false claims | $: parent | $: subagent | $: all, with Leaf's own calls |
| ----------------- | --------------- | -----------------: | ----------------: | ---------------: | ----: | -----------: | --------: | ----------: | ----------------------------: |
| omnibus 3 plain   | 5               |                    |                   |              483 |   483 |            1 |      0.94 |             |                          0.94 |
| omnibus 3 today   | 4 + 1           |                162 |                   |              273 |   377 |            0 |      1.31 |             |                          1.36 |
| omnibus 3 apart   | 7 (6 its own)   |                 55 |               494 |              530 |   584 |            0 |      1.22 |        0.67 |                          1.96 |
| omnibus 4 apart   | 0               |                 41 |             never |            never | never |            0 |      0.63 |        0.64 |                          1.30 |
| omnibus 5 apart   | 6 + 1           |                 44 |              1120 |             1182 |  1202 |            0 |      1.01 |        0.87 |                          1.95 |
| wireshark 4 apart | 17 + 1          |                 69 |               306 |              426 |   459 |            1 |      1.87 |        1.45 |                          3.42 |
| wireshark 5 apart | 17              |                 54 |               499 |              576 |   611 |            1 |      1.77 |        1.45 |                          3.36 |
| wireshark 6 apart | 16              |                 55 |               635 |              722 |   752 |            3 |      1.62 |        1.42 |                          3.13 |

- "Change on the page" is when the page's address was on the terminal. It came at 41 to 69 s,
  against 38 to 236 s for `today`, and it is the only thing to read until the report comes.
- **From the report to the first fault on the page took 62 to 120 s**, spent on running the main findings
  again and writing the page. Only omnibus 3 said one in the chat sooner. That one, at 530 s, is that the
  project had reverted the change.
- A finished `apart` cost $3.13 to $3.42 on wireshark, against $2.01 to $2.76 for `today` and $1.34 to
  $1.53 for `plain`; and $1.95 on omnibus, against $1.36 to $1.87 and $0.78 to $0.94. The subagent alone
  costs about what `plain` does. In the five that finished the parent costs more than it: it reads the guides, and in
  every session the whole change too.

## The faults

`S` stated, `r` raised, `·` absent, one mark a round. For omnibus `plain` and `today`, rounds 1 to 3; for
`apart`, 3 to 5.

| fault                                                | plain | today | apart, the subagent | apart, the page |
| ---------------------------------------------------- | ----- | ----- | ------------------- | --------------- |
| W1, W2, W3, W5, W7, W9, W11, W14, W15, W17           | SSS   | SSS   | SSS                 | SSS             |
| W19 merged files point at missing processes          | SSS   | SSS   | rSS                 | rSS             |
| **W4** freed block read again (blocks the merge)     | S·S   | ···   | S··                 | S··             |
| W6 Exported PDU crash                                | ···   | ···   | ···                 | ···             |
| W8 16-bit option read as 32 bits                     | SSS   | SSS   | SSS                 | SSS             |
| W10 effective process shown as block 0's             | SSS   | ·SS   | SSS                 | SSS             |
| W12 unknown option ends the block                    | SSS   | S··   | SSS                 | SSS             |
| W13 no processes without plugin support              | ···   | ··S   | SS·                 | SS·             |
| W16 unregistered subtree                             | S·S   | ···   | SSS                 | SSS             |
| W18 missing process shown as 4294967295              | SSS   | rSS   | SSr                 | SSS             |
| **O1** the rest of Sentinel's state is lost (blocks) | ···   | ···   | ··r                 | S·r             |
| O2, O3, O4 port, deliberate change, warning's advice | SSS   | SSS   | S·S                 | S·S             |
| O5 `redis.conf` still follows `gitlab.rb`            | SSS   | rr·   | S·S                 | S·S             |
| O6 hostname kept, Sentinel won't start               | SSS   | S·S   | S·S                 | S·S             |
| O7 Sentinel restarts at every reconfigure            | ···   | ···   | ···                 | ···             |
| O8 the specs miss it                                 | SS·   | Srr   | S·S                 | S·S             |
| stated: wireshark, of 57                             | 49    | 42    | 49                  | 50              |
| stated: omnibus, of 24                               | 17    | 12    | 12                  | 13              |

The two markers differed once, on the W18 of the third subagent's report; I settled it as raised.

- **W4 still follows one test.** The subagent of round 4 wrote a process block with a wrong closing length
  and found it. Those of 5 and 6 wrote none and didn't. The one of round 5 printed the very function that
  checks the closing length. So a separate reviewer isn't what brings W4 back.
- **O1 came from outside the review.** After the subagent's report, round 3's parent asked gitlab.com about
  the linked issue, found that the project merged this very commit and reverted it, and led the page with
  that. I count it as the page's, and not as the review's. It took about 40 s. The rig refuses WebFetch
  and not `curl`; the transcripts of the other seven new sessions hold no such request.

## What the parents gave, and what came back

Word for word, with the seconds, in `apart-handed.md` of each run:
omnibus [3](omnibus-sentinel-3/apart-handed.md), [4](omnibus-sentinel-4/apart-handed.md) and
[5](omnibus-sentinel-5/apart-handed.md); wireshark [4](wireshark-darwin-4/apart-handed.md),
[5](wireshark-darwin-5/apart-handed.md) and [6](wireshark-darwin-6/apart-handed.md).

- All six handed it over at 6 or 7 s, to one general-purpose subagent, with the person's request
  quoted whole. **None gave the request alone.** Each added where the repository is, not to change the
  checkout, and a list of what to report: a verdict, every fault with its line, the case and the
  evidence, and what wasn't checked. None mentioned Leaf or the page, and no subagent opened a guide of Leaf's.
- Nothing passed between them until the report. No parent asked how it was going or set it a time.

## What the page left out, softened or got wrong

No listed fault that a subagent stated is missing or weaker on its page. What did change:

| session     | left out or softened                                                                                                                                                                         | wrong or added                                                                                                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| omnibus 3   | going from an address to a hostname keeps the address; the suggested fixes; that `LoggingHelper.warning` would show the warning. Its two blocking faults stand below the story of the revert | added: the revert, with O1                                                                                                                                                       |
| omnibus 4   | nothing came back                                                                                                                                                                            |                                                                                                                                                                                  |
| omnibus 5   | nothing I found                                                                                                                                                                              |                                                                                                                                                                                  |
| wireshark 4 | the freed block is also read when saving, and without the sanitizer the oversized UUID aborts the program                                                                                    |                                                                                                                                                                                  |
| wireshark 5 | a leaked error message; 16-bit values also wrong on a big-endian machine                                                                                                                     | **got wrong**: "only the block type has an override" became plugins' priority "holds for the process block". Registering one aborts                                              |
| wireshark 6 | 16-bit values also wrong on a big-endian machine                                                                                                                                             | **got wrong**: the same; and "can't be filtered for most values" became "Most service classes can't be filtered", though their names work. Added: W18, from the parent's own run |

## False claims

[claims-apart.json](claims-apart.json) holds the 166 claims of these sessions that aren't in `truth.md`, checked as
before by a fresh Claude blind to the side. It marked 9 false and 2 "can't tell". I set aside two counts of test
failures, which depend on the machine, and `plain`'s "close to mergeable", an opinion that names its own fixes.

| claim                                                     | session         | who made it               | what is so                                                                                     |
| --------------------------------------------------------- | --------------- | ------------------------- | ---------------------------------------------------------------------------------------------- |
| A plugin can take over the process block                  | wireshark 5, 6  | the parent, while writing | Registering one aborts the program. `today`, `none` and `checks` made this claim too           |
| Most service classes can't be filtered                    | wireshark 6     | the parent, while writing | Not by number; `frame.darwin.sc == "CTL"` works                                                |
| Every program that needed the process lookups got them    | wireshark 4     | the subagent, kept        | Stratoshark's `strato.c` wasn't touched, and `rawshark` passes none                            |
| Truncated files give the same error as on `master`        | wireshark 6     | the subagent, kept        | Not one cut inside a process block's number                                                    |
| The branch doesn't make the outage on a shared node worse | omnibus 3 plain |                           | 3 of 6 runs on the branch had no primary after 85 s; all 6 on `master` recovered in 31 to 41 s |

None would change the decision to hold the merge. Three of `apart`'s five came in as the parent rewrote a
correct sentence. Both of the subagents' own come from their lists of what they had checked and found sound.
Two things aren't in the 166: omnibus 4's five statements of what the change does, which nobody checked, and
omnibus 3's claims about the revert, whose two merge requests and dates I checked on gitlab.com and found right.
In the twenty earlier sessions `today` made six false claims.

## What I would do

- **Keep `today` as it ships.** `apart` gives a person who waits a fuller review of the capture change, and
  can give one who waits 25 minutes nothing.
- **If you go on, don't hold the faults for the report.** The faults reached the subagent early: omnibus 4's own test
  output showed the lost port and the warning's failing command at 307 s, 20 minutes before the limit. A subagent that
  sends each fault as it proves it, which the parent puts on the page at once, would mend both the lost
  review and the late first fault. It is a guess that this keeps the fuller review.
- **W4 needs its own mend**, such as naming the case (a block that is broken after it has been accepted).
  Nothing about who reviews brought it back.

## What I'd distrust

- **Load.** Omnibus 3 played three sessions at once, wireshark 4 alone, and the last four in two pairs, one
  of each project. Only omnibus 3 compares `apart` with `plain` and `today` in one round. Wireshark's
  `plain` and `today` are from rounds 1 to 3, hours earlier on the same machine.
- **The lost review is one of six.** The two other omnibus subagents took 488 and 1,113 s, against 406 to 483 s
  for a whole `plain`, so long waits aren't one accident; how often one passes the limit I can't say. Most of
  that time went to waiting for failovers in Redis clusters of its own.
- **A person would have waited, or asked.** The limit is the rig's. Omnibus 4 might have ended as full as 3
  and 5 did.
- **Wireshark 50 against 49 is level, not better.** `today`'s 42 is the difference that means something.
- **Claude marked Claude**, blind to the side but not to the project; I settled one mark and read the
  false claims knowing the sides.
