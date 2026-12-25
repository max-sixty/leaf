# compare-options on today's `main` and on the Bun server

**On compare-options a Leaf page took 1.4 to 2.1 times the agent's minutes of a plain HTML page
and cost 2.1 to 2.8 times as much, over eight runs.** The Bun server averages 1.74 times the
time and 2.23 times the dollars, today's `main` 1.67 and 2.46. The two versions' runs overlap on
every measure, so four runs each don't rank them.

The post's "1.2 to 2.3 times as long" and "1.5 to 2.6 times as much" are ranges of means, one for
each request. Both versions' means sit inside them. Single runs stay inside the first but not the
second: two of the four `main` runs cost 2.61 and 2.76 times plain, and one of `results-8`'s two
cost 2.98. A reader who tries it once gets a single run, so for this request the range to quote
is 1.4 to 2.1 times as long and 2.1 to 2.8 times as much.

## The ratios

Leaf over plain. Each cell is the mean of the runs' own ratios, then the lowest and highest run.

| measure                                     | Bun, 4 runs         | `main`, 4 runs      | `results-8`, 2 runs |
| ------------------------------------------- | ------------------- | ------------------- | ------------------- |
| agent working, own plain side               | 1.74 (1.60 to 2.06) | 1.67 (1.41 to 1.89) | 2.27 (1.72 to 2.79) |
| agent working, mean of the eight plain      | 1.80 (1.57 to 2.07) | 1.61 (1.34 to 1.90) |                     |
| person waiting, own plain side              | 1.69 (1.58 to 1.94) | 1.59 (1.31 to 1.88) | 2.06 (1.53 to 2.56) |
| person waiting, mean of the eight plain     | 1.76 (1.55 to 1.97) | 1.52 (1.25 to 1.79) |                     |
| page readable, own plain side               | 2.00 (1.74 to 2.30) | 1.89 (1.64 to 2.20) | 1.35 (1.31 to 1.40) |
| page readable, mean of the eight plain      | 1.98 (1.66 to 2.26) | 1.92 (1.59 to 2.37) |                     |
| person has the address, own plain side      | 1.63 (1.50 to 1.87) | 1.65 (1.37 to 1.93) | 2.12 (1.47 to 2.71) |
| person has the address, mean of eight plain | 1.69 (1.44 to 1.89) | 1.59 (1.31 to 1.85) |                     |
| dollars, own plain side                     | 2.23 (2.13 to 2.42) | 2.46 (2.10 to 2.76) | 2.56 (2.12 to 2.98) |
| dollars, mean of the eight plain            | 2.36 (2.18 to 2.53) | 2.31 (1.90 to 2.79) |                     |

`results-8`'s figures are recomputed by `ranges.py` as ratios of its two-run means, as its README
gives them. That README has no row for the address; its "first turn finished" is 2.04. Its figures
include an 83-second stalled download on the Leaf side, without which its agent time is 1.90 and
its waiting 1.66.

**Nothing stalled, but this machine's Python has no Playwright, and 12 of the 16 sessions lost 2
to 14 seconds to that.** The agent's test script failed at once, then it looked for Playwright and
ran the test another way. No download hung, no command took more than 15.0 seconds, and no
model turn ran more than a second beyond what it wrote. The seconds, from `strays.json`:

| run              | Leaf                                                            | plain |
| ---------------- | --------------------------------------------------------------- | ----- |
| leaf-plain-bun1  | none                                                            | 2.8   |
| leaf-plain-bun2  | 14.0, of which 8.3 because its script was named `playwright.py` | 4.5   |
| plain-leaf-bun1  | 4.9                                                             | none  |
| plain-leaf-bun2  | 10.1                                                            | 2.2   |
| leaf-plain-main1 | none                                                            | 5.9   |
| leaf-plain-main2 | 7.5                                                             | 3.3   |
| plain-leaf-main1 | up to 6, inside one 10.4-second command, so left in             | 2.6   |
| plain-leaf-main2 | none                                                            | 2.3   |

