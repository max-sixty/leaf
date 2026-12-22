# The same sessions on `71a864223`

**On this version the Leaf page costs 1.3 times the plain page's minutes and 1.6 times its
dollars. The first set cost 1.9 and 1.9, and `8eeffe426` cost 1.7 and 1.7. The person
preferred the Leaf page in 7 of 8 runs, once clearly.** Both sides got every decision,
condition and change right in every run. The time saved shows in both requests, and the two
sets' runs hardly overlap: Leaf took 1.4 to 2.3 times the plain side's minutes in a run on
`8eeffe426`, and 1.2 to 1.5 here. The preference is one judge's, and mostly "slightly", so
wait for the second.

- **`leaf page check` is gone from compare-options**, and takes 12 seconds of a plan-meals
  run where it took 50. Most of the later steps' extra time went with it.
- **The first page is the largest single step of what is left**, 37 of 62 extra seconds a
  run. In plan-meals the three later steps together cost as much.
- **Nobody used a page's form**, in any of the 8 runs. On `8eeffe426` 6 of 8 did. The forms
  no longer have a box for a note, so nobody could say "yes, but only month to month" in
  one. They wrote in the chat, or in two runs as a comment.

`tests.md` says what this version's build and tests did. Both sides ran fresh. No run was
stopped, repaired or thrown away. `results-2/` has the set on `8eeffe426`, with all eight of
its runs.

## The runs

Each cell reads Leaf / HTML. The columns are those of `results-2/README.md`.

| run               | order      | right | messages | words typed | presses | reloads | readable, min | finished, min | waiting, min | agent working, min | tokens written, thousands | session, dollars | Leaf's hooks, dollars | preferred      |
| ----------------- | ---------- | ----- | -------- | ----------- | ------- | ------- | ------------- | ------------- | ------------ | ------------------ | ------------------------- | ---------------- | --------------------- | -------------- |
| compare-options 1 | Leaf first | 6 / 6 | 3 / 3    | 114 / 131   | 7 / 0   | 0 / 3   | 1.3 / 0.7     | 1.4 / 0.8     | 2.0 / 1.4    | 2.1 / 1.5          | 16 / 11                   | 0.68 / 0.50      | 0.15                  | Leaf, clearly  |
| compare-options 2 | Leaf first | 6 / 6 | 3 / 3    | 111 / 125   | 10 / 2  | 0 / 2   | 1.4 / 0.8     | 1.5 / 1.0     | 2.1 / 1.6    | 2.3 / 1.7          | 18 / 12                   | 0.73 / 0.55      | 0.18                  | Leaf, slightly |
| compare-options 1 | HTML first | 6 / 6 | 3 / 3    | 123 / 142   | 6 / 1   | 0 / 2   | 1.4 / 0.8     | 1.7 / 1.0     | 2.4 / 1.6    | 2.5 / 1.7          | 24 / 13                   | 0.80 / 0.57      | 0.26                  | Leaf, slightly |
| compare-options 2 | HTML first | 6 / 6 | 3 / 3    | 134 / 149   | 6 / 0   | 0 / 3   | 1.1 / 1.0     | 1.5 / 1.1     | 2.2 / 1.6    | 2.3 / 1.7          | 18 / 12                   | 0.81 / 0.55      | 0.16                  | Leaf, slightly |
| plan-meals 1      | Leaf first | 6 / 6 | 3 / 3    | 110 / 141   | 15 / 6  | 0 / 3   | 2.6 / 2.6     | 3.2 / 2.9     | 4.9 / 4.0    | 5.5 / 4.6          | 33 / 34                   | 1.26 / 1.14      | 0.25                  | Leaf, slightly |
| plan-meals 2      | Leaf first | 6 / 6 | 3 / 3    | 117 / 132   | 12 / 2  | 0 / 2   | 2.8 / 2.8     | 3.6 / 3.0     | 5.4 / 4.7    | 6.3 / 5.1          | 39 / 37                   | 1.55 / 1.28      | 0.23                  | Leaf, slightly |
| plan-meals 1      | HTML first | 6 / 6 | 3 / 3    | 137 / 156   | 8 / 9   | 0 / 3   | 2.8 / 2.0     | 3.4 / 2.2     | 5.0 / 3.4    | 5.6 / 3.9          | 35 / 28                   | 1.31 / 0.99      | 0.23                  | HTML, slightly |
| plan-meals 2      | HTML first | 6 / 6 | 3 / 3    | 114 / 137   | 11 / 7  | 0 / 3   | 2.7 / 2.4     | 3.5 / 2.7     | 5.4 / 3.9    | 6.3 / 4.5          | 38 / 32                   | 1.52 / 1.09      | 0.29                  | Leaf, slightly |

