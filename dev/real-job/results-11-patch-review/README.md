# patch-review on two versions of Leaf, eight sessions

`main` is `4847c25aa3`; Bun is `842135a028`, the rewritten server. Four sessions each, two
with Leaf first and two with plain HTML first, taken in turn, never more than four at once,
on 25 December. Every session ran to its end, and none was repaired, stopped or left out.

**For this request a page from Leaf took 1.19 times as long as plain HTML on `main` and 1.39
on Bun, and cost 1.57 and 1.61 times as much.** With three stray waits of a Leaf agent's own
test script and one of a plain agent's taken out, the times are 1.20 and 1.29. Four sessions
a version can't rank `main` against Bun on time: their singles overlap, and 99 of Bun's
seconds in one session are a stray.

## Ratios

Each cell is Leaf / plain and the ratio of the two means, in minutes or dollars, then the
ratio to the mean of all eight plain sides. Dollars hold Leaf's own model calls.

| | `results-8`, 2 runs | `main`, 4 runs | Bun, 4 runs |
| --- | --- | --- | --- |
| agent's minutes | 6.25 / 5.35 = 1.17 | 6.30 / 5.28 = 1.19, 1.20 | 7.25 / 5.20 = 1.39, 1.38 |
| person waiting | 5.80 / 5.10 = 1.14 | 5.67 / 4.88 = 1.16, 1.19 | 6.20 / 4.65 = 1.33, 1.30 |
| page they can read | 4.25 / 3.35 = 1.27 | 3.66 / 3.06 = 1.20, 1.21 | 4.59 / 3.02 = 1.52, 1.51 |
| first turn finished | 4.35 / 3.92 = 1.11 | 3.95 / 3.69 = 1.07, 1.06 | 4.70 / 3.75 = 1.25, 1.26 |
| dollars | 2.52 / 1.66 = 1.52 | 2.48 / 1.57 = 1.57, 1.59 | 2.47 / 1.53 = 1.61, 1.59 |

Lowest and highest single session, against its own plain side:

| | `results-8` | `main` | Bun |
| --- | --- | --- | --- |
| agent's minutes | 0.87 to 1.47 | 1.02 to 1.50 | 1.15 to 1.65 |
| person waiting | 0.83 to 1.47 | 1.00 to 1.43 | 0.94 to 1.73 |
| page they can read | 0.96 to 1.60 | 1.07 to 1.27 | 1.10 to 1.81 |
| dollars | 1.35 to 1.70 | 1.37 to 1.90 | 1.37 to 1.90 |

Each session: Leaf / plain = ratio to its own plain side, then to the mean of all eight.

| session | agent | waiting | readable | dollars | of which Leaf's own calls |
| --- | --- | --- | --- | --- | --- |
| main 1, Leaf first | 5.6 / 5.5 = 1.02, 1.07 | 5.3 / 5.3 = 1.00, 1.11 | 3.57 / 3.33 = 1.07, 1.17 | 2.14 / 1.56 = 1.37, 1.38 | 0.25 |
| main 2, Leaf first | 6.0 / 5.7 = 1.05, 1.15 | 5.2 / 4.9 = 1.06, 1.09 | 3.84 / 3.02 = 1.27, 1.26 | 2.31 / 1.68 = 1.38, 1.49 | 0.29 |
| main 1, plain first | 7.5 / 5.0 = 1.50, 1.43 | 6.6 / 4.6 = 1.43, 1.39 | 3.35 / 2.72 = 1.23, 1.10 | 2.89 / 1.52 = 1.90, 1.86 | 0.36 |
| main 2, plain first | 6.1 / 4.9 = 1.24, 1.16 | 5.6 / 4.7 = 1.19, 1.18 | 3.89 / 3.17 = 1.23, 1.28 | 2.56 / 1.53 = 1.67, 1.65 | 0.31 |
| Bun 1, Leaf first | 7.6 / 4.6 = 1.65, 1.45 | 7.1 / 4.4 = 1.61, 1.49 | 4.86 / 2.98 = 1.63, 1.60 | 2.58 / 1.44 = 1.79, 1.66 | 0.33 |
| Bun 2, Leaf first | 7.4 / 5.8 = 1.28, 1.41 | 6.7 / 5.6 = 1.20, 1.41 | 5.47 / 3.03 = 1.81, 1.80 | 2.25 / 1.64 = 1.37, 1.45 | 0.25 |
| Bun 1, plain first | 8.0 / 5.2 = 1.54, 1.53 | 6.4 / 3.7 = 1.73, 1.34 | 4.60 / 2.94 = 1.56, 1.51 | 2.78 / 1.46 = 1.90, 1.79 | 0.34 |
| Bun 2, plain first | 6.0 / 5.2 = 1.15, 1.15 | 4.6 / 4.9 = 0.94, 0.97 | 3.43 / 3.12 = 1.10, 1.13 | 2.28 / 1.59 = 1.43, 1.47 | 0.25 |

