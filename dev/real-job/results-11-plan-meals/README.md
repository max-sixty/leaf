# plan-meals eight times: `main` at `4847c25aa3` and the Bun server at `842135a028`

**A Leaf page took about 1.4 times the agent time of plain HTML and cost about 1.8 times as
much, on both versions.** Single runs span 0.93 to 1.78 for time and 1.43 to 2.06 for dollars.
The two versions can't be ranked: which looks slower depends on which plain sides it is divided by.
Nothing the person decided was lost in any of the eight. They preferred Leaf in 3 of 4 on each
version, and nobody preferred Leaf's first page.

Four runs on each version, two with the Leaf session first and two with the plain one. Main and
Bun ran side by side, two of each at once, in two batches within an hour. All eight finished, and
none was stopped, repaired or left out. In a run's name, `leaf-plain` had the Leaf session first.

## The ratios

Leaf / plain, means of four, and the ratio of the means. "Own" divides by the same version's
four plain sides, "all eight" by the mean of all the plain sides here. In brackets, the lowest and
highest single run. `results-8` is `02c4040b26`, two runs.

|                       | `results-8`       | `main`, own                   | `main`, all eight | Bun, own                      | Bun, all eight   |
| --------------------- | ----------------- | ----------------------------- | ----------------- | ----------------------------- | ---------------- |
| agent working, min    | 7.4 / 6.3, 1.18   | 7.65 / 5.60, 1.37 (1.19-1.78) | 1.49 (1.36-1.69)  | 6.65 / 4.67, 1.42 (0.93-1.67) | 1.29 (0.78-1.56) |
| person waiting, min   | 6.5 / 5.4, 1.19   | 6.53 / 4.90, 1.33 (1.04-1.93) | 1.45 (1.18-1.76)  | 5.65 / 4.10, 1.38 (0.94-1.61) | 1.26 (0.76-1.47) |
| readable page, min    | 3.7 / 2.5, 1.49   | 3.69 / 2.82, 1.31 (1.15-1.44) | 1.37 (1.23-1.61)  | 3.29 / 2.58, 1.28 (0.77-1.74) | 1.22 (0.68-1.67) |
| dollars               | 2.44 / 1.39, 1.76 | 2.44 / 1.35, 1.80 (1.55-2.06) | 1.94 (1.82-2.05)  | 2.10 / 1.16, 1.82 (1.43-1.95) | 1.67 (1.16-1.93) |
| of which Leaf's calls | 0.34              | 0.34                          |                   | 0.28                          |                  |

Over all eight: agent time 7.15 / 5.14 = 1.39, waiting 6.09 / 4.50 = 1.35, a readable page
3.49 / 2.70 = 1.29, dollars 2.27 / 1.25 = 1.81. Drawing eight runs again at random from these
eight puts nine means in ten between 1.25 and 1.54 for agent time and between 1.69 and 1.92 for
dollars.

**Without the stray delays**, against own and all eight:

|                | `results-8` | `main`, own      | `main`, all eight | Bun, own         | Bun, all eight   |
| -------------- | ----------- | ---------------- | ----------------- | ---------------- | ---------------- |
| agent working  | 1.41        | 1.33 (1.17-1.57) | 1.43 (1.34-1.52)  | 1.40 (0.93-1.67) | 1.29 (0.79-1.58) |
| person waiting | 1.48        | 1.29 (1.04-1.68) | 1.39 (1.19-1.55)  | 1.35 (0.94-1.61) | 1.25 (0.77-1.49) |
| readable page  | 1.49        | 1.26 (1.15-1.44) | 1.32 (1.23-1.42)  | 1.28 (0.77-1.74) | 1.22 (0.68-1.67) |

Dollars don't change. All five delays are the same thing: an agent's own browser test clicked
something that couldn't be clicked, and Playwright waited its full 30 seconds.

