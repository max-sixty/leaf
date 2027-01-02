# A working day on Fleet, on the branch `fleet-next` (e3a36142eb)

One person, four invented products, 18 to 23 rows at each look, Firefox at 1440×900, mouse
first. Nine real Claude Code sessions, 15 live stand-ins and four ended ones. The day took
28 minutes, the last part at double speed. `truth.md` was written first; `diary.md` is as
written while playing. The scripts hold the paths of the machine they ran on.

## Counts

1. Earlier work, six of six found, and whether it landed right each time. Four by Find or
   the list in 8 to 22 s; two asked with Ask Fleet, answered 23 and 33 s later (about 45 s
   in all). 5 of 8 searches found nothing.
2. Questions: the strip took the person through the morning's in the agent's order, the
   chargeback first. One that came mid-round (VAT) stood last for the 44 s until they saw
   it. One put off came back on asking, one withdrew itself, one came back as changed.
3. From the list, 52 of 64 rows right (9/11, 12/16, 14/18, 17/19). 8 of the 12 wrong came
   from "Not committed" or "Changes unknown" on sessions with nothing of their own to lose.
4. Presses on the wrong thing: 3, and one on a count that does nothing. × and wanted
   back: 4. Taken somewhere unasked: 0.

## Faults

- **The list stays as it was while focus rests in the sidebar, pointer gone or not.**
  Summary open: 3 of 3 (`hold.mjs`), and through the whole call; after × 1 of 1; after Reopen
  once. "Labels fail at 3 shops" stood under Finished for 80 s. Pressing the page lets go.
  `main` does it too (2 of 2, 1 of 1), but its Summary shows the new question; here Summary
  has a count that can't be pressed and no strip. `lf-fleet.ts:785`, `:2168`.
- **A reopened session can't hear the person.** 2 of 2: the next comment waits behind
  Claude Code's own "Held message" prompt, in a session with no terminal. Seen where sessions
  bypass permissions. Not on `main`, which has no Reopen. `end.ts:166`.
- **"Not committed" of work that isn't the session's.** One untracked folder in a shared
  checkout marked three sessions at rest. The words are new. `model.ts:528`.
- **A second press on Next puts off a question never read.** Once in the day, then 4 of 4
  (`more.mjs`, 150 to 1500 ms apart). New. `lf-fleet.ts:2111`.
- **Reopen at the foot takes its row away at once** and slides the next Reopen under the
  pointer: 2 of 2, and a second press reopened the wrong session. New.
- **"Changed since you put it off" doesn't say what.** Once: a message said option B was out,
  the page looked the same, and the person picked B. New. `lf-fleet.ts:1787`.

Withdrawn: a dead session that vanished from the list. The stand-in gave Leaf no transcript;
with one, and with a real session killed mid-turn, the row read "Stopped just now" within 14 s.