### Stray waits

| session | side | seconds | what |
| --- | --- | --- | --- |
| Bun 2, Leaf first | Leaf | 99 | the agent's command ended in a `cat` with no input, which sat until the 120-second limit. Its test had finished; first page |
| Bun 1, plain first | Leaf | 30 | its test script clicked a hidden duplicate of a file's name and waited out Playwright's default; first page |
| main 2, Leaf first | Leaf | 30 | the same click; first page |
| main 2, Leaf first | plain | about 30 | a click that never landed, its failure swallowed by the script; the change of mind |

Without them, dollars as before, against own plain and all eight:

| | `main` | Bun |
| --- | --- | --- |
| agent's minutes | 1.20, 1.19 | 1.29, 1.30 |
| person waiting | 1.17, 1.18 | 1.22, 1.20 |
| page they can read | 1.16, 1.16 | 1.34, 1.33 |
| first turn finished | 1.04, 1.03 | 1.11, 1.12 |

Single sessions then run from 1.02 to 1.50 of plain's agent time on `main`, and from 0.99 to
1.65 on Bun. No model call was retried, and none ran more than 14 seconds past what its
length predicts.

## Where the seconds go

**Leaf's agent spends about 65 fewer seconds writing the first page than the plain one, and
spends them again checking it.** On `main` the first page came 15 seconds later in all, on
Bun 57; without the strays, 8 and 24.

1. **`leaf page check`**, three or four times a first page. On `main`, where the page's log
   times it, 33, 34, 56 and 48 seconds a session, so 43. Bun's log has no such times.
2. **A test script of the agent's own on a copy of the page**, which `SKILL.md` asks for: 24
   seconds on `main` and 35 on Bun without strays, 32 and 68 with them, and about 10 more to
   write it.
3. **On Bun, finding a browser to run that script**, 7 to 23 seconds a session. The guidance
   (`page-checkpoints.md`) says Leaf's Python has Playwright, and on `main` it does. Bun's
   `pyproject.toml` moved it to the dev group, so in all four sessions the import failed and
   the agent went looking; one made an environment and downloaded it. The line is still
   there at the branch's tip, `265e0a196`.

In four of the eight sessions the first check also failed because `lf-diff` refuses a patch
without `diff --git` lines, which this request's patch lacks. A model turn and another check
put it right, about 16 seconds each time.

**Later messages.** From Send to the answer on the page, mean: a question 6.1 seconds on
`main` and 8.5 on Bun, against 3.4 and 3.0 in plain's chat; the decisions 69 and 60; the
change of mind 31 and 37. Leaf's turn then runs on, mostly for a closing chat message, which
takes 2 to 4 seconds and 4 to 5 cents.

**Bun's own commands are slower here.** One at a time on the idle machine, medians of six to
eight, `main` then Bun in seconds: hook 0.17, 0.37; `page state` 0.40, 0.62; `page init`
0.44, 0.77; `page reference` 0.35, 0.45; `page check` 3.8, 4.6; `page check --render` 14.4,
17.6; `server start` 1.1, 1.4; `server stop` 1.6, 1.2. The container sets
`BUN_OPTIONS=--smol`; the hook and `page state` were no faster without it.

### Every step, in the order it first happens

"First page" runs from the request to the closing message that gives the address. The others
run from Send to the turn's end. Times, seconds and dollars are medians of four, so they
don't add up; "extra" is the mean of Leaf minus plain, and does, to the measured total. A
model turn's dollars are its whole call. A step seen in one session of four has a median of
0. Leaf's own calls run beside the session, so they have no seconds. Steps under a third of
   a second and a cent are together in "everything else". `steps.json` has each session's.