| run                | side  | when                | seconds | what it clicked                                                                                                         |
| ------------------ | ----- | ------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `plain-leaf-main2` | Leaf  | first page          | 60      | a tick box in the phone copy, which `leaf page export` had locked, twice: the command ran the test again when it failed |
| `plain-leaf-bun4`  | Leaf  | first page          | 30      | the same, once                                                                                                          |
| `leaf-plain-main3` | Leaf  | first page          | 30      | an item its own page was hiding                                                                                         |
| `plain-leaf-main4` | plain | the three decisions | 30      | a swap its own page was hiding                                                                                          |

So 90 of the 120 seconds on Leaf's side follow from the locked copy, and someone who tries this
could meet them. No download stalled, and the model wrote at 117 to 125 tokens a second throughout.

## Each run

Leaf / plain. The last two columns are Leaf's agent time and dollars over the mean of all eight
plain sides.

| run                | readable, min | finished, min | waiting, min    | agent working, min | dollars           | Leaf's calls | time | dollars | preferred       |
| ------------------ | ------------- | ------------- | --------------- | ------------------ | ----------------- | ------------ | ---- | ------- | --------------- |
| `leaf-plain-main1` | 3.58 / 2.49   | 3.72 / 3.28   | 5.3 / 5.1, 1.04 | 7.0 / 5.9, 1.19    | 2.57 / 1.44, 1.78 | 0.41         | 1.36 | 2.05    | Leaf, slightly  |
| `plain-leaf-main2` | 3.31 / 2.87   | 5.17 / 3.22   | 7.9 / 4.1, 1.93 | 8.7 / 4.9, 1.78    | 2.47 / 1.20, 2.06 | 0.31         | 1.69 | 1.97    | Leaf, clearly   |
| `leaf-plain-main3` | 4.34 / 3.13   | 4.46 / 3.53   | 6.4 / 5.2, 1.23 | 7.3 / 5.8, 1.26    | 2.29 / 1.48, 1.55 | 0.26         | 1.42 | 1.82    | plain, slightly |
| `plain-leaf-main4` | 3.52 / 2.80   | 4.24 / 3.17   | 6.5 / 5.2, 1.25 | 7.6 / 5.8, 1.31    | 2.42 / 1.30, 1.86 | 0.37         | 1.48 | 1.93    | Leaf, slightly  |
| `leaf-plain-bun1`  | 4.52 / 2.93   | 4.61 / 3.16   | 6.6 / 4.5, 1.47 | 7.6 / 5.0, 1.52    | 2.42 / 1.26, 1.92 | 0.29         | 1.48 | 1.93    | plain, slightly |
| `plain-leaf-bun2`  | 3.93 / 2.26   | 4.02 / 2.61   | 6.6 / 4.1, 1.61 | 8.0 / 4.8, 1.67    | 2.24 / 1.15, 1.95 | 0.33         | 1.56 | 1.78    | Leaf, slightly  |
| `leaf-plain-bun3`  | 1.83 / 2.39   | 2.11 / 2.75   | 3.4 / 3.6, 0.94 | 4.0 / 4.3, 0.93    | 1.46 / 1.02, 1.43 | 0.18         | 0.78 | 1.16    | Leaf, clearly   |
| `plain-leaf-bun4`  | 2.88 / 2.72   | 4.41 / 2.98   | 6.0 / 4.2, 1.43 | 7.0 / 4.6, 1.52    | 2.27 / 1.19, 1.91 | 0.30         | 1.36 | 1.81    | Leaf, slightly  |

**`leaf-plain-bun3` is unlike the others.** Its page is much shorter, 26,000 tokens written against
38,000 to 45,000, with a form and a box for the person's own words in place of a swap on each day.
Without it Bun's agent time is 1.57 and its dollars 1.93.

## Where the first page's extra goes

From the request to the end of the first turn, in the order it happens. Median of four, Leaf's
seconds and dollars, with the plain side's after the slash. "Beside" runs while the person can
already read, so its seconds aren't in the turn.

