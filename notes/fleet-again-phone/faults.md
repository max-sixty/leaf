# Faults, in the order they cost most

## a second press on Next puts off a question I never saw, and a third holds it

Steps: answer a question on a phone, press Next twice quickly; or go through the questions by pressing the same spot.
Saw: the second press is Not now on the next page's question, before it is drawn. Once all are put off the same button says Hold until it changes, and a held question never comes round. I lost one in visit 1 and held it in visit 6, and answered it 13 minutes later from the foot of the list.
How often: Next twice 3 of 3 (once in WebKit, 2 s apart); Hold 2 of 2 (once in WebKit). iPhone 15, 393x659. Browser Back returns to the question.
main: no, it has no strip.
Cause: one button in one place by design (lf-fleet.ts:43-46 and 1743-1761, GoOn at 2115).
Pictures: 1, 2.

## Find finds nothing for the first words I remember

Steps: Find, with the words I have: tide tables faster, flaky windows tests, pdf fonts size, front page heavy, pypi password, dark mode.
Saw: only Ask Fleet, six times of six, though dropping one word found two of them and another word a third. The field shows about nine letters on a phone. The list then stays filtered at the next visit, three of three.
main: worse. Ended pages are not searched and there is no Ask Fleet.
Cause: holdsWords wants every word (model.ts:769-775).
Picture: 5.

## an urgent question stays 7th while the list is open, after Fleet has ranked it first

Steps: open the list on a phone as a question arrives; read on for 35 s.
Saw: the security report 7th, under 14 stale issues. Closing and opening the list put it first.
How often: 1 of 1, and 1 of 1 on main.
Cause: by design, an open drawer holds the rows (lf-fleet.ts:785, inEntries). Nothing says that a newer order waits.
Picture: 3.

## a row's words say a session rests or has nothing to decide when it is stuck or working

Saw: the benchmark said "first run queued for a runner" at 13:28 and "nothing to decide yet", under Running, from 13:34 on, while it only waited. Hyphenation said "idle at 2 of 5" beside a mark that pulsed.
How often: 3 wrong calls of 3 for the benchmark after its words changed, 1 for Hyphenation.
main: the same rule for the words (agentReason); there the benchmark said "Running the first benchmark", which misleads as much.
Cause: agentReason (model.ts:505) drops the agent's words when what waits on the user changes, and not when the session takes a turn. The benchmark's words are the agent's choice.

## Reopen leaves the next session's Reopen under my finger

Steps: open Ended, or without a page, at the foot of the list; press Reopen on the first row; press again there about 4 s later.
Saw: the row leaves for Just arrived, below the window, and the next row's Reopen stands where the first did.
How often: the slide 2 of 2; my press landed on the next row once, on its title, which does nothing.
main: has no Reopen.
Cause: fleetRequests drops the request once its session is listed again (model.ts:1116-1118), though the reader is still among the rows.
Picture: 4.