#### main, first page

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| hooks and harness notes after commands | 17 | 0.6 | 0.0 | +0.7 | 0.000 | +0.000 |
| **model turn** asking for reading instructions | 2 | 3.9 | 0.0 | +4.2 | 0.120 | +0.147 |
| reading instructions | 6 | 1.6 | 0.0 | +1.6 | 0.000 | +0.000 |
| other shell command | 3 | 0.3 | 3.9 | -4.1 | 0.000 | +0.000 |
| **model turn** that writes or thinks at length | 7.5 | 138.7 | 207.3 | -68.1 | 1.046 | -0.061 |
| `leaf page check` | 3 | 28.1 | 0.0 | +30.2 | 0.000 | +0.000 |
| browser scripts it wrote | 0.5 | 5.6 | 5.2 | +5.1 | 0.000 | +0.000 |
| **model turn**: closing message | 1 | 4.2 | 0.0 | +4.1 | 0.037 | +0.036 |
| Leaf's own large-model call, after the turn | 2 | 0.0 | 0.0 | +0.0 | 0.066 | +0.067 |
| **model turn** asking for `leaf page check` | 1 | 3.2 | 0.0 | +2.6 | 0.055 | +0.047 |
| **model turn** asking for looking at a picture | 2 | 7.1 | 0.8 | +4.5 | 0.076 | +0.053 |
| `leaf page check` and its own browser script, one command | 1.5 | 40.4 | 0.0 | +33.9 | 0.000 | +0.000 |
| `leaf server stop` | 0.5 | 1.1 | 0.0 | +1.4 | 0.000 | +0.000 |
| `leaf server start` | 0.5 | 0.1 | 0.0 | +0.6 | 0.000 | +0.000 |
| `leaf page stamp` | 0 | 0.0 | 0.0 | +0.4 | 0.000 | +0.000 |
| **model turn** asking for `leaf page stamp` | 0 | 0.0 | 0.0 | +0.3 | 0.000 | +0.010 |
| **model turn** asking for `leaf server start` | 0 | 0.0 | 0.0 | +0.5 | 0.000 | +0.014 |
| **model turn** asking for browser scripts it wrote | 0 | 0.0 | 2.5 | -2.5 | 0.000 | -0.056 |
| everything else | | | | +0.0 | | +0.006 |
| **measured, mean** | | **236.7** | **221.2** | **+15.4** | **1.375** | **+0.263** |

#### main, decisions

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| prompt hook hands over the message | 1.5 | 0.7 | 0.0 | +0.7 | 0.000 | +0.000 |
| **model turn** that writes or thinks at length | 4 | 48.2 | 52.2 | -2.5 | 0.345 | +0.102 |
| reading instructions | 2.5 | 1.2 | 0.0 | +1.2 | 0.000 | +0.000 |
| `leaf page check` | 1.5 | 12.9 | 0.0 | +16.1 | 0.000 | +0.000 |
| `leaf thread create` | 0 | 0.0 | 0.0 | +0.4 | 0.000 | +0.000 |
| **model turn**: closing message | 1 | 3.9 | 0.0 | +4.0 | 0.049 | +0.049 |
| Leaf's own large-model call, after the turn | 1 | 0.0 | 0.0 | +0.0 | 0.046 | +0.046 |
| `leaf task create` | 0 | 0.0 | 0.0 | +0.6 | 0.000 | +0.000 |
| **model turn** asking for `leaf page check` | 0.5 | 2.0 | 0.0 | +2.1 | 0.025 | +0.034 |
| **model turn** asking for looking at a picture | 0.5 | 1.8 | 1.1 | +0.6 | 0.034 | +0.010 |
| `leaf page check` and its own browser script, one command | 0 | 0.0 | 0.0 | +1.9 | 0.000 | +0.000 |
| **model turn** asking for reading instructions | 0.5 | 1.4 | 0.0 | +1.7 | 0.031 | +0.031 |
| browser scripts it wrote | 0 | 0.0 | 2.0 | +0.6 | 0.000 | +0.000 |
| `leaf page stamp` | 0 | 0.0 | 0.0 | +0.5 | 0.000 | +0.000 |
| other shell command | 0.5 | 0.0 | 4.9 | -5.5 | 0.000 | +0.000 |
| Leaf's own large-model call, during the turn | 1 | 0.0 | 0.0 | +0.0 | 0.015 | +0.015 |
| **model turn** asking for other shell command | 0 | 0.0 | 0.0 | -0.1 | 0.000 | +0.011 |
| `leaf thread reply` | 0 | 0.0 | 0.0 | +0.5 | 0.000 | +0.000 |
| **model turn** asking for browser scripts it wrote | 0 | 0.0 | 0.0 | -0.5 | 0.000 | -0.008 |
| everything else | | | | +0.5 | | +0.000 |
| **measured, mean** | | **86.0** | **63.2** | **+22.8** | **0.589** | **+0.291** |

