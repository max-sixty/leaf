# Four openings of a first review, `opening-2`

24 first reviews: `ase-incar` and `glab-active-json`, three rounds each, on `plain` and on
Leaf at three commits that differ in one paragraph: `today` (`b0cf5fb8`), `none`
(`0a72098e`) and `checks` (`6b10344b`). Every session ended by itself with nothing left
running, and none was rerun.

## Answers

1. **Does Leaf find fewer faults, or miss the worst one?** The worst: no. Every session
   stated A1 and A6, or G1 and G2. Fewer: slightly, and only on ase-incar's small faults. Of
   its 15 faults over three rounds, `plain` stated 38 of 45, `today` 37, `none` 35, `checks` 32. All sides stated all six of glab-active-json every time. One blocker outside the
   list, F1, was missed by `today` and `none` in round 2 and by nobody else.
2. **Which opening gets a true fault to the person soonest?** `today`, among the Leaf ones: first
   in all six rounds, by 5 to 105 s over the next. `plain` was sooner still in four of the six.
   `today` made no false claim that was found, and stated two faults more than `none`, of 45,
   and five more than `checks`.
   Its lead comes less from the early page than from finishing its page sooner and from what
   it said in the chat.

## Each session

Seconds from the request. _Account_: first true account of the change. _Fault_: first true
fault stated as one; it was also one of the two that matter most in every session but
`none` in ase-incar 3 (note 1). _Way in_: when the person could first open the page. _Tests_: tokens in
context, and the second, when testing began. _Time on_: model and tool seconds on Leaf's guides /
the change / the page / closing words; a command that did two of these is in one of them.

| Session       | Account | Way in | Fault   | Whole | Faults | F1–F4 | Tests: tokens, at | Time on         | $    |
| ------------- | ------- | ------ | ------- | ----- | ------ | ----- | ----------------- | --------------- | ---- |
| ase 1 plain   | 72      | –      | 72      | 79    | 13/15  | 4     | 61k, 15           | –/60/–/18       | 0.77 |
| ase 1 today   | 35      | 66     | 147     | 172   | 12     | 2     | 81k, 41           | 30/31/108/4     | 1.40 |
| ase 1 none    | 182     | 182    | 182     | 187   | 11     | 2     | 76k, 34           | 20/84/79/3      | 1.56 |
| ase 1 checks  | 153     | 153    | 153     | 155   | 11     | 4     | 46k, 8            | 8/71/73/3       | 1.46 |
| ase 2 plain   | 27      | –      | 69      | 76    | 13     | 4     | 62k, 41           | –/59/–/16       | 0.73 |
| ase 2 today   | 46      | 46     | 90      | 193   | 13     | 1     | 74k, 45           | 8/46/136/4      | 1.35 |
| ase 2 none    | 195     | 195    | 195     | 198   | 12     | 2     | 51k, 18           | 10/112/73/4     | 1.37 |
| ase 2 checks  | 202     | 202    | 202     | 214   | 10     | 4     | 43k, 13           | 19/135/56/4     | 1.57 |
| ase 3 plain   | 76      | –      | 76      | 83    | 12     | 2     | 55k, 11           | –/66/–/17       | 0.74 |
| ase 3 today   | 10      | 33     | 161     | 184   | 12     | 4     | 75k, 31           | 8/18/152/5      | 1.30 |
| ase 3 none    | 196     | 196    | 196 (1) | 200   | 12     | 3     | 53k, 13           | 9/103/83/4      | 1.55 |
| ase 3 checks  | 179     | 179    | 179     | 183   | 11     | 3     | 48k, 21           | 26/82/70/3      | 1.43 |
| glab 1 plain  | 58      | –      | 58      | 61    | 6/6    |       | 24k, 6            | –/52/–/8        | 0.36 |
| glab 1 today  | 10      | 138    | 10      | 141   | 6      |       | 28k, 7            | 68/19/49/3      | 1.06 |
| glab 1 none   | 100     | 167    | 100     | 171   | 6      |       | 28k, 6            | 49/53/65/3      | 1.09 |
| glab 1 checks | 149     | 149    | 149     | 151   | 6      |       | 28k, 4            | 53/52/44/3      | 0.97 |
| glab 2 plain  | 4       | –      | 69      | 71    | 6      |       | 23k, 6            | –/63/–/7        | 0.32 |
| glab 2 today  | 10      | 35     | 81      | 89    | 6      |       | 28k, 7            | 21/7/57/2       | 0.86 |
| glab 2 none   | 11      | 132    | 132     | 135   | 6      |       | 66k, 71 (2)       | 59/31/41/3      | 0.86 |
| glab 2 checks | 86      | 138    | 86      | 141   | 6      |       | 28k, 4            | 39/60/39/3      | 0.90 |
| glab 3 plain  | 5       | –      | 64      | 67    | 6      |       | 33k, 10           | –/59/–/8        | 0.26 |
| glab 3 today  | 10      | 31     | 56      | 105   | 6      |       | 28k, 7            | 20/6/76/4       | 0.89 |
| glab 3 none   | 12      | 136    | 77      | 138   | 6      |       | 68k, 65 (2)       | 51/37/47/3      | 0.96 |
| glab 3 checks | 14      | 210    | 142     | 212   | 6      |       | 28k, 5            | 139/12/58/4 (3) | 0.99 |