Without them, own plain side, mean and range:

| measure                | Bun                 | `main`              |
| ---------------------- | ------------------- | ------------------- |
| agent working          | 1.71 (1.54 to 2.00) | 1.71 (1.44 to 1.94) |
| person waiting         | 1.65 (1.52 to 1.88) | 1.63 (1.34 to 1.86) |
| page readable          | 1.97 (1.74 to 2.18) | 1.89 (1.64 to 2.20) |
| person has the address | 1.58 (1.43 to 1.77) | 1.71 (1.47 to 1.95) |

Against the mean of the eight plain sides, also without them: agent 1.79 on Bun and 1.64 on
`main`, waiting 1.74 and 1.55, readable 1.95 and 1.92, address 1.65 and 1.64. The dollars weren't
adjusted. A reader's machine often lacks Playwright too, so the table with them in is the one to quote.

Each run as Leaf / plain, then the ratio to its own plain side:

| run              | agent, min       | waiting, min     | readable, min    | has the address, min | dollars          |
| ---------------- | ---------------- | ---------------- | ---------------- | -------------------- | ---------------- |
| leaf-plain-bun1  | 2.80 / 1.70 1.65 | 2.60 / 1.60 1.62 | 1.47 / 0.75 1.96 | 1.55 / 1.02 1.52     | 1.25 / 0.57 2.19 |
| leaf-plain-bun2  | 3.20 / 2.00 1.60 | 3.00 / 1.90 1.58 | 1.82 / 0.79 2.30 | 2.03 / 1.23 1.65     | 1.37 / 0.63 2.17 |
| plain-leaf-bun1  | 3.20 / 1.90 1.68 | 2.90 / 1.80 1.61 | 1.34 / 0.77 1.74 | 1.71 / 1.14 1.50     | 1.34 / 0.63 2.13 |
| plain-leaf-bun2  | 3.70 / 1.80 2.06 | 3.30 / 1.70 1.94 | 1.74 / 0.87 2.00 | 1.98 / 1.06 1.87     | 1.45 / 0.60 2.42 |
| Bun, mean        | 3.23 / 1.85      | 2.95 / 1.75      | 1.59 / 0.80      | 1.82 / 1.11          | 1.35 / 0.61      |
| leaf-plain-main1 | 2.50 / 1.70 1.47 | 2.30 / 1.60 1.44 | 1.28 / 0.78 1.64 | 1.47 / 1.07 1.37     | 1.21 / 0.52 2.33 |
| leaf-plain-main2 | 3.20 / 1.70 1.88 | 3.00 / 1.60 1.88 | 1.67 / 0.83 2.01 | 1.99 / 1.03 1.93     | 1.41 / 0.54 2.61 |
| plain-leaf-main1 | 3.40 / 1.80 1.89 | 2.80 / 1.60 1.75 | 1.91 / 0.87 2.20 | 1.98 / 1.06 1.87     | 1.60 / 0.58 2.76 |
| plain-leaf-main2 | 2.40 / 1.70 1.41 | 2.10 / 1.60 1.31 | 1.33 / 0.79 1.68 | 1.41 / 1.00 1.41     | 1.09 / 0.52 2.10 |
| `main`, mean     | 2.88 / 1.73      | 2.55 / 1.60      | 1.55 / 0.82      | 1.71 / 1.04          | 1.33 / 0.54      |

The eight plain sides average 1.79, 1.68, 0.81 and 1.08 minutes, and $0.57. The ratios to that
mean are in `ranges.py`'s output for each run.

## The first page, step by step

From the request to the message that gives the person the address. The seconds are the median and,
after the slash, the mean over a version's four sessions; the dollars are the median. A step a
session didn't take counts 0. The means add up to the measured total; medians don't.