#### main, question

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| prompt hook hands over the message | 1 | 0.6 | 0.0 | +0.6 | 0.000 | +0.000 |
| **model turn** that writes or thinks at length | 0 | 0.0 | 0.0 | +1.9 | 0.000 | +0.016 |
| `leaf page check` | 0 | 0.0 | 0.0 | +5.3 | 0.000 | +0.000 |
| **model turn**: closing message | 1 | 2.0 | 3.1 | -1.0 | 0.040 | +0.011 |
| Leaf's own large-model call, during the turn | 1.5 | 0.0 | 0.0 | +0.0 | 0.031 | +0.032 |
| Leaf's own large-model call, after the turn | 1 | 0.0 | 0.0 | +0.0 | 0.046 | +0.046 |
| **model turn** asking for `leaf thread reply` | 1 | 3.6 | 0.0 | +2.8 | 0.056 | +0.043 |
| `leaf thread reply` | 1 | 0.7 | 0.0 | +0.6 | 0.000 | +0.000 |
| everything else | | | | +0.0 | | +0.000 |
| **measured, mean** | | **13.7** | **3.4** | **+10.2** | **0.177** | **+0.148** |

#### main, change

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| **model turn** that writes or thinks at length | 2 | 26.0 | 14.8 | +9.5 | 0.180 | +0.084 |
| `leaf page check` | 1.5 | 8.2 | 0.0 | +9.9 | 0.000 | +0.000 |
| **model turn**: closing message | 1 | 3.6 | 1.9 | +1.5 | 0.054 | +0.026 |
| Leaf's own large-model call, after the turn | 2 | 0.0 | 0.0 | +0.0 | 0.076 | +0.071 |
| prompt hook hands over the message | 2 | 0.9 | 0.0 | +0.7 | 0.000 | +0.000 |
| Leaf's own large-model call, during the turn | 1 | 0.0 | 0.0 | +0.0 | 0.033 | +0.026 |
| `leaf page stamp` | 0 | 0.0 | 0.0 | +0.5 | 0.000 | +0.000 |
| **model turn** asking for `leaf page check` | 0 | 0.0 | 0.0 | +0.9 | 0.000 | +0.016 |
| other shell command | 0 | 0.0 | 4.8 | -10.7 | 0.000 | +0.000 |
| **model turn** asking for looking at a picture | 0 | 0.0 | 0.7 | -0.9 | 0.000 | -0.023 |
| everything else | | | | +0.4 | | +0.000 |
| **measured, mean** | | **42.1** | **30.4** | **+11.7** | **0.335** | **+0.201** |

#### Bun, first page

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| hooks and harness notes after commands | 17 | 2.2 | 0.0 | +2.5 | 0.000 | +0.000 |
| **model turn** asking for reading instructions | 2.5 | 5.4 | 2.4 | +3.1 | 0.185 | +0.136 |
| reading instructions | 6 | 2.8 | 0.0 | +3.7 | 0.000 | +0.000 |
| other shell command | 4 | 0.6 | 3.0 | -9.3 | 0.000 | +0.000 |
| **model turn** that writes or thinks at length | 7 | 139.6 | 197.4 | -65.1 | 0.923 | -0.043 |
| `leaf page check` | 2 | 24.6 | 0.0 | +25.5 | 0.000 | +0.000 |
| `leaf page check` and its own browser script, one command | 1 | 17.9 | 0.0 | +25.4 | 0.000 | +0.000 |
| **model turn** asking for browser scripts it wrote | 2.5 | 7.2 | 0.0 | +6.8 | 0.082 | +0.079 |
| browser scripts it wrote | 4 | 46.0 | 4.9 | +52.1 | 0.000 | +0.000 |
| **model turn** asking for looking at a picture | 1 | 2.8 | 2.2 | +3.2 | 0.058 | +0.005 |
| **model turn**: closing message | 1 | 3.8 | 0.0 | +4.0 | 0.042 | +0.041 |
| Leaf's own large-model call, after the turn | 1 | 0.0 | 0.0 | +0.0 | 0.040 | +0.039 |
| **model turn** asking for other shell command | 0.5 | 1.7 | 0.0 | +0.9 | 0.032 | +0.026 |
| **model turn** asking for `leaf page check` | 0 | 0.0 | 0.0 | +1.0 | 0.000 | +0.018 |
| `leaf page stamp` | 0 | 0.0 | 0.0 | +0.6 | 0.000 | +0.000 |
| **model turn** asking for `leaf server start` | 0 | 0.0 | 0.0 | +0.9 | 0.000 | +0.019 |
| `leaf server start` | 0 | 0.0 | 0.0 | +0.7 | 0.000 | +0.000 |
| everything else | | | | +0.6 | | +0.000 |
| **measured, mean** | | **281.9** | **225.3** | **+56.6** | **1.399** | **+0.320** |