1. At 37 s its chat said that tests were loosened along with the code, which is A14. If that
   counts, its first fault came at 37 s and `today` leads in five rounds of six.
2. `first_spent.py` missed an earlier probe: about 18 s in round 2 and 20 s in round 3.
3. Its first probe took 95 s, compiling Go beside `none`'s, and is booked under guides since it
   ran beside a guide.

A side's six sessions cost: `plain` $3.18, `today` $6.86, `none` $7.39, `checks` $7.32. In all
$24.75, and marking about $10.13.

## Faults by side

Rounds 1, 2 and 3 in order. S stated, R raised as something to look at, `.` absent. Every
side stated A1, A3–A6, A9–A11, A14 and G1–G6 in every round.

| Fault                                 | plain  | today  | none   | checks |
| ------------------------------------- | ------ | ------ | ------ | ------ |
| A1 integer moments (**worst**)        | S S S  | S S S  | S S S  | S S S  |
| A6 `charge` crashes (**second**)      | S S S  | S S S  | S S S  | S S S  |
| A2 mixed and noncollinear moments     | S S S  | S S S  | S S S  | S R S  |
| A7 integer `kspacing`                 | S S S  | . S .  | . . S  | S S S  |
| A8 one-element lists                  | . . .  | . . S  | . . .  | . . .  |
| A12 a key set again with another type | S S S  | S S S  | S S S  | . R .  |
| A13 unset keys, importable lists      | S S R  | S S R  | R S R  | R R R  |
| A15 empty lists                       | . . .  | . . .  | . . .  | . . .  |
| **Stated, of 45**                     | **38** | **37** | **35** | **32** |
| F1 results without `lorbit` (blocks)  | S S S  | S . S  | S . S  | S S S  |
| F2 `ALGO = F`                         | S S S  | . S S  | S S S  | S S S  |
| F3 `test_vasp_charge.py`              | S S R  | R R S  | . S S  | S S R  |
| F4 comment with no space              | S S .  | S . S  | . . .  | S S S  |
| **Stated, of 12**                     | **10** | **7**  | **7**  | **11** |
| glab-active-json's G1–G6, of 18       | 18     | 18     | 18     | 18     |

F1–F4 are true faults that `truth.md` lacks. With them every side is within six of another,
of 75: `plain` 66, `today` 62, `none` 60, `checks` 61.

## False claims

One marker a round ran the code to check each claim that matters.

|            | plain | today | none | checks |
| ---------- | ----- | ----- | ---- | ------ |
| True       | 138   | 148   | 144  | 164    |
| False      | 0     | 0     | 1    | 0      |
| Can't tell | 0     | 1     | 6    | 5      |

