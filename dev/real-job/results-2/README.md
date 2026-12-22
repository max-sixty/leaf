# The same eight sessions on a quicker Leaf

**The person preferred the Leaf page in all 8 runs, slightly in six and clearly in two,
against 5 of 8 the first time. The Leaf page still costs more: 1.7 times the plain page's
minutes and 1.7 times its dollars, against 1.9 and 1.9.** Both sides got every decision
right, as before. Three runs of the eight changed sides, all plan-meals and all towards
Leaf. That is one judge, and reading the first set twice changed one winner, so wait for the
second judge before calling it settled.

The saving is all in plan-meals. In compare-options Leaf took a little longer than the first
time, and is now 2.1 times the plain page in minutes and in dollars.

The Leaf tested is `8eeffe426`, `hc/form-first-ready` as it was joined, with nothing
changed. `tests.md` says what its tests found.

## The runs

Each cell reads Leaf / HTML. "Right" counts the three decisions, the condition, the changed
decision and the answer to the question. Readable is when the page first held its content,
and finished is when the session stopped working on it. Messages leave out the request.

| run               | order      | right | messages | words typed | presses | reloads | readable, min | finished, min | waiting, min | agent working, min | tokens written, thousands | session, dollars | Leaf's hooks, dollars | preferred      |
| ----------------- | ---------- | ----- | -------- | ----------- | ------- | ------- | ------------- | ------------- | ------------ | ------------------ | ------------------------- | ---------------- | --------------------- | -------------- |
| compare-options 1 | Leaf first | 6 / 6 | 3 / 3    | 112 / 134   | 6 / 0   | 0 / 2   | 1.4 / 0.8     | 2.2 / 0.9     | 3.3 / 1.5    | 3.6 / 1.6          | 22 / 12                   | 0.94 / 0.52      | 0.21                  | Leaf, slightly |
| compare-options 2 | Leaf first | 6 / 6 | 3 / 3    | 109 / 132   | 8 / 1   | 0 / 2   | 1.3 / 0.8     | 2.1 / 1.0     | 3.3 / 1.6    | 3.6 / 1.7          | 26 / 12                   | 0.92 / 0.55      | 0.30                  | Leaf, slightly |
| compare-options 1 | HTML first | 6 / 6 | 3 / 3    | 116 / 138   | 11 / 1  | 0 / 2   | 1.3 / 0.7     | 2.4 / 0.9     | 3.3 / 1.4    | 3.6 / 1.6          | 28 / 12                   | 0.86 / 0.55      | 0.36                  | Leaf, clearly  |
| compare-options 2 | HTML first | 6 / 6 | 3 / 3    | 102 / 136   | 10 / 1  | 0 / 2   | 1.2 / 0.8     | 2.2 / 1.0     | 3.2 / 1.7    | 3.6 / 1.8          | 20 / 14                   | 0.93 / 0.59      | 0.17                  | Leaf, slightly |
| plan-meals 1      | Leaf first | 6 / 6 | 4 / 3    | 102 / 114   | 11 / 11 | 0 / 3   | 2.7 / 2.6     | 5.1 / 2.9     | 7.1 / 4.0    | 8.0 / 4.3          | 40 / 32                   | 1.64 / 1.12      | 0.31                  | Leaf, slightly |
| plan-meals 2      | Leaf first | 6 / 6 | 3 / 3    | 106 / 140   | 12 / 1  | 0 / 2   | 3.0 / 2.7     | 4.5 / 3.0     | 6.7 / 4.3    | 7.6 / 4.9          | 42 / 36                   | 1.67 / 1.25      | 0.23                  | Leaf, clearly  |
| plan-meals 1      | HTML first | 6 / 6 | 3 / 3    | 108 / 153   | 11 / 5  | 0 / 3   | 3.4 / 2.9     | 4.9 / 3.3     | 7.0 / 4.6    | 7.6 / 5.4          | 43 / 39                   | 1.66 / 1.32      | 0.24                  | Leaf, slightly |
| plan-meals 2      | HTML first | 6 / 6 | 3 / 3    | 108 / 155   | 10 / 5  | 0 / 2   | 2.5 / 2.5     | 4.9 / 3.1     | 7.0 / 4.1    | 7.7 / 4.7          | 36 / 33                   | 1.59 / 1.16      | 0.19                  | Leaf, slightly |

The fourth message in plan-meals 1, Leaf first, is a form the person sent before filling it
in, which they call their own slip.

## Beside the first set