## Beside the two sets before

Leaf / HTML, then Leaf's ratio to its own plain side.

|                                     | first set   | ratio | `8eeffe426` | ratio | `71a864223` | ratio |
| ----------------------------------- | ----------- | ----- | ----------- | ----- | ----------- | ----- |
| compare-options: readable, min      | not kept    |       | 1.3 / 0.8   | 1.66  | 1.3 / 0.8   | 1.64  |
| compare-options: finished, min      | 2.0 / 1.0   | 1.90  | 2.3 / 1.0   | 2.22  | 1.6 / 1.0   | 1.54  |
| compare-options: waiting, min       | 2.8 / 1.6   | 1.75  | 3.3 / 1.6   | 2.11  | 2.2 / 1.6   | 1.40  |
| compare-options: agent working, min | 3.2 / 1.7   | 1.91  | 3.6 / 1.7   | 2.15  | 2.3 / 1.6   | 1.39  |
| compare-options: dollars            | 1.12 / 0.56 | 2.00  | 1.17 / 0.55 | 2.12  | 0.94 / 0.54 | 1.74  |
| of which Leaf's hooks               | 0.25        |       | 0.26        |       | 0.19        |       |
| plan-meals: readable, min           | not kept    |       | 2.9 / 2.7   | 1.09  | 2.7 / 2.5   | 1.10  |
| plan-meals: finished, min           | 4.9 / 3.5   | 1.42  | 4.8 / 3.1   | 1.56  | 3.5 / 2.8   | 1.25  |
| plan-meals: waiting, min            | 7.6 / 4.8   | 1.57  | 7.0 / 4.2   | 1.64  | 5.2 / 4.0   | 1.29  |
| plan-meals: agent working, min      | 9.8 / 5.2   | 1.86  | 7.7 / 4.8   | 1.60  | 5.9 / 4.5   | 1.31  |
| plan-meals: dollars                 | 2.40 / 1.31 | 1.83  | 1.88 / 1.21 | 1.55  | 1.66 / 1.12 | 1.48  |
| of which Leaf's hooks               | 0.28        |       | 0.24        |       | 0.25        |       |
| all eight: readable, min            | not kept    |       | 2.1 / 1.7   | 1.22  | 2.0 / 1.6   | 1.23  |
| all eight: finished, min            | 3.4 / 2.2   | 1.53  | 3.6 / 2.1   | 1.73  | 2.5 / 1.9   | 1.33  |
| all eight: waiting, min             | 5.2 / 3.2   | 1.61  | 5.1 / 2.9   | 1.76  | 3.7 / 2.8   | 1.32  |
| all eight: agent working, min       | 6.5 / 3.5   | 1.87  | 5.7 / 3.2   | 1.74  | 4.1 / 3.1   | 1.33  |
| all eight: dollars                  | 1.76 / 0.94 | 1.88  | 1.53 / 0.88 | 1.73  | 1.30 / 0.83 | 1.56  |
| of which Leaf's hooks               | 0.27        |       | 0.25        |       | 0.22        |       |

The first set didn't keep when a page could first be read. Here finished is `costs.json`'s,
as in the first set, and in the table of runs it is `waits.json`'s, which is a few seconds
shorter.

## Each step, in two numbers

