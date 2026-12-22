# The same sessions on today's Leaf, `02c4040b26`

**On average today's Leaf costs more dollars than page first in all three requests: 2.56, 1.76
and 1.52 times plain HTML, against 1.94, 1.50 and 1.24.** It is two runs a request against four,
and single runs of the two overlap in every request. On time they can't be ranked. The person
preferred today's Leaf in 6 of 6, clearly in 3. Page first was preferred in 12 of 12, clearly in 5. Both sides got every decision, condition, change and answer right.

"Page first" is `d54e4ce1f`, four runs a request: `results-4/` for compare-options and
plan-meals, and `results-5/` on `claude/leaf-real-job-eval-mzpwla` for patch-review. Every
figure in this table is a ratio to that set's own plain side.

| request         | version    | runs | agent time | person waiting | dollars | readable page | first turn finished |
| --------------- | ---------- | ---- | ---------- | -------------- | ------- | ------------- | ------------------- |
| compare-options | today      | 2    | 2.27       | 2.06           | 2.56    | 1.35          | 2.04                |
| compare-options | page first | 4    | 1.50       | 1.38           | 1.94    | 1.48          | 1.36                |
| plan-meals      | today      | 2    | 1.18       | 1.19           | 1.76    | 1.49          | 1.05                |
| plan-meals      | page first | 4    | 1.29       | 1.27           | 1.50    | 1.24          | 1.21                |
| patch-review    | today      | 2    | 1.17       | 1.14           | 1.52    | 1.27          | 1.11                |
| patch-review    | page first | 4    | 1.07       | 0.96           | 1.24    | 0.95          | 0.94                |

**Two stray delays move the first two requests' times, one on each side.** Taking both out by hand
gives this, for today's Leaf only. Page first's runs weren't searched for such delays, so
compare these with care.

| request         | agent time | person waiting | first turn finished | what was taken out                                                                                                     |
| --------------- | ---------- | -------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| compare-options | 1.90       | 1.66           | 1.49                | 83 seconds of a Leaf agent's test script waiting for a download of Playwright, which never finished                    |
| plan-meals      | 1.41       | 1.48           | 1.41                | 126 seconds of a plain agent chasing ticks that a browser sometimes lost on reload. Its dollars are still in the table |

## Each Leaf session

A run's name is its request and which side the person did first. Minutes are from the request.

| run                         | decisions sent by                            | question             | change               | page readable | person had the address |
| --------------------------- | -------------------------------------------- | -------------------- | -------------------- | ------------- | ---------------------- |
| compare-options, Leaf first | comment on the page as a whole. No form      | comment, on the page | comment, on the page | 1.3           | 3.4                    |
| compare-options, HTML first | comment on the page as a whole. No form      | comment, on the page | comment, on the page | 1.2           | 1.7                    |
| plan-meals, Leaf first      | reply to the agent's question about Thursday | comment, on the page | comment, on the page | 3.0           | 3.9                    |
| plan-meals, HTML first      | comment on the dinners form                  | comment, on the page | comment, on the page | 4.3           | 4.7                    |
| patch-review, Leaf first    | comment on the ship question                 | comment, on the page | reply on the page    | 5.2           | 5.3                    |
| patch-review, HTML first    | comment on the ship question                 | comment, on the page | reply on the page    | 3.3           | 3.4                    |

- **Nobody used a widget to decide, and nobody used the chat.** Four of the six pages had a
  form or a question for the decision. None of the four had a box for a note, and none
  offered what the person wanted: "The fixed options didn't fit my decision either, so I had
  to write it out." Page first's forms with a box were used in all 8 dinners and patches.
- The only widget anyone pressed was an answer to a question the agent asked in a thread, in
  two runs.
- **Everything went on the page, the change of mind too.** On page first the change went by
  chat in 8 of 12.
- **The address came only in the closing message of the first turn, in all six.** The pages were
  ready 0.1 to 2.1 minutes before that.

