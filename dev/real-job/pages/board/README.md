# Board: "Where does our move to the new billing system stand?", read on a phone

**With Leaf the page came 34 to 41 seconds later, cost 39 to 69% more, and was the worse one for finding what is late. Six of eight readers still preferred it, slightly. The person, both times, slightly preferred the plain page.**

Each cell is Leaf / plain. Leaf is `1fe9959d0d` in both runs.

| | pair 1 | pair 2 |
| --- | --- | --- |
| first true, useful line, s | 92 (page) / 39 (page) | 18 (chat) / 21 (chat) |
| page could be opened, s | 92 / 39 | 82 / 42 |
| session stopped, s | 95 / 54 | 85 / 51 |
| dollars | 0.61 / 0.36 | 0.53 / 0.38 |
| false statements | 1 of 53 / 0 of 57 | 0 of 47 / 0 of 53 |
| words on arrival | 713 / 747 | 722 / 734 |
| words in all | 867 / 1,007 | 1,062 / 1,007 |
| screens before the first thing needed | 0 / 0 | 0 / 0 |
| presses in vain or twice | 2 / 3 | 1 / 1, none of them failed |
| late tasks the person could list, of 7 | 6 / 7 | 5 / 7 |
| blocked, and on whom | yes / yes | yes / yes |
| what changed since Monday | partly / partly | partly / partly |
| one task's owner | yes / yes | yes / yes |
| readers for each | 4 / 0, all slight | 2 / 2, all slight |
| the person would use | plain, slightly | plain, slightly |
| what decided it | the complete list of late tasks with owners | every late task with its owner and original date |

"0 screens" counts to the first late or blocked task. The whole list of late tasks took about three screens and an opened fold on every page but Leaf's in pair 1, which has no such list. The presses in pair 1 were swipes at the end of the page and a fold holding nothing the person needed.

The one false statement is Leaf's in pair 1, on the page: "most of the rest are due on Monday and Tuesday". By the dates in the file and the standup it is 8 of 16. It is a near miss: the page's own guess for one more task would make it 9.

## Why, most costly first

**1. Late tasks don't look late. Both runs. Probably d, Claude's own choice; I could not tie it to a sentence of Leaf's.**
Three late tasks have new dates: the import, the tax rules and the alerts. Both plain pages kept the old date beside each ("was due 18 Dec, now Tuesday 29"; or the old date in orange). Leaf's pages gave the new one alone:

- Pair 1 files them under next week's days. The old dates of two are in a closed fold at the end, "Where this differs from the task list". The tax rules' old date is nowhere.
- Pair 2 lists "Reopened; now due 29 December" and "repeat run Monday 28 December", with no old date for either.

This went the same way in two runs out of two, so something in Leaf may push it. The nearest text is `page-authoring.md`: "Call out conflicts in the evidence." In pair 1 the old dates sit exactly where the author did that. The sessions keep no record of their reasoning, so this is a guess, and two runs can't settle it.
No page on either side has a section on what changed since Monday, though the notes for both days were there. That is d.

**2. Leaf's own steps before the page opens. Both runs. a and b.**
Of the 41 and 34 extra seconds, 18 in each run were Leaf's commands:

| | pair 1 | pair 2 |
| --- | --- | --- |
| `leaf page init` and the lists asked for with it | 2.1 | 1.8 |
| `leaf page check --render` | 7.8 | 6.8 |
| serve, claim, stamp and export; in pair 2 also a second check | 8.4 | 9.5 |

Both checks in both runs found nothing. The rest is Claude reading the guides, about 7,000 words, and taking more turns. Writing the page took no longer than on the plain side (42 against 37 s, then 29 against 38).

