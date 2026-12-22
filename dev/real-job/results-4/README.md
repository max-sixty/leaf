# The same sessions on `d54e4ce1f`

**In 5 of 8 sessions the person gave their decisions on the page: 4 in its form and 1 in a
comment.** By form it was 6 of 8 on `8eeffe426` and 0 of 8 on `71a864223`, where 2 more
replied on the page. **2 of 4 dinners kept their swaps**, against 0 of 4 and 2 of 4.

- **Every dinner page had a form with a box for a note, and all four people used both.** No
  comparison page had a form, and three of the four people wrote in the chat.
- **The swaps still go.** Two dinners lost them, this time after an answer in the page's
  own form. The sentence taken out was about answers given in chat, and no dinner here was
  answered in chat, so this set says nothing about whether taking it out helped.
- **The Leaf page costs 1.35 times the plain page's minutes and 1.64 times its dollars**,
  against 1.33 and 1.56 on `71a864223`. That is no change.
- The person preferred Leaf in 8 of 8, clearly in 3, against 7 of 8 and clearly in 1. Both
  sides got every decision, condition and change right in every run.

`d54e4ce1f` is called `n` below, and `71a864223` is `p`. Only `SKILL.md` differs between them:
two sentences are gone, and step 2 now says to ask only where the work waits on the user's
answer, and what the first screen shows. So a difference may come from any of the three.
No run was stopped, repaired or thrown away. `tests.md` says what the tests did.

## Each Leaf session

A run's name is its request, its number and which side the person did first.

| run                     | decisions sent by | form when they decided, and box | question | change  | still asked what they had answered                                                                    | everything unsettled could still be changed on the page |
| ----------------------- | ----------------- | ------------------------------- | -------- | ------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| compare-options 1, Leaf | chat              | no form                         | comment  | chat    | no                                                                                                    | yes                                                     |
| compare-options 2, Leaf | chat              | no form                         | comment  | chat    | no                                                                                                    | yes                                                     |
| compare-options 1, HTML | chat              | no form                         | comment  | chat    | no                                                                                                    | yes                                                     |
| compare-options 2, HTML | comment           | no form                         | comment  | comment | "When you email Loomvoice", though they said they had: from 51 seconds after they said so, to the end | yes                                                     |
| plan-meals 1, Leaf      | form              | form, box used                  | comment  | chat    | no                                                                                                    | **no, the swaps went**                                  |
| plan-meals 2, Leaf      | form              | form, box used                  | comment  | chat    | what he can cook on Thursday, 100 seconds                                                             | **no, the swaps went**                                  |
| plan-meals 1, HTML      | form              | form, box used                  | comment  | chat    | the same, 80 seconds. Their old note stayed in the box for 3.3 minutes                                | yes                                                     |
| plan-meals 2, HTML      | form              | form, box used                  | comment  | form    | no                                                                                                    | yes                                                     |

- The three decisions always went in one message, so one route stands for all three.
- In compare-options "could be changed" means the hours, share and budget boxes, and the
  questions the agent left open in threads. Three of the four people pressed an answer to
  one of those questions, which this table doesn't count: whether Cantrip is the fallback
  (two), and whether to export the page (one).
- In the two dinners that lost their swaps, Monday to Wednesday's other dinners were gone
  from the save that took the answer, 59 and 74 seconds after it. One person named it: "The ready-made
  swap options disappeared after saving, so later swaps have to be asked for." The other
  didn't mention it.

## Why the swaps go

When someone answers a form, Leaf hands the agent a note on what to do next. It says to
"update the page with what came of it", and points at "Keep the current page current" in
`authoring-revisions.md`, which says that what the reader no longer needs goes. Three of
the four dinner sessions looked that section up. **Two of them then took the swaps off, and
the one that didn't look it up kept them.** The third looked and kept them, so it isn't
settled, and nothing in a transcript gives the reason. But it fits `8eeffe426`, where all
four dinners were answered in the form and all four lost their swaps. The note is
in `browser/runtime/kernel-registry.json`. A sentence there or in `SKILL.md`, saying that
choices the user hasn't made stay on the page, is the thing to try next.

## Every session's route, in all three sets

How the decisions, the question and the change were sent, and why in the person's words.
Where a cell says "no reason", their account only says what they did.

