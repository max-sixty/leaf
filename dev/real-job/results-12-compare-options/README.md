# compare-options on the commit that put the Bun server on `main`

**A Leaf page cost 2.7 times a plain HTML page's dollars and took 2.1 times the agent's
minutes, over eight pairs**: 1.37 against 0.52 dollars, and 3.3 against 1.6 minutes. On
24 December the same request came to 2.3 and 1.7.

**Most of the rise is the plain side getting cheaper.** Leaf's session cost 2% more than on
24 December (1.37 against 1.34 dollars), and the plain one 10% less (0.52 against 0.57). The
plain side has no Leaf in it, so nothing Leaf changed explains its fall.

Leaf is `8a8312a752` for all eight. Both sides ran Claude Code 2.1.358, as on 24 December. All
238 agent turns, on both sides, were `claude-opus-5-6` (`*-models.txt`).

## The eight pairs

Leaf / plain, then the ratio. Minutes are the agent's turns, and dollars are at list price with
Leaf's own model calls in.

| run              | first | minutes   | times as long | dollars     | times the cost |
| ---------------- | ----- | --------- | ------------- | ----------- | -------------- |
| leaf-plain-main1 | Leaf  | 3.3 / 1.5 | 2.2           | 1.28 / 0.48 | 2.7            |
| plain-leaf-main1 | plain | 3.1 / 1.7 | 1.8           | 1.33 / 0.55 | 2.4            |
| leaf-plain-main2 | Leaf  | 3.8 / 1.5 | 2.5           | 1.52 / 0.46 | 3.3            |
| plain-leaf-main2 | plain | 3.5 / 1.6 | 2.2           | 1.36 / 0.55 | 2.5            |
| leaf-plain-main3 | Leaf  | 2.9 / 1.8 | 1.6           | 1.31 / 0.54 | 2.4            |
| plain-leaf-main3 | plain | 3.3 / 1.7 | 1.9           | 1.34 / 0.56 | 2.4            |
| leaf-plain-main4 | Leaf  | 3.4 / 1.5 | 2.3           | 1.49 / 0.47 | 3.2            |
| plain-leaf-main4 | plain | 3.3 / 1.5 | 2.2           | 1.30 / 0.51 | 2.5            |
| **mean**         |       | 3.3 / 1.6 | **2.1**       | 1.37 / 0.52 | **2.7**        |

Single pairs run from 2.4 to 3.3 times the cost and 1.6 to 2.5 times as long. Drawing eight pairs
again from these, 95% of the means fall between 2.5 and 2.9 in dollars and 1.9 and 2.3 in minutes.
On 24 December it was 2.2 to 2.5 and 1.6 to 1.9.

## Where the extra went

Means of eight sessions, with 24 December's from `results-11-compare-options`. "Extra" is Leaf less
plain.

| message             | 24 Dec, s    | extra | now, s       | extra | 24 Dec, $     | extra | now, $        | extra |
| ------------------- | ------------ | ----- | ------------ | ----- | ------------- | ----- | ------------- | ----- |
| the first page      | 105.8 / 64.4 | 41    | 116.5 / 55.2 | 61    | 0.714 / 0.318 | 0.40  | 0.755 / 0.265 | 0.49  |
| the three decisions | 47.4 / 26.5  | 21    | 50.9 / 25.8  | 25    | 0.339 / 0.145 | 0.19  | 0.326 / 0.142 | 0.18  |
| the question        | 7.0 / 2.3    | 5     | 7.9 / 2.2    | 6     | 0.126 / 0.016 | 0.11  | 0.130 / 0.012 | 0.12  |
| the change of mind  | 23.5 / 13.1  | 10    | 25.1 / 13.2  | 12    | 0.158 / 0.095 | 0.06  | 0.158 / 0.095 | 0.06  |

**All of the added dollars, and 20 of the added 27 seconds, are on the first page.** Its steps:

| step of the first page                     | 24 Dec, s   | now, s      | 24 Dec, $     | now, $        |
| ------------------------------------------ | ----------- | ----------- | ------------- | ------------- |
| Leaf's skill and guides, plan, `page init` | 26.6 / none | 27.1 / none | 0.257 / none  | 0.265 / none  |
| model writes the page                      | 43.8 / 49.3 | 50.4 / 44.5 | 0.208 / 0.174 | 0.232 / 0.154 |
| model looks, fixes, asks to check again    | 13.8 / 7.5  | 14.7 / 3.4  | 0.160 / 0.107 | 0.178 / 0.072 |
| `leaf page check`, or plain's own script   | 13.7 / 1.6  | 15.3 / 1.3  |               |               |
| `leaf` serve, stamp and export             | 3.1 / none  | 4.8 / none  |               |               |
| closing message                            | 3.9 / 5.8   | 3.9 / 5.8   | 0.046 / 0.037 | 0.036 / 0.040 |
| Leaf's own calls after the turn            | not waited  | not waited  | 0.043 / none  | 0.043 / none  |