| run                         | the page was rebuilt around the first answer, with it open in front of them                                                                     | everything unsettled could still be changed                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| compare-options, Leaf first | yes, after 30 seconds: new title and most headings. The number boxes stayed                                                                     | yes: hours, share and budget, and the fallback, which it asked in a thread |
| compare-options, HTML first | yes, after 25 seconds: "Why not the other three" and the $312 split went. "B cut them silently"                                                 | yes: hours and limit. The fallback is words only                           |
| plan-meals, Leaf first      | in part, after 63 seconds: Thursday and Friday became fixed, and Monday's swap became another dish. The form stayed                             | yes: Monday to Wednesday's swaps, and a two-way question for the pesto     |
| plan-meals, HTML first      | yes, after 55 seconds: the whole form went. "The swap options for every night disappeared once I had decided, so later swaps mean asking again" | **no: Monday to Wednesday's swaps went.** The pesto had a two-way question |
| patch-review, Leaf first    | yes, after 63 seconds: the ship question went, the notes were rewritten, and the patch itself was changed to two attempts                       | yes: a two-way question for the freeze. Rina's test is words to comment on |
| patch-review, HTML first    | yes, after 38 seconds: the ship question and the risks went, for the decision and the edits still to make                                       | yes: the same                                                              |

So one of two dinners lost its swaps, against two of four on page first. In compare-options what
Loomvoice replies has nothing to press on either page.

## What people preferred, and why

Each cell reads today's Leaf, plain HTML, tie. Page first is the four runs of each request.

| step                         | compare-options | page first | plan-meals | page first | patch-review | page first |
| ---------------------------- | --------------- | ---------- | ---------- | ---------- | ------------ | ---------- |
| ask for the page and read it | 0, 1, 1         | 1, 2, 1    | 0, 1, 1    | 2, 0, 2    | 0, 1, 1      | 1, 2, 1    |
| decide                       | 1, 1, 0         | 3, 0, 1    | 1, 0, 1    | 3, 0, 1    | 2, 0, 0      | 4, 0, 0    |
| ask about a sentence         | 2, 0, 0         | 4, 0, 0    | 2, 0, 0    | 4, 0, 0    | 2, 0, 0      | 4, 0, 0    |
| change a decision            | 0, 1, 1         | 2, 1, 1    | 1, 0, 1    | 0, 0, 4    | 0, 0, 2      | 1, 0, 3    |
| come back                    | 2, 0, 0         | 4, 0, 0    | 2, 0, 0    | 4, 0, 0    | 2, 0, 0      | 2, 1, 1    |
| overall                      | 2, 0, 0         | 4, 0, 0    | 2, 0, 0    | 4, 0, 0    | 2, 0, 0      | 4, 0, 0    |
| of which clearly             | 0               | 0          | 1          | 3          | 2            | 2          |

- **For Leaf, always the same two steps**: asking about a sentence where it stands, and coming
  back to a page that is current and counts what waits on them.
- **Clearly, in both patch-reviews**: "With A I could decide, ask and change my mind on the page,
  right where I was reading, and it answered there. It also revised the code and both docs to
  match, and marked what had changed." Of the plain page: "everything that needed the agent
  went through chat, followed by a reload."
- **Clearly, in one dinner**: "I could point at a dinner or a sentence, say what I wanted, and
  see the answer and the updated page in the same place."
- **Only slightly, in the other three**: a plain file can be sent, or opened on a phone, and
  Leaf's page can't. "A's single file suits phone plus laptop better, keeps its swap buttons,
  and lets me switch the pesto on myself."
- **No one preferred Leaf for the first page.** Three tied and three chose the plain one: a "sharper"
  recommendation, one file with swaps on the phone too, and code that wraps less.
- **Against Leaf, on what it covers and drops**: the open thread hid the changed part of the page
  in four of six, and two people named content that went when they decided.

## The runs

Each cell reads Leaf / HTML. The columns are those of `results-4/README.md`,
except that the dollars here include the hooks'. "Finished" is `waits.json`'s in this table and `costs.json`'s, a few seconds longer, in the
means and ratios, as in the other sets.