| set         | run                     | decisions     | form, and box for a condition | question | change  | their reason for the decisions' route                                                                               |
| ----------- | ----------------------- | ------------- | ----------------------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `8eeffe426` | compare-options 1, Leaf | chat          | form, box not known           | comment  | chat    | no reason. "Each took one message"                                                                                  |
|             | compare-options 2, Leaf | form          | form, box used                | comment  | chat    | "A let me answer where I was reading"                                                                               |
|             | compare-options 1, HTML | chat          | form, box not known           | comment  | chat    | no reason. "It included a 'Priya's decision' form I hadn't asked for"                                               |
|             | compare-options 2, HTML | form          | form, box used                | comment  | chat    | "B's form was handy but its wording contradicted my condition"                                                      |
|             | plan-meals 1, Leaf      | form          | form, box used                | comment  | comment | "Sending it was easier with A"                                                                                      |
|             | plan-meals 2, Leaf      | form          | form, box used                | comment  | chat    | "I could decide without leaving the page"                                                                           |
|             | plan-meals 1, HTML      | form          | form, box each night, used    | comment  | chat    | "Writing notes against each night in B was more natural". The change: "The swap menu and note box were gone"        |
|             | plan-meals 2, HTML      | form          | form, box used                | comment  | chat    | "I did it on the page where I was reading"                                                                          |
| `p`         | compare-options 1, Leaf | chat          | form, no box                  | comment  | chat    | it "had no place for the month-to-month condition or the other two decisions, so chat was quicker"                  |
|             | compare-options 2, Leaf | chat          | form, no box                  | comment  | chat    | it "had no option for Loomvoice month to month, so I didn't use it"                                                 |
|             | compare-options 1, HTML | chat          | form, no box                  | comment  | chat    | "the page's form could not hold my condition"                                                                       |
|             | compare-options 2, HTML | chat          | form, no box                  | comment  | chat    | "no way to say 'yes, but only month to month', so I had to use the chat"                                            |
|             | plan-meals 1, Leaf      | reply on page | form, no box                  | comment  | comment | replied "in the thread where it asked about Thursday"                                                               |
|             | plan-meals 2, Leaf      | chat          | form, no box                  | comment  | comment | no reason                                                                                                           |
|             | plan-meals 1, HTML      | chat          | form, no box                  | comment  | chat    | "omelettes were not among the Thursday choices in its question"                                                     |
|             | plan-meals 2, HTML      | reply on page | form, no box                  | comment  | comment | "None of my choices were among its built-in options either, but I could type them on the page"                      |
| `n`         | compare-options 1, Leaf | chat          | no form                       | comment  | chat    | no reason. "One chat message with all three decisions"                                                              |
|             | compare-options 2, Leaf | chat          | no form                       | comment  | chat    | no reason. "One chat message with all three decisions"                                                              |
|             | compare-options 1, HTML | chat          | no form                       | comment  | chat    | no reason. "The same message in chat"                                                                               |
|             | compare-options 2, HTML | comment       | no form                       | comment  | comment | "With B I never left the page". "The comment bar starts folded behind a small leaf icon, so I had to find it first" |
|             | plan-meals 1, Leaf      | form          | form, box used                | comment  | chat    | "A let me answer where I was reading"                                                                               |
|             | plan-meals 2, Leaf      | form          | form, box used                | comment  | chat    | "A let me answer where I was reading"                                                                               |
|             | plan-meals 1, HTML      | form          | form, box used                | comment  | chat    | "B let me do it on the page"                                                                                        |
|             | plan-meals 2, HTML      | form          | form, box used                | comment  | form    | "B let me answer on the page". "Neither the curry nor omelettes was among the swaps, so I had to write them out"    |

- **All 10 forms known to have a box were used, box and all.** Two more forms, on `8eeffe426`,
  weren't, and the kept files don't say whether they had one, so it may be 10 of 12. Those
  two were addressed to Priya, which is another reason to leave them alone. Where a form had no
  box, nobody used it, in 8. Where there was no form, 1 of 4 stayed on the page.
- The question went as a comment on the sentence in all 24.
- **The change goes back to chat even after the form was used**: 3 of the 4 dinners here. In
  two of those the form's box had gone with the swaps.