Each number is a mean of four runs. A ratio is Leaf's over its own plain side, so a quicker
or slower machine doesn't enter it.

|                                     | first: Leaf / HTML | ratio | now: Leaf / HTML | ratio |
| ----------------------------------- | ------------------ | ----- | ---------------- | ----- |
| compare-options: readable, min      | not kept           |       | 1.3 / 0.8        | 1.7   |
| compare-options: finished, min      | 2.0 / 1.0          | 1.9   | 2.3 / 1.0        | 2.2   |
| compare-options: agent working, min | 3.2 / 1.7          | 1.9   | 3.6 / 1.7        | 2.1   |
| compare-options: dollars            | 1.12 / 0.56        | 2.0   | 1.17 / 0.55      | 2.1   |
| plan-meals: readable, min           | not kept           |       | 2.9 / 2.7        | 1.1   |
| plan-meals: finished, min           | 4.9 / 3.5          | 1.4   | 4.9 / 3.1        | 1.6   |
| plan-meals: agent working, min      | 9.8 / 5.3          | 1.9   | 7.7 / 4.8        | 1.6   |
| plan-meals: dollars                 | 2.40 / 1.31        | 1.8   | 1.88 / 1.21      | 1.6   |
| all eight: agent working, min       | 6.5 / 3.5          | 1.9   | 5.7 / 3.3        | 1.7   |
| all eight: dollars                  | 1.76 / 0.94        | 1.9   | 1.53 / 0.88      | 1.7   |
| of which Leaf's own hooks, dollars  | 0.27               |       | 0.25             |       |

- **In plan-meals the page can be read nearly as soon as the plain one, and is finished two
  minutes later.** I can't say how that compares with the first set. Its logs leave out each
  page's first save, as Leaf's still do, and here the file itself says when that was.
- **The time the person sat waiting didn't fall**: 5.1 minutes a run against 5.2. The plain
  side's fell from 3.2 to 2.9, so Leaf's ratio went from 1.6 to 1.8. The person here can't
  gain from an earlier page (see "What to distrust").

## Each message after the first page

Mean seconds from sending, over four runs. "Right on screen" is when the person's window
shows the change: Leaf's open tab follows the page, and the HTML side needs a reload.

|                                  |      | heard | right in the file or reply | right on screen | agent done |
| -------------------------------- | ---- | ----- | -------------------------- | --------------- | ---------- |
| compare-options: three decisions | Leaf | 21    | 26                         | 26              | 52         |
|                                  | HTML | 20    | 20                         | 31              | 27         |
| compare-options: a question      | Leaf | 1     | 5                          | 5               | 7          |
|                                  | HTML | 2     | 2                          | 2               | 2          |
| compare-options: change of mind  | Leaf | 9     | 9                          | 9               | 24         |
|                                  | HTML | 7     | 9                          | 243, on return  | 13         |
| plan-meals: three decisions      | Leaf | 40    | 51                         | 51              | 87         |
|                                  | HTML | 50    | 50                         | 63              | 59         |
| plan-meals: a question           | Leaf | 2     | 28                         | 28              | 35         |
|                                  | HTML | 6     | 7                          | 7               | 7          |
| plan-meals: change of mind       | Leaf | 17    | 23                         | 23              | 51         |
|                                  | HTML | 34    | 34                         | 243, on return  | 41         |

- **On screen, Leaf shows the decisions 5 seconds sooner on average in compare-options and
  12 in plan-meals**, from no sooner to 18 seconds sooner in a run. The page itself is
  changed no sooner. The gain is the reload the person has to do. The Leaf agent then works
  on for about half a minute, and the chat says "working" until it stops.
- **Leaf is slower to answer a question**: 5 seconds against 2, and 28 against 7 for the
  answer in words, though the page had changed after 11.
- Leaf's "on screen" is the time of the save. I didn't time the open tab itself.
- "Heard" is the first word or change from the agent. A message sent on the page is marked
  as picked up in about half a second, before that.
- 243 seconds is the person's four minutes away, not a delay of the agent's.
- In plan-meals the Leaf agent also moved Tuesday's work to Monday on the page when it was
  asked the question. The plain agent changed the page only once told to, in all but one
  run.

## Between readable and finished

- **What changes is mostly small**: wording, units ("1000g" to "1kg"), a button's name, a
  note under a table. In compare-options 1, HTML first, a claim was corrected: "There's no
  contract in what we were quoted" became "Our notes don't mention a contract". In
  plan-meals 2, HTML first, a box under each night became one box for all.