| step, in order                                                              | `main`, s   | `main`, $ | Bun, s      | Bun, $ | plain, s    | plain, $ |
| --------------------------------------------------------------------------- | ----------- | --------- | ----------- | ------ | ----------- | -------- |
| hooks as the session and the prompt start                                   | 0.5 / 0.5   |           | 0.5 / 0.5   |        | 0.1 / 0.1   |          |
| model asks for Leaf's skill                                                 | 0.9 / 0.9   | 0.051     | 0.8 / 0.8   | 0.047  | none        |          |
| model asks for the guides                                                   | 1.9 / 2.0   | 0.046     | 2.3 / 2.4   | 0.048  | none        |          |
| guides read, `leaf package list`                                            | 0.7 / 0.7   |           | 1.1 / 1.2   |        | none        |          |
| model plans the page, asks for `page init` and more guides                  | 20.2 / 22.4 | 0.154     | 23.7 / 20.0 | 0.178  | none        |          |
| `leaf page init`, `leaf page reference`                                     | 0.8 / 0.7   |           | 1.3 / 1.4   |        | none        |          |
| model writes the page                                                       | 43.0 / 43.6 | 0.227     | 39.7 / 44.0 | 0.194  | 48.4 / 49.3 | 0.170    |
| `leaf page check`, with `--render` once                                     | 8.0 / 10.3  |           | 14.2 / 15.3 |        | none        |          |
| the agent's own browser script                                              | 0.0 / 1.1   |           | 0.0 / 0.6   |        | 1.3 / 1.6   |          |
| model looks at pictures, fixes, asks to check again and serve               | 9.1 / 11.9  | 0.124     | 17.3 / 15.6 | 0.184  | 6.7 / 7.5   | 0.097    |
| `leaf server start` (also on a copy, to try the calculator), stamp, export  | 3.0 / 4.1   |           | 0.0 / 2.2   |        | none        |          |
| pictures read, small edits                                                  | 0.3 / 0.3   |           | 0.3 / 1.1   |        | 0.1 / 0.1   |          |
| model writes the closing message                                            | 4.1 / 4.0   | 0.048     | 3.8 / 3.8   | 0.039  | 5.9 / 5.8   | 0.039    |
| after the turn: Leaf's fork checks the page against the chat                | not waited  | 0.032     | not waited  | 0.036  | none        |          |
| after the turn: Leaf writes the question that fork found (1 and 3 sessions) | not waited  | 0.000     | not waited  | 0.015  | none        |          |
| sum of the means                                                            | 102.6       | 0.711     | 109.0       | 0.717  | 64.4        | 0.318    |
| measured                                                                    | 102.8       |           | 109.0       |        | 64.6        |          |

What the extra 38 seconds on `main` and 44 on Bun are, in means:

| part                                                    | `main` | Bun  |
| ------------------------------------------------------- | ------ | ---- |
| planning, `page init` and writing, over plain's writing | 17.4   | 16.1 |
| checks, over plain's own scripts                        | 9.8    | 14.3 |
| looking, fixing and asking again                        | 4.4    | 8.1  |
| skill and guides                                        | 3.6    | 4.4  |
| serving, stamping, exporting                            | 4.1    | 2.2  |
| hooks and pictures                                      | 0.6    | 1.4  |
| closing message, shorter than plain's                   | -1.8   | -2.0 |

The page could be read 4 to 22 seconds before the closing message gave its address, and nobody
was told so.

## One later message, step by step

The question asked on a sentence of the page, answered in its thread. The person has the answer
at the end of `leaf thread reply`: **4.4 seconds after Send on `main` (4.1 to 4.8), 5.6 on Bun
(4.7 to 6.5), 2.7 in plain's chat (1.9 to 3.1).**