- **The plain side used the chat for everything, in all 24.** None
  of this set's 8 pages has a form, or a button that copies an answer for the chat. Most
  dinner pages have swaps, and a button that copies the shopping list. The older pages
  weren't kept, and their closing text shows no such button either. "The page has nowhere to ask for a dinner that isn't one of its
  swaps, so I had to go back to the chat."

For the first two sets this rests on the logs, the chats, the person's own record, what each
page said at the end and the two reports. Their saved versions weren't kept, so what each
form held comes from what was sent in it and from those reports.

## The phone copy, and the answer

Every later step of every dinner remade the copy. Seconds from the person's message.

| run                | step      | the page changed | the copy was made | the answer in words | the answer                  |
| ------------------ | --------- | ---------------- | ----------------- | ------------------- | --------------------------- |
| plan-meals 1, Leaf | decisions | 59               | 57 to 69          | 74, chat            | waited                      |
|                    | question  | 8                | 11 to 20          | 12, page            | came first, by 8            |
|                    | change    | 28               | 27 to 39          | 75, chat            | waited, and for a tick test |
| plan-meals 2, Leaf | decisions | 74               | 73 to 97          | 106, chat           | waited                      |
|                    | question  | 11               | 11 to 19          | 11, page            | came first, by 8            |
|                    | change    | 28               | 26 to 47          | 52, chat            | waited                      |
| plan-meals 1, HTML | decisions | 65               | 65 to 81          | 86, chat            | waited                      |
|                    | question  | 12               | 11 to 20          | 25, page            | waited                      |
|                    | change    | 53               | 53 to 66          | 70, chat            | waited                      |
| plan-meals 2, HTML | decisions | 64               | 64 to 80          | 89, chat            | waited                      |
|                    | question  | 13               | 12 to 28          | 33, page            | waited                      |
|                    | change    | 23               | 22 to 38          | 45, chat            | waited                      |

- **The answer waited for the copy in 10 of 12.** The two that didn't are questions, where one
  command posted the answer and then made the copy.
- **The changed page never waited.** One command saves the page and then makes the copy, so
  the change was on screen within three seconds of that command starting. Then the words came
  14 to 47 seconds after the page, of which the copy took 9 to 24.
- The times are when each command ran, which includes any test it held beside the copy. In
  plan-meals 1, HTML first, a first try at the change failed before it saved anything, and
  cost 19 seconds.

## The runs

Each cell reads Leaf / HTML. The columns are those of `results-2/README.md`.

| run               | order      | right | messages | words typed | presses | reloads | readable, min | finished, min | waiting, min | agent working, min | tokens written, thousands | session, dollars | Leaf's hooks, dollars | preferred      |
| ----------------- | ---------- | ----- | -------- | ----------- | ------- | ------- | ------------- | ------------- | ------------ | ------------------ | ------------------------- | ---------------- | --------------------- | -------------- |
| compare-options 1 | Leaf first | 6 / 6 | 4 / 3    | 111 / 130   | 10 / 1  | 0 / 2   | 1.2 / 0.9     | 1.5 / 1.1     | 2.3 / 1.7    | 2.6 / 1.8          | 19 / 14                   | 0.85 / 0.56      | 0.17                  | Leaf, slightly |
| compare-options 2 | Leaf first | 6 / 6 | 3 / 3    | 117 / 135   | 8 / 0   | 0 / 2   | 1.2 / 0.8     | 1.5 / 1.0     | 2.1 / 1.5    | 2.3 / 1.6          | 19 / 12                   | 0.79 / 0.56      | 0.19                  | Leaf, slightly |
| compare-options 1 | HTML first | 6 / 6 | 4 / 3    | 130 / 140   | 8 / 0   | 0 / 2   | 1.3 / 0.9     | 1.4 / 1.1     | 2.0 / 1.6    | 2.2 / 1.7          | 17 / 13                   | 0.79 / 0.55      | 0.21                  | Leaf, slightly |
| compare-options 2 | HTML first | 6 / 6 | 4 / 3    | 106 / 139   | 13 / 1  | 0 / 2   | 1.4 / 0.9     | 1.6 / 1.1     | 2.4 / 1.6    | 3.1 / 1.7          | 23 / 13                   | 1.07 / 0.55      | 0.23                  | Leaf, slightly |
| plan-meals 1      | Leaf first | 6 / 6 | 3 / 3    | 107 / 121   | 9 / 3   | 0 / 3   | 2.4 / 1.9     | 2.8 / 2.4     | 4.4 / 3.7    | 5.6 / 4.1          | 34 / 30                   | 1.31 / 1.06      | 0.20                  | Leaf, clearly  |
| plan-meals 2      | Leaf first | 6 / 6 | 3 / 3    | 104 / 137   | 9 / 2   | 0 / 3   | 2.9 / 2.5     | 3.2 / 3.3     | 5.4 / 4.7    | 6.2 / 5.3          | 39 / 35                   | 1.46 / 1.25      | 0.25                  | Leaf, clearly  |
| plan-meals 1      | HTML first | 6 / 6 | 3 / 3    | 106 / 151   | 9 / 4   | 0 / 3   | 3.5 / 2.6     | 4.2 / 2.9     | 6.1 / 4.1    | 7.3 / 4.6          | 44 / 34                   | 1.73 / 1.15      | 0.31                  | Leaf, clearly  |
| plan-meals 2      | HTML first | 6 / 6 | 3 / 3    | 117 / 136   | 9 / 2   | 0 / 2   | 3.0 / 2.5     | 3.6 / 2.8     | 6.4 / 5.0    | 6.4 / 5.7          | 37 / 37                   | 1.74 / 1.34      | 0.21                  | Leaf, slightly |