#### Bun, decisions

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| prompt hook hands over the message | 1 | 2.4 | 0.0 | +2.4 | 0.000 | +0.000 |
| **model turn** asking for reading instructions | 0 | 0.0 | 0.0 | +0.9 | 0.000 | +0.014 |
| reading instructions | 2.5 | 0.8 | 0.0 | +2.8 | 0.000 | +0.000 |
| hooks and harness notes after commands | 2 | 0.5 | 0.0 | +0.7 | 0.000 | +0.000 |
| **model turn** that writes or thinks at length | 3 | 40.5 | 43.5 | +0.6 | 0.282 | +0.102 |
| `leaf page check` | 2 | 17.0 | 0.0 | +20.6 | 0.000 | +0.000 |
| **model turn** asking for looking at a picture | 1 | 2.0 | 1.2 | +0.7 | 0.040 | +0.007 |
| **model turn**: closing message | 1 | 3.6 | 0.0 | +4.2 | 0.047 | +0.054 |
| Leaf's own large-model call, during the turn | 0.5 | 0.0 | 0.0 | +0.0 | 0.014 | +0.021 |
| Leaf's own large-model call, after the turn | 1.5 | 0.0 | 0.0 | +0.0 | 0.056 | +0.069 |
| `leaf server start` | 0 | 0.0 | 0.0 | +1.4 | 0.000 | +0.000 |
| **model turn** asking for `leaf task status` | 0 | 0.0 | 0.0 | +1.1 | 0.000 | +0.011 |
| `leaf task status` | 0 | 0.0 | 0.0 | +0.8 | 0.000 | +0.000 |
| other shell command | 0 | 0.0 | 2.3 | -2.4 | 0.000 | +0.000 |
| `leaf page state` | 0 | 0.0 | 0.0 | +0.4 | 0.000 | +0.000 |
| `leaf thread create` | 0 | 0.0 | 0.0 | +0.8 | 0.000 | +0.000 |
| browser scripts it wrote | 0 | 0.0 | 0.0 | -0.8 | 0.000 | +0.000 |
| everything else | | | | +0.6 | | +0.004 |
| **measured, mean** | | **79.8** | **45.1** | **+34.6** | **0.510** | **+0.282** |

#### Bun, question

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| prompt hook hands over the message | 1 | 1.6 | 0.0 | +1.5 | 0.000 | +0.000 |
| **model turn** asking for `leaf thread reply` | 0 | 0.0 | 0.0 | +1.1 | 0.000 | +0.015 |
| `leaf thread reply` | 1 | 1.5 | 0.0 | +1.2 | 0.000 | +0.000 |
| **model turn**: closing message | 1 | 2.6 | 2.7 | -0.1 | 0.039 | +0.011 |
| Leaf's own large-model call, during the turn | 1 | 0.0 | 0.0 | +0.0 | 0.032 | +0.031 |
| Leaf's own large-model call, after the turn | 1 | 0.0 | 0.0 | +0.0 | 0.045 | +0.044 |
| **model turn** that writes or thinks at length | 1 | 5.3 | 0.0 | +4.1 | 0.059 | +0.046 |
| reading instructions | 0 | 0.0 | 0.0 | +0.6 | 0.000 | +0.000 |
| everything else | | | | +0.2 | | +0.000 |
| **measured, mean** | | **11.7** | **3.0** | **+8.7** | **0.176** | **+0.148** |

#### Bun, change

