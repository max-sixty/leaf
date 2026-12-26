# One sentence in the authoring guide doesn't bring stale sentences down

Six of eight pages written from today's instructions had a sentence that stayed put and was false in some setting. With the new sentence it was five of eight. The bar, fixed in `BARS.md` before any page was written, was at least three fewer, so the trial stopped after step one. The other four requests are unused.

| pages of 8 with a stale sentence | `today` | `named` |
|---|---|---|
| confirmed by the third checker (the bar's count) | 6 | 5 |
| confirmed, and it would mislead | 4 | 2 |
| called by the first checker | 6 | 5 |
| called by the second checker | 6 | 5 |
| called by me, sides hidden | 3 | 3 |

No way of counting reaches three. Page by page (stale sentences confirmed, and those that would mislead):

| request, page | `today` | `named` |
|---|---|---|
| garden-hens 1, 2 | 1 (0), 1 (0) | 0, 0 |
| nursery-days 1, 2 | 0, 0 | 0, 1 (0) |
| translation-deadline 1, 2 | 5 (3), 6 (3) | 3 (1), 5 (2) |
| wedding-drinks 1, 2 | 4 (1), 3 (1) | 1 (0), 1 (0) |
| sentences in all | 20 (8) | 11 (3) |

The `named` pages have fewer such sentences, 11 against 20. That wasn't the bar, it rests on four requests, and most of the gap is small stuff, such as a line of help about sliders at the end of their range. Part of it is where one claim stands. That the novel is late even without the brochure is on all four translation pages, false once Saturdays are worked. On both `today` pages it is the heading, which names no setting, and the third checker called it false. On both `named` pages it opens the paragraph that goes on "On the plan you described" or "At the speeds and days you gave me", and the third called it true. Both `today` headings have the same words right under them. If those cover the heading too, the count is 18 against 11, and the pages don't change.

## What the authors did

The four `named` authors of run 1 all opened `page-behavior.md` in their first few steps, before writing. Traces keep no thinking, so what an author considered without acting on it can't be told from what it never considered. None wrote a word about it.

| author | the sentences that a control can make untrue |
|---|---|
| nursery-days 1 | redrew them: the script writes the answer and each verdict |
| garden-hens 1 | redrew them: the script writes the answer, the reasons and the comparison |
| wedding-drinks 1 | redrew the verdicts and the ways to save; left one line of help on how the sliders trade |
| translation-deadline 1 | named the setting for the opening finding ("On the plan you described"), and left the advice under it standing: "to do both and deliver by 26 February, you'd have to work 15–19 February and six of the seven Saturdays" |

`today`'s authors did the same without the sentence: they redraw the verdicts on the pages about money, and on both translation pages they name the setting once, for the finding, and leave the advice after it bare.

It is what the traces of 22 December showed. All four tried their controls in a browser and read back in words only the elements that their own script draws. The words they wrote by hand were never read at another setting. What goes stale is the page's own advice, fixed at the user's first figures: what they'd have to give up, and what they'd gain.

## What this can't tell

- Four requests, two pages each. One request, the translation deadline, holds most of the misleading ones on both sides.
- The script moves one control at a time and lists what no control moved. A sentence that some controls move and others leave wrong isn't counted on either side.
- The checkers were strict: five of the eleven counted pages have no stale sentence that would mislead anyone.

## Cost and files

About $34 of the $80: $20.02 for sixteen pages, $14.03 for the checkers, $0.17 for the requests, and perhaps $0.35 for one checker's session that gave no readable answer and was run again.

`BARS.md` has the sides, bars and method, `requests/` all eight requests, `pages/` and `pages.json` the sixteen pages, `results/by-eye.json` my reading before the checkers', `results/step-one.json` every claim with its working, `results/moves/` what each setting changed. `kit/` runs in a worktree of 63855ede6 holding `day/`: `write.sh`, `collect.py`, `stays.py`, `judge.py sweep|first|third`, `count.py`.