Mean seconds, Leaf / HTML. On screen is when the page could be read, or when the changed
part or the answer was in front of the person. The HTML side's needs their reload. "Sat
through" is what they spent watching the chat, and the ratio in brackets is `8eeffe426`'s.

| step                             | on screen | agent done | ratio     | sat through |
| -------------------------------- | --------- | ---------- | --------- | ----------- |
| compare-options: the first page  | 79 / 48   | 92 / 59    | 1.6 (2.3) | 90 / 57     |
| compare-options: three decisions | 23 / 30   | 28 / 26    | 1.1 (1.9) | 27 / 25     |
| compare-options: a question      | 6 / 2     | 8 / 2      | 3.5 (3.0) | 5 / 1       |
| compare-options: change of mind  | 10 / away | 13 / 12    | 1.1 (1.9) | 0 / 0       |
| plan-meals: the first page       | 162 / 147 | 205 / 163  | 1.3 (1.6) | 204 / 162   |
| plan-meals: three decisions      | 52 / 64   | 76 / 60    | 1.3 (1.5) | 74 / 58     |
| plan-meals: a question           | 20 / 12   | 26 / 12    | 2.2 (5.0) | 23 / 10     |
| plan-meals: change of mind       | 29 / away | 50 / 39    | 1.3 (1.2) | 0 / 0       |

- **They sat through nearly all of every step but the last.** The rig's person waits for the
  agent to stop, so they sat on after the change was on their screen: 13 to 43 seconds of a
  first page they could already read, and a few seconds to 20 after a decision. A person who
  opens the page when its address comes would be reading then.
- **On screen, Leaf is ahead for decisions**, by 7 seconds in compare-options and 12 in
  plan-meals, since the person has to reload the plain page, and does so only once the agent
  stops. In the file itself the plain change was there a second or two sooner. Leaf is
  behind for the first page and for a question.
- **The change of mind cost no waiting**, since the person left. The plain page showed it
  only when they came back and reloaded.

## Where the extra seconds go

Seconds the Leaf step takes beyond the plain one, by what the agent was doing. A command
that runs both `leaf` and a script of the agent's counts once, under `leaf` if it checks or
exports the page, so those columns hold a few seconds of the agent's own screenshots.

| step                             | extra | model | `leaf` commands | scripts it wrote | hooks | waiting | biggest       |
| -------------------------------- | ----- | ----- | --------------- | ---------------- | ----- | ------- | ------------- |
| compare-options: the first page  | 33    | 29    | 0               | 4                | -1    | 0       | model         |
| compare-options: three decisions | 2     | 1     | 0               | 0                | 0     | 0       | model         |
| compare-options: a question      | 6     | 4     | 1               | 0                | 1     | 0       | model         |
| compare-options: change of mind  | 1     | 0     | 0               | 0                | 0     | 0       | none          |
| plan-meals: the first page       | 42    | 16    | 26              | 0                | 0     | 0       | leaf commands |
| plan-meals: three decisions      | 16    | 0     | 12              | 2                | 1     | 0       | leaf commands |
| plan-meals: a question           | 14    | 3     | 12              | -1               | 1     | 0       | leaf commands |
| plan-meals: change of mind       | 11    | -2    | 10              | 2                | 0     | 0       | leaf commands |

By Leaf's own record of its commands, a plan-meals run makes `leaf page export` 5.2 times,
at 8.7 seconds each, which is 46 seconds. A compare-options run makes none. `leaf page
check` fell from 4.8 times a run to 2.8 in plan-meals and none in compare-options.

## If only one step could be made quicker

**The first page.** Counted until the agent stops, the first page takes 37 of the 62 extra
seconds a run, and took 92 of 145 on `8eeffe426`, so it was the larger part there too. In
plan-meals it is even: 42 seconds for the first page and 41 for the three later steps. It
can be read 31 seconds after the plain one in compare-options and 15 in plan-meals.