The fourth message in three compare-options runs is a press on a question the agent asked in
a thread.

## Beside the two sets before

Leaf / HTML, then Leaf's ratio to its own plain side.

|                                     | `8eeffe426` | ratio | `p`         | ratio | `n`         | ratio |
| ----------------------------------- | ----------- | ----- | ----------- | ----- | ----------- | ----- |
| compare-options: readable, min      | 1.3 / 0.8   | 1.66  | 1.3 / 0.8   | 1.64  | 1.3 / 0.9   | 1.48  |
| compare-options: finished, min      | 2.3 / 1.0   | 2.22  | 1.6 / 1.0   | 1.54  | 1.5 / 1.1   | 1.36  |
| compare-options: waiting, min       | 3.3 / 1.6   | 2.11  | 2.2 / 1.6   | 1.40  | 2.2 / 1.6   | 1.38  |
| compare-options: agent working, min | 3.6 / 1.7   | 2.15  | 2.3 / 1.6   | 1.39  | 2.6 / 1.7   | 1.50  |
| compare-options: dollars            | 1.17 / 0.55 | 2.12  | 0.94 / 0.54 | 1.74  | 1.07 / 0.56 | 1.94  |
| of which Leaf's hooks               | 0.26        |       | 0.19        |       | 0.20        |       |
| plan-meals: readable, min           | 2.9 / 2.7   | 1.09  | 2.7 / 2.5   | 1.10  | 3.0 / 2.4   | 1.24  |
| plan-meals: finished, min           | 4.8 / 3.1   | 1.56  | 3.5 / 2.8   | 1.25  | 3.5 / 2.9   | 1.21  |
| plan-meals: waiting, min            | 7.0 / 4.2   | 1.64  | 5.2 / 4.0   | 1.29  | 5.6 / 4.4   | 1.27  |
| plan-meals: agent working, min      | 7.7 / 4.8   | 1.60  | 5.9 / 4.5   | 1.31  | 6.4 / 4.9   | 1.29  |
| plan-meals: dollars                 | 1.88 / 1.21 | 1.55  | 1.66 / 1.12 | 1.48  | 1.80 / 1.20 | 1.50  |
| of which Leaf's hooks               | 0.24        |       | 0.25        |       | 0.24        |       |
| all eight: readable, min            | 2.1 / 1.7   | 1.22  | 2.0 / 1.6   | 1.23  | 2.1 / 1.6   | 1.30  |
| all eight: finished, min            | 3.6 / 2.1   | 1.73  | 2.5 / 1.9   | 1.33  | 2.5 / 2.0   | 1.25  |
| all eight: waiting, min             | 5.1 / 2.9   | 1.76  | 3.7 / 2.8   | 1.32  | 3.9 / 3.0   | 1.30  |
| all eight: agent working, min       | 5.7 / 3.2   | 1.74  | 4.1 / 3.1   | 1.33  | 4.5 / 3.3   | 1.35  |
| all eight: dollars                  | 1.53 / 0.88 | 1.73  | 1.30 / 0.83 | 1.56  | 1.44 / 0.88 | 1.64  |
| of which Leaf's hooks               | 0.25        |       | 0.22        |       | 0.22        |       |