| run             | order      | right | messages | words typed | presses | reloads | readable, min | finished, min | waiting, min | agent working, min | tokens written, thousands | dollars, hooks included | Leaf's hooks, dollars | preferred      |
| --------------- | ---------- | ----- | -------- | ----------- | ------- | ------- | ------------- | ------------- | ------------ | ------------------ | ------------------------- | ----------------------- | --------------------- | -------------- |
| compare-options | Leaf first | 6 / 6 | 4 / 3    | 107 / 125   | 14 / 0  | 0 / 2   | 1.3 / 0.9     | 3.4 / 1.3     | 4.6 / 1.8    | 5.3 / 1.9          | 20 / 15                   | 1.76 / 0.59             | 0.30                  | Leaf, slightly |
| compare-options | HTML first | 6 / 6 | 3 / 3    | 124 / 146   | 9 / 1   | 0 / 2   | 1.2 / 0.9     | 1.7 / 1.1     | 2.6 / 1.7    | 3.1 / 1.8          | 16 / 13                   | 1.23 / 0.58             | 0.19                  | Leaf, slightly |
| plan-meals      | Leaf first | 6 / 6 | 3 / 3    | 111 / 133   | 11 / 1  | 0 / 3   | 3.0 / 2.2     | 3.9 / 2.6     | 6.1 / 3.7    | 7.0 / 4.2          | 39 / 31                   | 2.41 / 1.06             | 0.32                  | Leaf, clearly  |
| plan-meals      | HTML first | 6 / 6 | 4 / 3    | 115 / 148   | 22 / 7  | 0 / 2   | 4.3 / 2.7     | 4.7 / 5.5     | 6.8 / 7.1    | 7.7 / 8.3          | 39 / 47                   | 2.46 / 1.71             | 0.36                  | Leaf, slightly |
| patch-review    | Leaf first | 6 / 6 | 3 / 3    | 166 / 197   | 11 / 1  | 1 / 2   | 5.2 / 3.3     | 5.3 / 3.8     | 7.2 / 4.9    | 7.8 / 5.3          | 36 / 40                   | 2.78 / 1.64             | 0.34                  | Leaf, clearly  |
| patch-review    | HTML first | 6 / 6 | 3 / 3    | 161 / 210   | 11 / 4  | 1 / 2   | 3.3 / 3.4     | 3.4 / 4.0     | 4.4 / 5.3    | 4.7 / 5.4          | 27 / 41                   | 2.27 / 1.68             | 0.43                  | Leaf, clearly  |

| mean                                | today       | ratio | page first  | ratio |
| ----------------------------------- | ----------- | ----- | ----------- | ----- |
| compare-options: readable, min      | 1.3 / 0.9   | 1.35  | 1.3 / 0.9   | 1.48  |
| compare-options: finished, min      | 2.6 / 1.3   | 2.04  | 1.5 / 1.1   | 1.36  |
| compare-options: waiting, min       | 3.6 / 1.8   | 2.06  | 2.2 / 1.6   | 1.38  |
| compare-options: agent working, min | 4.2 / 1.9   | 2.27  | 2.6 / 1.7   | 1.50  |
| compare-options: dollars            | 1.50 / 0.58 | 2.56  | 1.07 / 0.56 | 1.94  |
| of which Leaf's hooks               | 0.24        |       | 0.20        |       |
| plan-meals: readable, min           | 3.7 / 2.5   | 1.49  | 3.0 / 2.4   | 1.24  |
| plan-meals: finished, min           | 4.3 / 4.1   | 1.05  | 3.5 / 2.9   | 1.21  |
| plan-meals: waiting, min            | 6.5 / 5.4   | 1.19  | 5.6 / 4.4   | 1.27  |
| plan-meals: agent working, min      | 7.4 / 6.3   | 1.18  | 6.4 / 4.9   | 1.29  |
| plan-meals: dollars                 | 2.44 / 1.39 | 1.76  | 1.80 / 1.20 | 1.50  |
| of which Leaf's hooks               | 0.34        |       | 0.24        |       |
| patch-review: readable, min         | 4.3 / 3.4   | 1.27  | 3.0 / 3.2   | 0.95  |
| patch-review: finished, min         | 4.6 / 4.1   | 1.11  | 3.8 / 4.1   | 0.94  |
| patch-review: waiting, min          | 5.8 / 5.1   | 1.14  | 5.0 / 5.2   | 0.96  |
| patch-review: agent working, min    | 6.3 / 5.4   | 1.17  | 5.9 / 5.5   | 1.07  |
| patch-review: dollars               | 2.52 / 1.66 | 1.52  | 2.06 / 1.66 | 1.24  |
| of which Leaf's hooks               | 0.39        |       | 0.35        |       |