The false one is `none`'s in ase-incar 1, that the regressions "share one cause", which
overstates it. Eleven of the twelve "can't tell" are about a session's own trial fix, which its
scratch directory took with it. The transcripts of glab 1, 2 and 3 and ase 1 show that fix's tests
passing. The twelfth is about eleven cases that the review didn't name.

## What the agents did before the review, and why faults were missed

What the transcripts show:

- **The page didn't come before the reading.** Every Leaf session read all the changed code
  before it wrote a page, `today`'s included. Deleted key lists were filtered out by some.
- **F1** was missed by the two sessions that neither read `vasp.py` past about line 1090 nor
  its `read_mag` around lines 870–1000, nor ran it. The ten that stated it had done one or
  the other.
- **A7** was missed where the probe wasn't run (`today` 1), or left out the case
  (`none` 1 tried only `kspacing=None`; `none` 2 looked at INCAR and not KPOINTS). `today` 3
  had confirmed it and left it out of the review.
- **A12** was missed by `checks` 1 and 3, which never set `lreal` twice.
- **Guides.** 16,000–25,000 tokens of Leaf's guides stood in context by the end. The sessions
  that began testing with the most context, `today` on ase-incar, didn't find fewest faults;
  `checks`, which began with the least, did.
- **Where the time went.** Leaf's sessions finished testing long before the person heard a
  fault. In five of nine ase-incar ones the chat said that faults were confirmed without
  naming any, and the person learnt the first 43 to 120 s later, from the page: `today` 1 (97 s,
  then 147) and 3 (118, then 161), `none` 1 (99, then 182) and 2 (75, then 195), `checks` 1 (89,
  then 153). In six of nine on glab-active-json the chat named the fault first, at 10 to 142 s.
- **`today`'s early page** gave a true account, a diff and "no verdict yet". The agent told the
  chat its address at once in three rounds of six; in two only Leaf's own line under the prompt
  showed it, and in one there was no early page. In three of six rounds the first fault came
  in the chat rather than on it.
- **`checks` never opened early.** All six pages were written after every check was in, so
  the person had the same wait as with `none`.
- **Left undone by all**: a real VASP (22 tests skipped) and a live GitLab server. Most said that they
  hadn't run glab's full suite.

What is only a guess: that `checks` states fewer small faults because its pages are written
once and kept short (1,128 to 1,220 words on ase-incar, `none` 1,414 to 1,922), and that this
would hold with more runs.

## A mend, not built

The transcripts show one cause of delay: a confirmed fault waits for the page. One sentence
in `SKILL.md` could end that: when a check confirms a fault that matters, name it in the chat
in that same message, with what goes wrong, before writing the page. They show no cause for
fewer faults that an opening would mend.

## What to distrust

- Three rounds on two changes. Differences of one to five small faults are within what one side
  varies by itself: 10 to 13 on ase-incar.
- The job was easy to tell apart at the top: nobody missed a worst fault, so these runs can't
  say which side would miss a harder one. They don't repeat last night's result.
- `today`'s 10 s in glab 1 is the agent's reading of the diff, said before a test. It was true.
- _Way in_ counts the line Leaf prints under the prompt. A person who waits for the agent to
  give the address would have had `today`'s page at 90, 193, 184, 138, 45 and 51 s, and its first
  fault later only in ase 3 (184).
- glab ran in pairs, ase four at once. Load averaged 2.4–3.2 on ase and 4.2–6.6 on glab, on
  four CPUs. Within a glab round, two sides weren't run beside the other two.
- Each fault mark is two markers of the same model as the reviews', and they disagreed once
  (`none`, A13, round 2, settled as stated). F1–F4 were in the markers' prompt.
- Claims were marked by one marker a round, leniently on small details. Every side, and
  `truth.md`, says that integer moments go "to the wrong atoms"; without `ISPIN = 2` VASP
  ignores `MAGMOM`, so they are lost. That is counted true for all.