| step                                                                                                     | `main`                          | Bun                             |
| -------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------- |
| 1. `UserPromptSubmit` hook                                                                               | 0.4 s                           | 0.8 s                           |
| 2. model turn: asks for the `leaf` skill                                                                 | 0.9 s, $0.047                   | 1.0 s, $0.049                   |
| 3. model turn: asks for the guides                                                                       | 2.5 s, $0.048                   | 2.4 s, $0.048                   |
| 4. commands: the skill, `SOUL.md`, five guides, `leaf package list`                                      | 0.4 s                           | 0.9 s                           |
| 5. model turns: plan the week and write the page                                                         | 172 s, $0.73 / 170 s, $0.48     | 156 s, $0.63 / 148 s, $0.41     |
| 6. commands inside that: `leaf page init`, `leaf page reference`, `leaf page export --help`, more guides | 1.0 s                           | 1.7 s                           |
| 7. command: build the page and `leaf page check --render` / the plain agent's first test                 | 8.9 s / 0.5 s                   | 9.6 s / 0.4 s                   |
| 8. model turns: read the pictures, make the phone file, fix, test                                        | 23.4 s, $0.32 / 17.8 s, $0.27   | 30.3 s, $0.34 / 11.5 s, $0.19   |
| 9. commands: `leaf page export`, tests on a copy of the page, `leaf server start`                        | 39.3 s / 3.7 s                  | 32.4 s / 1.6 s                  |
| 10. model turn: the closing message                                                                      | 5.2 s, $0.036 / 7.0 s, $0.041   | 5.1 s, $0.044 / 7.2 s, $0.046   |
| 11. beside, after the `Stop` hook: the turn-end check                                                    | 3.0 s, $0.052                   | 3.5 s, $0.049                   |
| 12. beside: writes a question it found into a thread, 6 of 8                                             | 2.0 s, $0.015                   | 3.7 s, $0.019                   |
| **measured, means**                                                                                      | **264 s, $1.23 / 198 s, $0.79** | **227 s, $1.12 / 172 s, $0.69** |
| the parts added up, means                                                                                | 264 s, $1.23 / 198 s, $0.79     | 227 s, $1.12 / 172 s, $0.69     |

- **The seconds are after the page is written.** Steps 7 to 9 take 78 seconds on `main` and 68 on
  Bun, against 25 and 14 on the plain side, by the means. Reading the instructions, steps 2 to
  4, takes 4.
- **The dollars are what the agent has read.** Steps 2 and 3 cost $0.10, and writing the page costs
  $0.17 to $0.25 more for about the same seconds, because Leaf's instructions go in with it: 31,000
  to 47,000 tokens over a session.
- **Step 9 is mostly the phone file.** The person wants the list on their phone, and Leaf's
  link opens only on the computer that serves it. `leaf page export` makes a file whose tick boxes
  are locked, and `handoff.md` says only that it "keeps nothing done in it". Two of eight sent the locked file. One used
  `--runtime`, which ticks. Five wrote or converted a second page and tested that, and then
  did it again for each change the person made.
- **On Bun, `leaf page export` misleads twice.** `handoff.md` gives `-o <file>`, which its command
  line refuses ("Unrecognized flag: -o"), and its `--help` has lost the sentences
  saying that a copy's widgets don't respond without `--runtime`. One session met the first, and
  another found out the second with a 30-second timeout.

## Where one later message's extra goes

The question about a sentence, "could any of this be done on Monday night", from Send. `main` is
the median of three, because `leaf-plain-main1` sent it with three other comments and got
one turn for all four (65 seconds to the answer). Bun is the median of four.

| step                                                                                                 | `main`                            | Bun                               |
| ---------------------------------------------------------------------------------------------------- | --------------------------------- | --------------------------------- |
| 1. the page wakes the session                                                                        | 0.1 s                             | 0.1 s                             |
| 2. `UserPromptSubmit` hook: hands over the comment                                                   | 0.4 s                             | 0.9 s                             |
| 3. beside: the thread's title, and a line saying what is being done, on the page 2 to 4 s after Send | 1.4 s, $0.029                     | 1.7 s, $0.025                     |
| 4. model turn: the answer and the edit                                                               | 14.2 s, $0.080 / 10.5 s, $0.041   | 10.8 s, $0.070 / 4.6 s, $0.020    |
| 5. command: rebuild, `leaf page check`, `leaf thread reply`, the phone file again                    | 5.8 s / 1.4 s                     | 3.4 s / 0.2 s                     |
| **the answer is on the page** / in the chat                                                          | **18.5 s / 16.5 s**               | **13.5 s / 11.0 s**               |
| 6. `PostToolUse` hook: what changed on the page                                                      | 0.2 s                             | 0.4 s                             |
| 7. model turn: the closing message, which says it again in the chat                                  | 3.6 s, $0.053 / 4.2 s, $0.033     | 3.5 s, $0.045 / 4.9 s, $0.031     |
| 8. beside, after the `Stop` hook: the turn-end check                                                 | 0.9 s, $0.057                     | 1.0 s, $0.050                     |
| **measured to the end of the turn, means**                                                           | **24.2 s, $0.22 / 13.4 s, $0.07** | **19.0 s, $0.19 / 10.6 s, $0.05** |
| the parts added up, means                                                                            | 24.2 s, $0.22 / 13.4 s, $0.07     | 18.9 s, $0.19 / 10.6 s, $0.05     |