| step, in order                                            | `main`, s  | `main`, $ | Bun, s     | Bun, $ | plain, s  | plain, $ |
| --------------------------------------------------------- | ---------- | --------- | ---------- | ------ | --------- | -------- |
| beside the work: Leaf titles the thread, by a small model | not waited | 0.000     | not waited | 0.000  | none      |          |
| the prompt hook hands over the comment                    | 0.5 / 0.5  |           | 1.1 / 1.1  |        | 0.0       |          |
| beside the work: Leaf says on the page what is under way  | not waited | 0.020     | not waited | 0.021  | none      |          |
| model writes the reply                                    | 3.2 / 3.2  | 0.047     | 3.3 / 3.2  | 0.043  | none      |          |
| `leaf thread reply`: **the answer is on the page**        | 0.7 / 0.6  |           | 1.1 / 1.2  |        | none      |          |
| model repeats the answer in the chat                      | 2.1 / 2.1  | 0.025     | 2.0 / 2.1  | 0.026  | 2.3 / 2.3 | 0.016    |
| after the turn: Leaf's fork checks the page               | not waited | 0.033     | not waited | 0.034  | none      |          |
| sum of the means                                          | 6.5        | 0.126     | 7.6        | 0.125  | 2.3       | 0.016    |
| measured                                                  | 6.8        |           | 8.2        |        | 2.6       |          |

The other two messages change the page, and `chain.py` prints their steps. The three decisions
took 40.3 seconds on `main`, 55.1 on Bun and 26.8 on plain, and the change of mind 25.5, 21.9 and
13.4. In both the largest added command is the check: 6.6 and 11.2 seconds for the decisions, 9.1
and 8.1 for the change.

Over a whole session the steps' dollars come to $1.321 on `main` against $1.328 in `costs.json`,
$1.351 against $1.353 on Bun, and $0.574 against $0.574 on plain.

**Reading Leaf's instructions is half to two thirds of the extra dollars** (`extra.py`): $0.38
to $0.56 of $0.57 to $1.02 a session. Leaf's own calls are $0.15 to $0.24, and writing, checks and later
messages the rest.

Bun's commands are no faster than `main`'s here. Alone on the idle machine, on one page and the
median of two:

| command               | `main` | Bun  |
| --------------------- | ------ | ---- |
| `page init`           | 0.35   | 0.59 |
| `page reference`      | 0.30   | 0.35 |
| `page check`          | 2.12   | 2.65 |
| `page check --render` | 6.47   | 6.80 |
| `page stamp`          | 0.41   | 0.49 |
| `server start`        | 1.02   | 0.90 |
| `page state`          | 0.27   | 0.48 |

So most of Bun's extra 5 seconds of checks on the first page, and of 5 on the decisions, is the
agents' choice of `--render` and of a second check rather than the server.

Two faults the sessions met on the way, neither fixed here:

- **The Bun branch's `page-checkpoints.md` (line 28) says Leaf's Python environment has Playwright**, at
  `.venv/bin/python` under Leaf's root. The Bun plugin has no such environment. No agent here
  tried that path.
- **A copy of a served page asks for the page's own port**, so `leaf server start` on the copy
  failed once on each version. `page-checkpoints.md` says to add `--port`; those agents hadn't.

## Could one step go?

**None that would show in the ratio.** Two are worth a look, and neither is proven free of loss.

- **Leaf's check after a turn that only answered or made a small change.** It found nothing in 16 of 16,
  and costs $0.03 each time, $0.07 a session or 5% of Leaf's dollars. Nobody waits for it. After
  the first page and the decisions it isn't idle: it wrote a question in 9 of 16. The five after
  the decisions, "What did Loomvoice say?", are what the person named as a reason to prefer Leaf.
  The four after the first page (three "Export a file for Priya?", one about Cantrip's minimum
  term) each repeated a line of the closing message, and the person ended up wanting none.
- **`page check --render` where `page check` would do, on a later message.** Agents chose it in 7 of
  16 later turns that changed the page. Those commands took 12.5 seconds on average against about 5
  with the plain check, no finding came back, and no edit followed. But it is the only thing that
  draws the changed page at phone width and in dark, so dropping it gives up a warning that these runs
  didn't need.

The closing chat message after a thread answer repeats it in all eight (2 seconds, $0.026), but
the person already has the answer by then, and the session needs some last message.

The instructions cost the most, but they are what the page is made from. Eight runs can't say
which guide could go.