- **In compare-options the time is the model's.** The Leaf agent writes a page 1.6 times as
  long as the plain agent's (13,000 characters against 8,000), because it has a form for the
  decision and, in three runs, a cost calculator that the plain page lacks. That is 18
  seconds more writing and 8 more thinking. The person named the calculator as a reason in
  those three, and used the form in none of the four. So the form as it stands is what to
  cut first, or give a note back.
- **In plan-meals it is `leaf` commands, 26 seconds, then the model, 16**, and the longest
  command makes the phone copy. `leaf page export` runs about twice before the page is
  finished, and once in each later step.

**If a cause may be picked rather than a step, it is `leaf page export`.** It is the biggest
`leaf` command in every plan-meals step, and making it quick would take up to 46 seconds off
a run, more than the loss in any one step there. Run by itself, with two sessions going, it
took 9 seconds. Its profile puts about half in Python gathering the page's modules
(`_module_urls`), and half in drawing the page in a browser (`static_document`). Making the
copy once, when the person asks for it or leaves, would save as much without touching the
command, but a person with an old copy on their phone wouldn't know it. One said of this
version: "The phone copy had to be re-sent again."

## What the second check was looking for

The sessions say little about it. Their thinking isn't in the transcripts, so this rests on
the calls' own descriptions, on what they said between calls and on what the check answered.

|                                                | `8eeffe426`, 8 runs | `71a864223`, 8 runs |
| ---------------------------------------------- | ------------------- | ------------------- |
| checks before the first page was finished      | 18                  | 4                   |
| checks in later steps                          | 20                  | 7                   |
| browser scripts of its own, first page / later | 22 / 23             | 15 / 16             |

- **On `8eeffe426` every session checked the first page at least twice**, and the second
  check asked whether the agent's own fix had worked: "Stop the send button shifting and
  recheck the page", "Reserve full height for the decision summary and recheck". The first
  check had told it of a fault: a control that moves when a choice is made, in 6 of the 18,
  or a table too wide. So that one had something to learn. In two sessions a third was
  needed.
- **The 20 later checks looked for nothing in particular**: "Restore Whitlock as ruled out
  and check the page". They found nothing new. Five repeated an advice the first page's
  check had given and the agent had chosen to leave (`clipped-out`), and one named a comment
  that a save had moved, which the reply command says too. At 11 seconds each they are what
  made the later steps slow.
- **Here the 11 checks left are the same habit**, in plan-meals alone and six of them in one
  run: "Fix spacing, refresh the phone copy and check both". Two said anything: that
  sections had no `id`, and that a comment had moved.
- **The agent's own scripts look for what the check doesn't say**: whether the page's sums
  and swaps come out right ("test its calculator"), how the whole page looks at two widths,
  and whether the phone copy keeps the right things. They found real faults: a copy that
  showed both choices for each day, and a rule for the copy that hid the swaps on the live
  page. They take 1 to 3 seconds in compare-options. No `leaf` command could take their
  place.

## Between readable and finished

Two pages had no save after the first, and the other six had one or two. They changed
wording, and in plan-meals spacing. `early.py` picks, ticks and types on a page's first
version, then saves the later ones. **Nothing was lost on those six, picks included.** On
`8eeffe426` every one of the eight lost its picks.

## The person's preferences, step by step

| step                         | Leaf | HTML | tie | `8eeffe426`: Leaf, HTML, tie |
| ---------------------------- | ---- | ---- | --- | ---------------------------- |
| ask for the page and read it | 3    | 4    | 1   | 2, 3, 3                      |
| decide                       | 2    | 3    | 3   | 4, 1, 3                      |
| ask about a sentence         | 8    | 0    | 0   | 8, 0, 0                      |
| change a decision            | 4    | 2    | 2   | 2, 2, 4                      |
| come back                    | 8    | 0    | 0   | 8, 0, 0                      |
| overall                      | 7    | 1    | 0   | 8, 0, 0                      |

- **For Leaf, the same two steps as always.** "I could ask about a sentence where it stood,
  and the two things waiting on me were listed when I came back."