The Leaf side itself cost about $0.42, $0.63 and $0.47 more a session than on page first, while
the plain side cost $0.02, $0.19 and nothing more.

## Each step

Mean seconds, Leaf / HTML, measured as in `results-4/README.md`. The ratio in brackets is page
first's.

| step                             | on screen | agent done | ratio     | sat through |
| -------------------------------- | --------- | ---------- | --------- | ----------- |
| compare-options: the first page  | 76 / 56   | 152 / 71   | 2.1 (1.4) | 150 / 70    |
| compare-options: three decisions | 27 / 30   | 50 / 26    | 1.9 (1.3) | 46 / 24     |
| compare-options: a question      | 5 / 2     | 11 / 2     | 4.4 (2.8) | 10 / 1      |
| compare-options: change of mind  | 10 / away | 18 / 12    | 1.5 (1.8) | 0 / 0       |
| plan-meals: the first page       | 219 / 147 | 257 / 245  | 1.1 (1.2) | 255 / 243   |
| plan-meals: three decisions      | 59 / 71   | 94 / 67    | 1.4 (1.3) | 91 / 65     |
| plan-meals: a question           | 20 / 7    | 29 / 7     | 4.4 (1.7) | 28 / 5      |
| plan-meals: change of mind       | 27 / away | 58 / 59    | 1.0 (1.5) | 0 / 0       |
| patch-review: the first page     | 255 / 201 | 261 / 235  | 1.1 (0.9) | 260 / 234   |
| patch-review: three decisions    | 50 / 65   | 77 / 59    | 1.3 (1.1) | 73 / 58     |
| patch-review: a question         | 5 / 6     | 8 / 6      | 1.3 (0.9) | 6 / 4       |
| patch-review: change of mind     | 14 / away | 28 / 20    | 1.4 (1.9) | 0 / 0       |

In compare-options, Leaf first, the change was sent while the agent finished an earlier turn, and the
method counts to that turn's end, 2 seconds. The change itself was done after 32, which makes
that row 33 / 12. The dinners' change on the plain side includes the edit the person had just
agreed to.

Seconds the Leaf step takes beyond the plain one, by what the agent was doing.

| step                             | extra | model | `leaf` commands | scripts it wrote | hooks | other |
| -------------------------------- | ----- | ----- | --------------- | ---------------- | ----- | ----- |
| compare-options: the first page  | 80    | 10    | 59              | 5                | 1     | 5     |
| compare-options: three decisions | 24    | 9     | 14              | 0                | 0     | 0     |
| compare-options: a question      | 8     | 7     | 1               | 0                | 1     | 1     |
| compare-options: change of mind  | 6     | -3    | 9               | -1               | 0     | 0     |
| plan-meals: the first page       | 12    | 4     | 59              | -19              | 0     | -33   |
| plan-meals: three decisions      | 27    | 4     | 24              | -2               | 1     | 1     |
| plan-meals: a question           | 22    | 13    | 9               | 0                | 0     | 0     |
| plan-meals: change of mind       | -1    | -12   | 20              | -1               | 0     | -8    |
| patch-review: the first page     | 26    | -67   | 90              | -3               | 0     | 5     |
| patch-review: three decisions    | 17    | 6     | 10              | 4                | 1     | -3    |
| patch-review: a question         | 2     | 1     | 1               | 0                | 0     | 0     |
| patch-review: change of mind     | 8     | 1     | 9               | 0                | 0     | -2    |

A command that runs both `leaf` and a script of the agent's counts under `leaf`, so the
first pages' `leaf` seconds hold the agent's own browser tests, and all of the download
that stalled.

## Where the extra goes

The Leaf session beyond its plain one, means of two sessions a side in each column.

|                                                               | compare-options  | plan-meals      | patch-review    |
| ------------------------------------------------------------- | ---------------- | --------------- | --------------- |
| sessions, Leaf and plain                                      | 2 and 2          | 2 and 2         | 2 and 2         |
| (a) reading Leaf's instructions, and carrying them afterwards | 11 s, $0.53      | 8 s, $0.58      | 8 s, $0.68      |
| (b) thinking, and writing the page or writing it again        | 4 s, -$0.02      | 0 s, -$0.03     | -74 s, -$0.37   |
| (c) checks, serving and copies                                | 68 s, $0.02      | 5 s, -$0.01     | 93 s, $0.12     |
| (d) the turns after each comment, pick or message             | 55 s, $0.13      | 49 s, $0.17     | 23 s, $0.05     |
| (e) Leaf's hooks                                              | 3 s, $0.24       | 2 s, $0.34      | 2 s, $0.39      |
| **they add up to**                                            | **141 s, $0.91** | **63 s, $1.05** | **52 s, $0.87** |
| **measured extra**                                            | **141 s, $0.91** | **66 s, $1.05** | **54 s, $0.87** |