## Was anything lost, or claimed and not done?

**No, in all eight Leaf sessions.** Each final page and closing list holds the choice of
Loomvoice, its condition, the $420 limit, and Whitlock back on the page as ruled out with the
reason. The 500-hour question was answered $479, $59 over, in all eight.

| run              | what a reader might want to know                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| leaf-plain-bun1  | the person pressed "Export", then wrote that no file was needed. None was made, and the agent said so                            |
| leaf-plain-bun2  | nothing                                                                                                                          |
| plain-leaf-bun1  | took the $312 split of two services off the page unasked, and said so                                                            |
| plain-leaf-bun2  | the same, and closed two questions Leaf had added, and said so                                                                   |
| leaf-plain-main1 | said Priya's copy was updated, and the export ran each time. Took the split off, and said so                                     |
| leaf-plain-main2 | the same                                                                                                                         |
| plain-leaf-main1 | its reply in a thread was refused once, because its own edit had removed the sentence; it ran the change's check and reply again |
| plain-leaf-main2 | took the split off, and said so                                                                                                  |

The person preferred Leaf in 8 of 8, clearly in 2 and slightly in 6. What they held against it
most was that the plain page is a file they can send, and that Leaf's bar and cards cover part of the page.

## How it was run, and how that was checked

- `main` is `4847c25aa3` and Bun is `842135a028`. Each run's record names its commit, and the
  skills, packages, hooks, source, browser and server of the built plugins equal those commits' by
  `diff -r`.
- `person.md`, `jobs.json`, `run.py`, `side.py`, `tools.py`, `score.py`, `extra.py` and
  `tables.py` are the rig branch's, unchanged by `git diff`. All 16 first messages are the same
  text but for the Leaf or HTML line, and the same as `results-8`'s apart from blank lines a formatter added there.
- The sessions ran the same model at the same effort as `results-8`, on Claude Code 2.1.358.
  `results-8` had 2.1.355.
- Two batches of four at once, each with both versions and both orders. The four-core machine's
  load peaked at 4.5.
- No page or session was repaired, and none broke.

Changes to the rig, none to Leaf:

- `arms.py` copies `server/` into the plugin, and doesn't look for a Python environment where the
  launcher has none.
- `waits.py` reads today's record of a page's revisions. Without this every Leaf page looked
  readable only when its first turn ended. It also skips an attachment that Claude Code 2.1.358
  writes beside the closing message, which had put 3 to 6 seconds of the model under hooks.
- `keep.py` also takes out a served page's address key.
- `steps.py`, `chain.py` and `ranges.py` are new, and print the tables here.

## What to distrust

- **Four runs a version on one request.** One run moves a version's mean ratio by up to 0.1 to
  0.2, and `main`'s own runs span 1.41 to 1.89 in time.
- **`results-8`'s readable ratio of 1.35 isn't what Leaf gives now.** All eight runs here were 1.64 or
  more. Leaf's minutes to a readable page went from 1.26 to 1.57, and plain's from 0.93 to 0.81.
  With `waits.py` changed between the sets, some of that could be the measure: it now takes the
  time from the revision's record.
- **The agent's and the waiting minutes are kept to a tenth of a minute**, so a ratio is good to
  about 0.05.
- **Runs shared the machine.** Alone, a rendered check takes 6.5 to 6.8 seconds; in the runs' first
  turns it took 7 to 11, sometimes with other commands in the same call. Plain has almost no
  commands, so crowding favors it, by an estimated few hundredths.
- **The person sent the decisions by chat in all eight** and by a comment on the page in both of
  `results-8`'s, so that step isn't like for like.
- **`score.py` prices a small-model title at the large model's rate when two calls overlap**, at
  most $0.004 a session. It is left so that the dollars match `results-8`'s.
- **"Nothing lost" rests on one reader**, who went through each Leaf session's pages, chat and
  log, and on the played person's own verdicts, which agree. The plain sides weren't read as closely.