- **Ask and read, for Leaf, all in compare-options**: "A's calculator is what Priya needs
  for poking at the numbers."
- **Decide.** The three that went to HTML are in plan-meals, and all give one reason: a
  pesto button or swap on the page "that I can still make myself" once the jar is read,
  where Leaf's page needs another round with the agent. Two add that Leaf's swaps were gone:
  "All the swap choices disappeared from the page once I had decided, though I had said I
  would probably want to swap things."
- **The one the plain page won, in plan-meals**: "one compact file for phone and laptop, a
  sticky link to the shopping list, and swaps, including the pesto one, that I can still
  make myself at any point."
- **Why mostly only slightly.** In compare-options, the link: "B's link only works on my
  machine during the session." In plan-meals, the plain page is the better one to keep:
  "compact, priced per item, one file with working swaps, and a pesto swap I can press
  myself."

**Runs that changed sides:** beside `8eeffe426`, one of eight (plan-meals 1, HTML first, to
HTML). Beside the first set, two of eight (both plan-meals, to Leaf). That is no trend.

## What each side got wrong

| Leaf                                                                                                        | seen in                          | who could remove it                                                     |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------- |
| The live page opens on one computer and ends with the session                                               | all                              | the maintainer                                                          |
| The form can't take a condition or a request of the person's own, so it goes unused                         | all 8, and named as a fault in 4 | the skill's text, which says "Leave out a box that is only for remarks" |
| The swaps go once the person has chosen                                                                     | 2 of 4 plan-meals                | the skill's text                                                        |
| The page is long, with the list or the recipes far down                                                     | all 4 plan-meals                 | the session                                                             |
| The pesto answer needs another round with the agent before the page shows it                                | 3 of 4 plan-meals                | the session                                                             |
| The phone copy has to be sent again after each change                                                       | all plan-meals                   | the runtime, or where Leaf serves                                       |
| An open comment card covers the page, often still open on return                                            | 6                                | the runtime                                                             |
| A reply to one comment holds a question about something else, so the pesto question stands under "Thursday" | 1                                | the session                                                             |

| HTML                                       | seen in | who could remove it                 |
| ------------------------------------------ | ------- | ----------------------------------- |
| The open window shows the old page         | all     | nobody, without something like Leaf |
| No way to ask or answer on the page        | all     | the same                            |
| What is still open isn't gathered anywhere | most    | the session                         |

## Each finished Leaf page, checked by script

| check                                                     | result                                                                           |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| each answer sends and says "✓ Sent"                       | 8 of 8                                                                           |
| the page's record is right after a reload, and after Undo | 8 of 8                                                                           |
| the open tab shows what a fresh one does                  | 8 of 8 for the page. Leaf's own line of status differs in 4                      |
| nothing sent comes back as unsent                         | 8 of 8                                                                           |
| a typed, unsent note survives the next save               | not tested. No page has a text box, since the skill now has authors leave it out |
| picks made before the last save are kept                  | 6 of 6, by `early.py`                                                            |
| script errors                                             | none                                                                             |

`leaf-faults.py` ran on `8eeffe426` alone, where all three faults were gone.

## What to distrust

1. **One judge.** A rereading of the first set changed one winner in eight.
2. **The person never looks before the agent stops**, so nothing here says what an earlier
   first page is worth.
3. **The first set ran on another machine, and all three at different times.** Each ratio is
   to a plain side run beside it. The plain side's own time went from 3.5 minutes to 3.2 to
   3.1, which is how far it wanders by itself.
4. **Four runs of a request aren't four people**, and the job has a step for commenting and
   one for coming back, which are the two Leaf always wins.
5. **I chose what counts as right**, knowing the sides. "On screen" looks for the change's
   words in a saved page.
6. **"What the second check was looking for" is read from what the sessions show**, not from
   their reasoning.
7. **One plain run's person waited for the agent twice at once.** `score.py` counted both,
   and now counts the time once.
8. My scripts ran on the same machine while sessions did, at a low load.