| step | times | Leaf, s | plain, s | extra, s | Leaf, $ | extra, $ |
| --- | --- | --- | --- | --- | --- | --- |
| prompt hook hands over the message | 1 | 1.2 | 0.0 | +1.1 | 0.000 | +0.000 |
| **model turn** that writes or thinks at length | 2 | 39.2 | 14.3 | +5.6 | 0.191 | +0.040 |
| `leaf page check` | 1 | 15.3 | 0.0 | +14.5 | 0.000 | +0.000 |
| **model turn** asking for `leaf task status` | 0 | 0.0 | 0.0 | +0.7 | 0.000 | +0.014 |
| `leaf task status` | 0 | 0.0 | 0.0 | +0.6 | 0.000 | +0.000 |
| **model turn**: closing message | 1 | 3.2 | 2.3 | +1.0 | 0.048 | +0.031 |
| Leaf's own large-model call, during the turn | 0.5 | 0.0 | 0.0 | +0.0 | 0.014 | +0.017 |
| Leaf's own large-model call, after the turn | 2 | 0.0 | 0.0 | +0.0 | 0.070 | +0.072 |
| **model turn** asking for looking at a picture | 0.5 | 1.0 | 0.7 | +0.5 | 0.027 | +0.015 |
| reading instructions | 0.5 | 1.1 | 0.0 | +1.1 | 0.000 | +0.000 |
| other shell command | 0 | 0.0 | 2.8 | -2.7 | 0.000 | +0.000 |
| `leaf thread reply` | 0.5 | 1.8 | 0.0 | +2.2 | 0.000 | +0.000 |
| browser scripts it wrote | 0 | 0.0 | 0.0 | -1.7 | 0.000 | +0.000 |
| everything else | | | | +0.5 | | +0.000 |
| **measured, mean** | | **62.8** | **39.5** | **+23.3** | **0.389** | **+0.190** |

`extra.py`'s parts sum to within 5 seconds and a cent of the measured difference in every
session. Its files are in each run's `extra.json`.

## One step that could go

**The agent's own click-through of Leaf's controls on a copy, before it hands over the first
page.** It costs 24 to 35 seconds without strays, about 10 to write and 5 to 8 cents. All
three of Leaf's strays were in it, and so was `results-8`'s 83 seconds. In all eight
sessions it tried controls such as the file tree, line links, reload and the ship choice,
and found no fault in any of them; what failed was the script itself. Those are Leaf's own
widgets. The changes made after it came from looking at pictures, which `leaf page check
--render` also takes. A page with a script of its own is another matter, and no page here
tested that.

What saving it would give is an estimate, not a run: about 1.1 times plain's agent time on
either version.

Not the turn-end check: 4 to 5 cents a turn and no seconds, and it opened questions people
then listed as open, such as whether the server logs the key. It returned nothing after all
eight question turns.

## Decisions kept, and claims of work done

Nothing the person decided was lost in any of the eight Leaf sessions: each closing list has
the two attempts and their condition, the hold, the change of mind on the key with what it
replaced, and the rollout's condition. No reply said something was done that wasn't. Three
things came near:

- In four of eight, **the person's old answer stayed on the page as the chosen one**, "leave
  tenant_id out", with a small note beside it that the key had changed. "The page
  contradicts itself at a glance."
- In Bun 1, plain first, the agent acted on a pressed Hold before the person had typed the
  conditions, so its first reply lacked them. It took them in with the comment.
- In main 1, Leaf first, and Bun 2, plain first, after the decision the header still
  promised Thursday. In the first the agent's reply said so. In the second the old
  recommendation still stood. In main 2, Leaf first, a list still gave Thursday without the
  freeze until the turn-end check mended it, after the last question.

Leaf was preferred in seven of eight, clearly in four; main 1, Leaf first, went slightly to
plain, for its wider code. For the first page alone it was plain in five and a tie in three.

## How it was run, and what differs from `results-8`

- `person.md`, `jobs.json`, `run.py`, `side.py`, `tools.py` and the request have no diff
  from the rig's branch, and the model is the same. The agent program is 2.1.358, where
  `results-8` had 2.1.355.
- Three scripts of the rig changed, none that a session runs. `waits.py` reads a page's
  saved versions from the manifests Leaf now writes. `keep.py` also takes out page keys in
  addresses. `steps.py` is new.
- Each version's payload was built beforehand with that version's own tooling, since the
  rig's list of folders lacks `server`, and matched against its commit.
- The machine has four cores and ran up to four sessions, load 0.9 to 5.3. Bubblewrap was
  installed, and the browsers came from Playwright's container image.
- `waits.py` finds when a decision was right on the page by its words, and misses words held
  in a widget's answer, so for decisions and changes this uses the turn's last saved
  version.

## What to distrust

- Four sessions a version, one request. A single session moves its version's time ratio by
  up to a tenth.
- The agent's test scripts decide much of the time, and vary from 21 to 128 seconds.
- Two sides of one session share a person but not a page, so a ratio to one's own plain side
  carries that page's luck too. The two ways of taking the ratio agree within 0.03.
- The container has browsers, `uv` and Playwright for Node already. Someone without them
  would wait longer, on Bun above all.
- Leaf's payload was already built and its environment warm. A first install isn't in here.