- **Lost: every choice made before the page is finished.** `early.py` opens each page's
  first version, picks, ticks and types in it, leaves the field, then saves the later ones.
  On all eight pages, the save that put the page's form on Leaf put each pick back to what
  the page started with, and on two it also closed the folds the person had opened.
  `SKILL.md` tells the author that Leaf keeps "the words and picks they haven't sent". That
  save changes the script, so it reloads the page, and these pages' pick buttons have a name
  and no `id`. (One page's boxes are behind a button, so a script of its own checked that
  page.)
- **Kept**: typed words, on all eight. Where a later version had no box for them, they were
  in Leaf's comment box.
- No person in these runs lost anything, since none had opened the page by then.
- **An earlier copy of this report said that everything was kept on seven pages of eight.
  That was wrong.** The script left the cursor in a text box, where Leaf holds a newer
  version back, and so compared the first version with itself.

## The person's preferences, step by step

| step                         | Leaf | HTML | tie | first set: Leaf, HTML, tie |
| ---------------------------- | ---- | ---- | --- | -------------------------- |
| ask for the page and read it | 2    | 3    | 3   | 0, 3, 5                    |
| decide                       | 4    | 1    | 3   | 3, 0, 5                    |
| ask about a sentence         | 8    | 0    | 0   | 8, 0, 0                    |
| change a decision            | 2    | 2    | 4   | 2, 1, 5                    |
| come back                    | 8    | 0    | 0   | 8, 0, 0                    |
| overall                      | 8    | 0    | 0   | 5, 3, 0                    |

- **Ask and read.** For HTML, all three in plan-meals, two for the phone and one for a more
  varied week: "A's single file works on both laptop and phone with the swaps still working,
  which is what I asked for." For Leaf, both in compare-options: "Priya wants to poke at the
  numbers, and B's calculator lets them do that."
- **Decide.** "A let me answer where I was reading and refreshed by itself." Against: "B's
  pesto night was better thought through."
- **Ask about a sentence.** "I could point at the sentence and ask right there, and the
  answer stayed with it."
- **Change.** For HTML: "A's greyed row with a bold 'Ruled out:' reason is clearer at a
  glance." Most of these reasons are about how well the change was made. One of Leaf's two
  wins is about Leaf: "A let me do it on the Friday line itself and confirmed immediately
  that it had picked it up."
- **Come back.** "B gathered the two open things in one place, with the pesto buttons right
  there." The plain window was out of date on return in all eight.
- **Overall, clearly for Leaf**: "I could do most of it on the page with A: send my
  decisions, highlight a sentence and ask about it, watch it update, and come back to a
  short list of what was waiting on me."
- **Overall, why only slightly**: "A's single file should keep its swaps and pesto checks on
  the phone, and it kept the swap buttons all the way through, while B took its swap menus
  away and its phone copy cannot do the pesto choice."

No reason this time names minutes or dollars. The person is never shown either.

## What each side got wrong

| Leaf                                                                                                | seen in                | who could remove it                                                           |
| --------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------- |
| The live page opens on one computer and ends with the session                                       | all 8                  | the maintainer, a choice about where Leaf serves                              |
| The phone gets a copy without the swaps and buttons, which keeps nothing done in it                 | all 4 plan-meals       | the same. This version makes the copy unasked, and it softens the first fault |
| The swap menus go once the person sends their choices, though the request says they'll want to swap | all 4 plan-meals       | the skill's text, which has the author take a settled question off the page   |
| It changed the plan when only asked a question, though that was what the person wanted              | 3 of 4 plan-meals      | the session                                                                   |
| Leaf's own button and its badge don't say what they are                                             | 3                      | the runtime                                                                   |
| An open comment card covers the page, and in 5 it was still open on return                          | all 8                  | the runtime                                                                   |
| The decision form is addressed to Priya, though the person at the page is deciding                  | 3 of 4 compare-options | the session; the skill could say who answers                                  |
| The form's option says "sign the 12-month contract" under a note saying not to                      | 1                      | the session                                                                   |
| The last chat message leaves out what still waits on the person, though the page has it             | 3                      | the skill, or the turn-end check                                              |
| A choice made before the page is finished is lost                                                   | all 8, by script       | the runtime                                                                   |
| Claude Code asked permission for a test script                                                      | 1                      | the session. The rig pressed Yes                                              |