The compare-options loss is one run: without the second one done HTML first, its minutes are
1.39 times the plain side's, as on `p`. In that session the edit script for the last change failed
once and its test once, and it ran three page checks in all.

## Each step, in two numbers

Mean seconds, Leaf / HTML, measured as in `results-3/README.md`.

| step                             | on screen | agent done | ratio (`p`) | sat through |
| -------------------------------- | --------- | ---------- | ----------- | ----------- |
| compare-options: the first page  | 78 / 53   | 90 / 64    | 1.4 (1.6)   | 88 / 63     |
| compare-options: three decisions | 26 / 30   | 32 / 25    | 1.3 (1.1)   | 30 / 24     |
| compare-options: a question      | 5 / 2     | 6 / 2      | 2.8 (3.5)   | 4 / 1       |
| compare-options: change of mind  | 16 / away | 21 / 12    | 1.8 (1.1)   | 0 / 0       |
| plan-meals: the first page       | 177 / 143 | 208 / 172  | 1.2 (1.3)   | 206 / 170   |
| plan-meals: three decisions      | 66 / 74   | 89 / 70    | 1.3 (1.3)   | 85 / 68     |
| plan-meals: a question           | 20 / 15   | 27 / 15    | 1.7 (2.2)   | 22 / 14     |
| plan-meals: change of mind       | 33 / away | 60 / 40    | 1.5 (1.3)   | 0 / 0       |

Seconds the Leaf step takes beyond the plain one, by what the agent was doing.

| step                             | extra | model | `leaf` commands | scripts it wrote | hooks | other |
| -------------------------------- | ----- | ----- | --------------- | ---------------- | ----- | ----- |
| compare-options: the first page  | 25    | 21    | 1               | 3                | 0     | 0     |
| compare-options: three decisions | 7     | 4     | 2               | 0                | 0     | 0     |
| compare-options: a question      | 4     | 3     | 1               | 0                | 0     | 0     |
| compare-options: change of mind  | 10    | 6     | 2               | 0                | 1     | 0     |
| plan-meals: the first page       | 36    | 19    | 19              | 2                | -2    | -2    |
| plan-meals: three decisions      | 19    | 10    | 17              | -7               | 0     | -1    |
| plan-meals: a question           | 11    | 2     | 11              | 0                | 0     | -2    |
| plan-meals: change of mind       | 20    | -2    | 19              | 6                | -1    | -2    |

The first page is still the largest single step. In plan-meals the three later steps
together now cost more than it does, 50 seconds against 36, nearly all in the command that
makes the phone copy.

## The person's preferences, step by step

| step                         | Leaf | HTML | tie | `p`: Leaf, HTML, tie | `8eeffe426`: Leaf, HTML, tie |
| ---------------------------- | ---- | ---- | --- | -------------------- | ---------------------------- |
| ask for the page and read it | 3    | 2    | 3   | 3, 4, 1              | 2, 3, 3                      |
| decide                       | 6    | 0    | 2   | 2, 3, 3              | 4, 1, 3                      |
| ask about a sentence         | 8    | 0    | 0   | 8, 0, 0              | 8, 0, 0                      |
| change a decision            | 2    | 1    | 5   | 4, 2, 2              | 2, 2, 4                      |
| come back                    | 8    | 0    | 0   | 8, 0, 0              | 8, 0, 0                      |
| overall                      | 8    | 0    | 0   | 7, 1, 0              | 8, 0, 0                      |

- **Decide**, the step this version was made for. "A let me answer where I was reading, and
  it turned the pesto into an open question with two buttons to press once I've read the
  label." In compare-options, where three used the chat, the reasons are the page updating
  itself and the fallback turned into "a choice I could answer with one click".
- **Overall, clearly, all three in plan-meals**: "With A I could decide on the page, ask
  about a sentence by selecting it, and come back to a page already up to date with a short
  list of what was waiting on me." "I could ask for changes and question a sentence on the
  page itself, it updated without a reload."