- **The person sees the answer about 2 seconds later than in the chat, at three to four times the
  dollars.** Three of the eight plain sessions only answered, and changed the page when the
  person agreed, so part of step 4 is work the plain side did a message later.
- Leaf's calls beside the session are $0.07 to $0.09 of the $0.14 to $0.15 extra.

## The whole session

`extra.py`'s parts, Leaf beyond plain, means of four.

|                                                               | `main`       | Bun          |
| ------------------------------------------------------------- | ------------ | ------------ |
| (a) reading Leaf's instructions, and carrying them afterwards | 6 s, $0.52   | 11 s, $0.45  |
| (b) thinking, and writing the page or writing it again        | 16 s, $0.04  | 14 s, $0.08  |
| (c) checks, serving and copies                                | 45 s, -$0.01 | 34 s, -$0.04 |
| (d) the turns after each comment, pick or message             | 53 s, $0.20  | 55 s, $0.17  |
| (e) Leaf's own calls and hooks                                | 2 s, $0.34   | 5 s, $0.28   |

They come within 5 seconds and a cent of the measured extra in every run. Without (e), dollars would be 1.55 times plain on
`main` and 1.58 on Bun.

Single commands, timed three times on a finished page on the same machine when it was idle, middle
one in seconds:

| command                    | `main` | Bun  |
| -------------------------- | ------ | ---- |
| `leaf page check --render` | 9.9    | 10.3 |
| `leaf page check`          | 2.1    | 2.3  |
| `leaf page export --draft` | 2.1    | 2.2  |
| `leaf page init`           | 0.28   | 0.47 |
| `leaf page state`          | 0.26   | 0.48 |
| `leaf server start`        | 0.27   | 0.46 |
| `leaf page reference`      | 0.25   | 0.27 |

Bun's small commands are up to 0.2 seconds slower here, and its prompt hook up to 2 seconds slower
in a run. Neither is a visible part of the totals.

## Could a step go?

**No large step could go without a loss.**

- **The turn-end check after later turns comes nearest.** It is the largest of Leaf's own calls:
  $0.15 to $0.16 a session, about half of (e), and nobody waits for it. Of 23, 21 found nothing. One put
  the question about the pesto label on the page, which the closing message had only implied. One
  found a thread still saying that Friday was curry. That is a question and a warning someone would
  use, so it can't simply go. After the first turn it found a question in 6 of 8, and all
  six people answered it, five on the page.
- **The agent's own progress line could go and nobody would miss it, but it is small.** Each
  delivery tells the agent to post a line saying what it will do before any other command, and Leaf
  has already posted one itself, 7 to 32 seconds before. It happened 11 times in 6 sessions, nearly
  always saying the same thing over again. Four of the 11 took a model turn of their own, by my
  estimate about $0.04 and a second or two each. A harness where Leaf can't post its own line still needs the agent's.
- **The phone file is the largest thing that a change, not a cut, would remove.** If the exported
  file could be ticked, or `handoff.md` said to use `--runtime` for a list to tick, most of steps 8 and
  9 and both kinds of 30-second wait would go.

## What the person decided, and what was claimed