- Leaf's words: "Before the first handoff, run `leaf page check <page>`, fix every failure, and open the picture it saves" (`SKILL.md`, "Check and review"), and "A page the user will rely on for long … gets one review more" with `--render`. Both authors ran the longer check. The plain authors took pictures too, in 2 seconds.
- Smallest case: `../smallest.html`, one heading and fourteen paragraphs. The check takes 2.9 s, with `--render` 6.5 s, the export 2.2 s, and it finds nothing. The time is the check's own, whatever the page holds. (`server/render/`)
- A plain file also opens the moment it is saved, before its author has looked at it. Leaf's address is only given after the checks. So "could be opened" flatters plain by 10 to 15 seconds; "stopped" is the fairer cell.
- Take out: the second check after a change of wording (the skill already says it needs none; pair 2's author ran it anyway, in the same command as the serve). Then let the page be served and its address given before the pictures are looked at.

**3. The page can't reach the phone it was asked for, and asks about that on the page. Both runs. a and b.**
Neither side's page opens on the phone by itself. The plain side says "send yourself the file". Leaf gives a link that opens only on this computer, a second file to send, and a question in the page's own list: the "1" on the button. One choice in it is about a VPN.

- In pair 1 the author wrote the question. `SKILL.md` says "everything waiting on them is a question there, whether or not your next step depends on it", and `serving-pages.md` says to "ask first" before opening the page to a network.
- In pair 2 the author only said it in chat. Leaf's own call after the turn (`server/agents/turn-end-check.ts`) then posted the question: 5.6 s and $0.05, after the page had been handed over.
- It cut both ways. Five of eight readers counted it for Leaf, since it takes up "on my phone each morning". Two of eight, both in pair 2, counted it against: "a chore and clutter on top of a status page I want to just open each morning". The person opened it once, closed it, and gave as one reason for the plain page that it has "no unanswered question or button in the way".
- Smallest case: `leaf server start` on `../smallest.html` prints a `127.0.0.1` address, which a phone can't open. The export of that 2.7 KB page is 396 KB.
- Take out: the question. How the page is delivered is not a decision about the work, and the chat has said it. The call at the turn's end could leave out what the final message already told the person.

**4. The button covers the text. Both runs. a.**
At 390 × 844 the button is a 48-pixel square standing on the last words of the lines. All eight readers opened it, and all eight say it hides text, as does the person both times. For two readers in pair 2 it was a reason to choose plain.

- Smallest case: `smallest-phone.png`, from `../smallest.html`. Scrolled 40 pixels at a time, the button stands on text at 26 of 28 positions (`node ../covered.cjs URL phone`).
- `browser/runtime/panel/panel.ts` places it. `page-authoring.md` tells authors "Leaf's panel floats over the foot of the window and reserves no space", which leaves them nothing to do about it.
- Take out: the button while the page is being read downward, as phone browsers do with their own bar. Its square white card could go too, so that less text is lost.

**5. Pair 2's day-by-day plan is a narrow column of dense text. One run, four readers. d.** Pair 1's page has full-width headings.

## What only Leaf's page had

- **Used:** the comment box. The person used it in both pairs, to ask for the two things every page lacked: a list of late tasks with old dates, and what changed since Monday. In pair 2 the comment stands on a selected heading. On the plain pages they had to go to the chat, and said so.
- **Used:** the question about the phone, as above.
- **In its favour, but not Leaf's doing:** the warning that Monday 28th is a bank holiday. All eight readers named it, and it decided most of the votes for Leaf. The plain author in pair 2 knew it too, and put it only in the chat, which readers don't see. Without that line I would expect plain to win.
- **Not touched:** the versions list, search, the keyboard.

## What to distrust

- Two pairs. Every vote was slight, and the holiday note sways them.
- Leaf had the worse late list in both runs. A coin does that one time in four.
- One reader in pair 1 pressed "back" and the rig left the window blank. They had read the page to its end, and voted for Leaf. The rig has since been mended; I didn't run the reader again.
- The first true line in pair 1 is the page's, for both. The plain chat's line at 15 s said only that the notes override the list.
- Leaf's skill asks for the answer "in one short line as soon as you know it". Pair 2's author did that at 18 s. Pair 1's did not.