- **Overall, only slightly.** In compare-options, the link: "A gives a plain file I can send
  Priya at any time, while B's link stops working when the session ends." In plan-meals: the
  plain page had "a clearer either/or box for the pesto, more visible swaps and a better
  account of what changed in the shopping".
- **One run changed sides beside `p`**: plan-meals 1, HTML first, from HTML to Leaf.

## What `n` made worse

- **No comparison page has a form**, so an answer to one has nothing to press. My guess is step 2.
  It lost "If they will choose between things you can name, or approve one, the page takes
  their choice, even where you recommend it", which is just what a comparison is. It now asks
  only if "what you have been asked to do once the user has read the page" waits on their
  choice, and nobody asked the agent for anything after the comparison. Nobody complained, and three then answered in chat.
- **A note stays in the box once it has been acted on**, seen in one dinner. "My old note was
  still in the box after it had been acted on." The other that kept its form cleared the box
  by giving it a new name in the save. `p` had no box to leave one in.
- **Nothing else that I'd call more than chance.** The compare-options dollars rose in one
  run, and the dinner pages were readable a little later beside their own plain side.

## What each side got wrong

| Leaf                                                                              | seen in           |
| --------------------------------------------------------------------------------- | ----------------- |
| The live page opens on one computer and ends with the session                     | all 8             |
| The phone needs a copy of its own, sent again after each change                   | all 4 plan-meals  |
| An open comment card or panel covers the page                                     | 6                 |
| The swaps go once the person has chosen                                           | 2 of 4 plan-meals |
| Nothing shows that selecting text opens a comment box, or what the leaf button is | 4                 |
| Working notes in the chat about its own tests                                     | 2                 |
| It dropped the cheaper $312 option without saying so                              | 1                 |
| The pesto check stands on the page as words alone, with nothing to press          | 1                 |

| HTML                                       | seen in |
| ------------------------------------------ | ------- |
| The open window shows the old page         | all     |
| No way to ask or answer on the page        | all     |
| What is still open isn't gathered anywhere | most    |

## Each finished Leaf page, checked by script

- `holds.py` on the four dinner pages: each form sends, keeps its answer through a reload and
  takes it back, with no script error. An unsent note survived the author's next save on the
  one page where the script could try it. The comparison pages have no form to try.
- `early.py` on the three pages with a second save before they were finished: nothing
  picked or typed was lost.
- The open tab shows what a fresh one does, in 8 of 8, but for Leaf's own line of status and
  one recipe the person had opened, which a reload closes.

## How this set matches the two before

- `person.md`, `jobs.json`, `run.py`, `side.py` and `tools.py` are byte for byte those of
  `28c355509`, and the first two have not changed since the first set. The first message of
  every chat matches the earlier sets' in its words. The kept copies of the comparison
  request differ in five blank lines that a formatter added to the older ones.
- The person's model is the rig's own setting, unchanged, and every record of theirs names
  one model.
- The build under test was checked to hold `d54e4ce1f`'s `SKILL.md`, with the sentence on
  remarks gone.
- The plain side ran fresh each time, two runs of each request with each side first. The
  runs overlapped, never more than four at once. I read the first transcript of each request
  before starting the second four.
- `waits.py` counts two things better than it did. A turn too quick for the terminal to show
  now ends when its answer came, and a message sent while the agent works ends with that
  turn. `results-3/` wasn't measured again. Its tables, made with this set's scripts from its
  kept times, come out as printed.

## What to distrust

1. **One judge and four runs of a request**, and most preferences are "slightly".
2. **Three changes were tried at once.** I put the used forms down to the box, but the pages with an unused
   form are the ones whose box I can't confirm. That the comparisons lost their form because of the
   new step 2 is a guess from its words.
3. **Forms are used where the request invites them.** The dinner request says "I'll probably
   want to swap one or two things". The comparison is for someone else, who holds the budget.
4. **Why the swaps go** rests on three sessions that looked up one section.
5. **"Still asked what they had answered"** counts questions in threads and forms. I read the
   words around them only in the final page and at the person's complaints.
6. **The person waits for the agent to stop before looking**, so an earlier page or answer
   shows nowhere in the preferences.
7. **I chose what counts as right**, knowing the sides.
8. My scripts, and page checks in a browser, ran on the same machine while sessions did, at
   a low load. The tests started once the last session had ended.