By what it bought (`extra.json`), reading Leaf's instructions is still the largest part, $0.45 of the
$0.85 extra (24 December: $0.44 of $0.77), and Leaf's own calls are $0.19 on both dates. What grew is
writing the first page: $0.17 extra from $0.09, half of it Leaf's agent writing more and half
plain's writing less.

After the first page, the added seconds are commands. Over whole sessions, agents ran
`leaf page check --render` 21 times against 15, and `leaf page export` 10 times against 6. The checks
themselves are no slower than 24 December's Bun build: alone, a check takes 2.5 seconds against 2.7,
and a rendered one 6.8 on both. An export takes 2.3.

## Stray delays

No command or model call stalled. The longest command took 19.1 seconds, for a rendered check, a
stamp, a serve and an export in one. This machine's Python has no Playwright, which cost:

| run              | side  | seconds | what                                                     |
| ---------------- | ----- | ------- | -------------------------------------------------------- |
| leaf-plain-main3 | Leaf  | 8.4     | its test script failed (1.9), and it wrote another (6.5) |
| plain-leaf-main4 | Leaf  | 10.6    | the same (3.0 and 7.6, small edits to the page included) |
| plain-leaf-main2 | plain | 0.8     | it asked whether Playwright was there, and used Chrome   |
| plain-leaf-main3 | plain | 0.9     | the same                                                 |
| plain-leaf-main4 | plain | 0.8     | the same                                                 |

They are left in. Without them the minutes are still 2.1 times. On 24 December the same lack cost
plain sessions 2 to 6 seconds in seven of eight.

## Was anything the person decided lost?

**No, on either side, in all eight.** Every final page and closing list holds Loomvoice, its
condition, the $420 limit and Whitlock back as ruled out with the reason. Every session answered the
500-hour question with $479, $59 over.

**In leaf-plain-main3 the page mangled the person's question.** They selected the sentence and typed
without first clicking the comment box. The first letters ran as keyboard shortcuts, which opened
design mode, and the comment arrived as "to in a month with 500 hours?" on Cantrip's cost. The agent
answered for Cantrip first and gave Loomvoice's $479 as well. That is the one pair where the person
preferred the plain page, slightly. They preferred Leaf in the other seven, clearly in four.

Nothing broke, and no page or session was repaired.

## How it was run

- `person.md`, `jobs.json`, `run.py`, `side.py`, `tools.py`, `score.py` and `waits.py` are unchanged
  from 24 December, and so are the models and the effort.
- Two batches of four at once, two of each order in each. The four-core machine's load peaked at 4.9.
- Before the eight, one check that both sides start and answer one word. Its first try failed on
  a relative path in the check's own script, before any model call.
- After the eight, two more one-word starts, with and without the artifact variable, to see what it
  changes. Neither is counted.
- The plugin's server, skills, packages, hooks, browser and launcher equal the commit's by `diff -r`.

Changes to the rig, none to Leaf:

- `claude` starts with `CLAUDE_CODE_DISABLE_ARTIFACT=1`. 24 December's rig only denied the tool.
- `keep.py` writes each side's `*-models.txt`.

## What to distrust

- **The artifact variable is a difference from 24 December, on both sides.** Without it Claude Code
  lists three artifact skills and a scratchpad directory, 650 tokens in every prompt. That is the
  whole difference in the first prompt's size between the sets, and the tokens cost under a cent.
  Whether the wording made the plain agent write and check more isn't known. Plain sessions run
  without the variable on this machine would settle it.
- **2.7 is 2.66 before rounding, and it leans on the plain side.** Against 24 December's plain mean,
  today's Leaf sessions come to 2.4 and 1.9. That is still above 2.3 and 1.7.
- **Eight pairs of one request**, with one model as both agents, the person and the judge.
- **The rig runs Leaf's server from source, as on 24 December.** An installed plugin runs a bundle
  that saves 0.2 to 0.4 seconds a command, so an install is a few seconds a session faster.
- **Runs shared the machine.** Alone, a rendered check takes 6.8 seconds, and in the runs' first
  turns 7.6 to 8.5. Plain has almost no commands, so sharing favors it slightly.
- **"Nothing lost" rests on one reader** of the Leaf sessions' final pages and closing lists, on a
  search of the plain ones, and on the played person, who agrees.