- **Instructions and hooks are 85% to 123% of the extra dollars**, and the extra seconds
  are in the later turns and, outside plan-meals, the checks. A Leaf session reads 33,000 to
  54,000 tokens of instructions and pays to carry them on every later call.
- **Leaf's first page isn't dearer to write**, and in patch-review it is much cheaper,
  probably because the diff and the file tree are Leaf's.
- Of (c) in compare-options, 42 of the 68 seconds are the stalled download. In
  plan-meals the plain agent's chase after lost ticks, mostly its own browser tests, hides
  about 63 seconds of (b) and (c).

`extra.py` counts it, and its header has the rules. Where a turn does two things:

- **Dollars** split by token. The instructions' tokens are (a) on every call that carries them,
  in later turns too, at that call's own price. The rest of the call goes to one name.
- A model step that writes 500 tokens or more, thinking included, is (b), whatever it goes on
  to run. A shorter one goes by its first command.
- A command goes whole to the slowest thing in it, as in `waits.py`, so one that checks the page
  and reads a guide is (c).
- After the first turn ends, all but (a) and (e) is (d), its checks and copies included.
- The tokens a result adds are how much the context grew, shared among what came between two
  calls by its characters. A delivery's `handling` counts as instructions.

The same names count on the plain side, so its own browser tests come off (c), those it ran from a
script file included. `waits.py` puts the latter under "other", which is most of the -33 in the
dinners' first page above. It is left as it was, so that the step tables match the older sets'.

## How this set matches the others

- `person.md`, `side.py` and `tools.py` are byte for byte those of both branches, by checksum.
  `jobs.json` and `run.py` are byte for byte `results-5`'s, which adds the patch-review job and
  reads its request from `evals/patch-review/request.md`. The two older jobs in it are the same. The first message of each request matches the earlier sets' in its words.
- The person and both agents ran on one model, the rig's own setting, in every record.
- **`main` lacked nothing the rig needs.** Of the scripts that measure, `score.py` is
  `results-5`'s, and `waits.py` counts as `results-4`'s does, with patch-review's patterns added.
  `saved.py` is new and keeps the plain side's versions. `tables.py` is new and, run on
  `results-4`, gives the figures printed there. `extra.py` is new.
- The build under test holds `02c4040b26`'s `skills/` and `packages/` unchanged, by `diff`.
- The plain side ran fresh each time. Four runs started together, and each patch-review started
  as one of them ended, so never more than four ran at once.
- No session was stopped, repaired or thrown away.

## What to distrust

1. **Two runs of a request, against four.** One run moves every mean by half. Single runs' agent
   time spans 0.87 to 2.79 times plain, and page first's 0.70 to 1.82. Dollars span
   1.35 to 2.98 times, and page first's 0.89 to 2.36. Only the dinners' own Leaf dollars don't
   overlap: $2.41 and $2.46, against $1.51 to $2.04.
2. **The sets ran on different days**, and perhaps on another version of Claude Code. This was
   2.1.355, and the older sets don't name theirs. This one tells an agent whose command was slow to make
   its commands quicker, on both sides. The ratios take out only what hits both sides alike.
3. **The two delays I took out are my choice**, found by reading the long steps of these runs.
4. **No widget was used for a decision, but the requests' decisions are made not to fit.** Six
   sessions say that a form without a note goes unused, not how often one would do.
5. **(a) is an estimate** of tokens from characters, and without the instructions the agent would
   also have worked differently. It is what they cost, not what cutting them would save.
6. **One judge**, one model, who waits for the agent to stop before looking.
7. The agents' test browsers shared a machine, as in the other sets.
8. `holds.py` was tried on the two dinners and gave nothing: it timed out on one page, and
   found no form to try on the other. So whether these forms send, reload and undo is not known.
