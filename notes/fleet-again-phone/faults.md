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
Saw: only Ask Fleet, six times of six, though dropping one word found three of them. The field shows about nine letters on a phone. The list then stays filtered at the next visit, three of three.
main: worse. Ended pages are not searched and there is no Ask Fleet.
Cause: holdsWords wants every word (model.ts:769-775).
Picture: 5.