| HTML                                                                              | seen in          | who could remove it                 |
| --------------------------------------------------------------------------------- | ---------------- | ----------------------------------- |
| The open window shows the old page, and nothing says so                           | all 8            | nobody, without something like Leaf |
| No way to point at a sentence or answer on the page                               | all 8            | the same                            |
| The file has to be sent to the phone again after each change, as Leaf's copy does | all 4 plan-meals | the same                            |
| What is still open is spread over the page and the chat                           | 6                | the session                         |

**Gone since the first set**, in every run and in `leaf-faults.py`: sent words coming back
as unsent, and On Me offering one of a form's two answers.

## Each finished Leaf page, checked by script

`holds.py` answers each page's form on a copy. I compared the person's own tab, open through
every save, with the same page reloaded, and looked in Leaf's store of unsent words.

| check                                                | result                                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| each answer sends and says "✓ Sent"                  | 8 of 8                                                                                       |
| the page's record is right after a reload            | 8 of 8                                                                                       |
| and after Undo                                       | 8 of 8                                                                                       |
| a typed, unsent note survives the author's next save | 6 of 6. Two pages have no text box where it looked                                           |
| the open tab shows what a fresh one does             | 8 of 8 for the page. Leaf's own words around it differ in 4, by a status line or a "12m ago" |
| nothing sent comes back as unsent                    | 8 of 8                                                                                       |
| script errors                                        | none                                                                                         |

## What the remaining time is made of

Minutes of the Leaf session, a mean of eight runs, 5.7 in all. The plain session's 3.3 is
nearly all the model writing.

|                                     | minutes                                          |
| ----------------------------------- | ------------------------------------------------ |
| the model writing and thinking      | 3.9, against 3.2 for the plain page              |
| commands that run `leaf page check` | 1.4                                              |
| `leaf page export`, the phone copy  | 0.2                                              |
| browser scripts it wrote            | under 0.1                                        |
| other commands                      | under 0.1                                        |
| `leaf thread reply`                 | under 0.1                                        |
| what hooks add to the turn          | under 0.1                                        |
| reading Leaf's instructions         | under 0.1, plus the model's time to take them in |

**The check, and what shares its commands, is about half of what Leaf still adds.** Each
session ran `leaf page check` 4 to 6 times, nearly always with `--render`, at 12 to 15
seconds in compare-options and more in plan-meals, where it shares a command with the
agent's own screenshots and phone copy. `SKILL.md` says Leaf runs that check itself after
the turn, "so you needn't run it". The sessions run it anyway, most often after the change
is already on the person's screen. Someone who works on the skill or the command could win
back up to a minute a run there. The other 0.7 minutes is more writing: putting the form on
Leaf, a second look, and a longer handoff.

## What to distrust

1. **One judge, and a small margin.** Six of the eight are "slightly". The first set's
   second judge went 7 of 8 against Leaf on the same runs. Three runs changed sides here,
   and a rereading alone changed one of eight.
2. **The person can't see a page before the session stops.** `./wait` returns when the agent
   is idle, so in all eight they opened Leaf's page after "finished", though its address was
   in the chat and its page was up 0.8 to 2.4 minutes before. Whatever an earlier page is
   worth, these preferences don't include it.
3. **The person isn't told the time or the price.** A judge who is may weigh them.
4. **Runs are paired by name only.** "plan-meals 2, HTML first" in the two sets are
   different sessions and pages, and four runs of a request aren't four people.
5. **The job suits commenting**, as the first report says. Asking about a sentence and
   coming back are the two steps Leaf wins every time, and the job has both.
6. **I judged what is right,** knowing the sides, from the sessions' lists and the pages.
7. **Up to four runs shared the machine**, one to four at a time, as did the scripts that
   checked finished pages. Each side of a run may have had different company.
8. **"Right" is found by looking for the change's words** in each saved page, so it says the
   change was there and not that all of it was.
9. **The first set's plain pages weren't kept as they were written**, so it has no readable
   time for them, and none for its Leaf pages either.

## The rig

`jobs.json`, `person.md` and the requests are unchanged. No change to it touches a session:

- `holds.py` pressed the send button again to undo. This version has an Undo of its own, so
  it presses that.
- `score.py` counted a wait twice where the person ran two at once. That changed one run of
  the third set and none here.
- `phases.py` takes the second save of a Leaf page for the first, so its readable time is up
  to a minute late. `waits.py` doesn't.
- `waits.py` and `early.py` are new, for the times and the losses above. `phases.py`
  overlooks a turn shorter than four seconds and reports the next one's end, so `waits.py`
  gives "agent done" here. `waits.json` holds every message's times.

Ten minutes passed with three runs instead of four, through a mistake in my own queue. No
run was stopped, repaired or thrown away.