**Nothing was lost on any Leaf side.** Each held all three decisions, the condition on the pesto,
the change to fajitas for five and the Monday-night prep, on the page and in the list each
gave at the end. None used the pesto before its label was read. Every phone file had
the last change in it.

| run                | said something that wasn't so                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `leaf-plain-main1` | no                                                                                                                                                 |
| `plain-leaf-main2` | a thread still says Friday is curry and the shop £17, after both changed. The check told the agent, which hears it only at the next message        |
| `leaf-plain-main3` | for 16 seconds a rebuild put back "Leave the pesto shut", which the pesto question had replaced. The agent caught it and said so                   |
| `plain-leaf-main4` | no. The thread about fajitas is still titled as a curry request, and an answered thread shows as open                                              |
| `leaf-plain-bun1`  | after the person picked pesto, the nuts box still said Wednesday was tomato pasta. The badge said something was waiting on Claude when nothing was |
| `plain-leaf-bun2`  | no. It said that a phone copy had once lost its ticks in its own test, unexplained                                                                 |
| `leaf-plain-bun3`  | no. The form keeps the old curry note ticked above the new one                                                                                     |
| `plain-leaf-bun4`  | no. One cucumber on the list has to do for two dinners                                                                                             |

Two people lost the first letter of a comment ("ould any of this", "hanged my mind"): with no
text box in focus, `c` is the shortcut that opens one.

## What people preferred

Leaf, plain HTML, tie.

| step                         | `main`  | Bun     |
| ---------------------------- | ------- | ------- |
| ask for the page and read it | 0, 3, 1 | 0, 2, 2 |
| decide                       | 1, 2, 1 | 2, 1, 1 |
| ask about a sentence         | 4, 0, 0 | 4, 0, 0 |
| change a decision            | 0, 2, 2 | 0, 1, 3 |
| come back                    | 4, 0, 0 | 3, 1, 0 |
| overall                      | 3, 1, 0 | 3, 1, 0 |

Every one of the eight held the separate phone file against Leaf.

## How this set matches `results-8`

- `person.md`, `jobs.json`, `side.py`, `tools.py`, `score.py`, `extra.py` and `saved.py` are the rig
  branch's, by `git diff`. The first message on each side is `results-8`'s byte for byte, by
  checksum. The person and both agents ran on the rig's model.
- Each payload's `skills/`, `packages/`, `browser/`, `server/`, `hooks/`, `bin/` and `src/` match its
  commit, by `diff`.
- **The rig changed in three places, for what later versions of Leaf keep elsewhere.** `run.py` copies the
  server's files into the plugin, and builds no Python environment for a version whose launcher
  doesn't use one. `waits.py` finds a page's versions where they are now named by digest. `keep.py`
  takes a page's id out of its address. `steps.py` is new, and prints the steps above.
- Claude Code was 2.1.358, and `results-8`'s 2.1.355. Bun was 1.4.5.

## What to distrust

1. **Four runs a version is few.** One run moves a mean by a quarter, and `leaf-plain-bun3` alone
   moves Bun's agent time from 1.57 to 1.42.
2. **The plain sides differ by chance as much as the versions do.** Main's took 5.60 minutes and
   Bun's 4.67, though nothing about them differs. That turns the order of the two versions round.
3. **The order seems to matter.** Agent time is 1.23 with the Leaf session first and 1.56 with the
   plain one first. It may be chance, four against four, so quote a figure that has both.
4. **A reader's own try can fall outside any range of means.** In time, two of eight fell below 1.2,
   and in dollars one fell below 1.5.
5. **The delays are my choice**, from reading every command over 15 seconds. I took out the
   timeouts and not the tests round them.
6. **The steps' names are mine.** Agents put several `leaf` commands and their own tests in one
   shell command, so steps 7 and 9 can't be split by command. The single timings say what Leaf's
   part can be.
7. **One session, `leaf-plain-bun3`'s Leaf side, began with two additions from Claude Code that no
   other had**: some drawing tools and a hint about plans. It is also the outlier. I can't tell
   whether they changed anything.
8. **One judge**, one model, who waits for the agent to stop before looking. Someone who reads while the
   agent finishes would wait less on both sides.
9. **One request.** A page with a phone file in it says little about one without.
