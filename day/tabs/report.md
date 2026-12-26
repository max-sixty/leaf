# Six pages open all day in Firefox

**No. Nothing that matters went wrong on today's Leaf (`09729e9a`) that doesn't also go wrong on last night's (`1469adb`).** Every fault below is older. No comment, answer or setting that was sent got lost, came twice or reached the wrong Claude.

What they'd tell a colleague: "It never lost anything I sent, not even when the computer went down three times. But check a paragraph if Claude changed it while you were typing in it, and wait a blink after Enter before you type in the next tab."

## Faults, worst first (Firefox 162, 1440×900)

1. **Saving a half-rewritten paragraph puts back the old price Claude had just changed in it, unsaid.** 1 of 1 in the day, 2 of 2 on fresh pages, 2 of 2 in Chromium, 2 of 2 on last night's Leaf. A save merges paragraph by paragraph and keeps the person's whole one (`packages/default/widgets/lf-draft.ts:679`, `mergeParagraphs`). A save doesn't wake Claude, so "the letter now says £201" stood until the next comment, when Claude saw it and put £201 back. [Picture](pics/letter-old-price-back.jpg)
2. **Letters typed in the next tab just after a send go to the old page as shortcuts.** Once in the day (8 letters, about 60 changes of tab); typing 0.1 s after Alt+1, 5 of 6 here, 4 of 6 on last night's, 0 of 6 from a page with one plain box; from 0.15 s on, 0 of 25. My reading, not traced to a line: Firefox hands Alt+1 to the page first, and the page is busy for 150–500 ms after Enter. Eight letters is more than the lab ever lost (1 to 3).
3. **After a restart, a page can stand there without any of the person's rewrites** until a Claude serves it, with "Lost the connection — reconnecting" as the only sign. 2 of 2 here, 1 of 1 on last night's. Likely cause: the pages go out as `private, no-cache` (`server/serving/delivery.ts:47`), and Firefox shows its kept copy of the first HTML as it brings tabs back. [Picture](pics/letter-without-rewrites.jpg)
4. **One comment on the page's own tabs, and "No questions" stands under three unanswered ones** until Claude answers. 5 of 5 here, 3 of 3 on last night's. `c` just after Back comments on all the tabs, and a comment on something hands Claude every question inside it (`server/records/questions.ts:251`). [Picture](pics/tabs-comment-no-questions.jpg)

Smaller, once each: a new Claude told "carry on" reopened the letter and left the prices page at Firefox's "Unable to connect". It read Leaf's refusal to start a second page as "I can only keep one of the two open", though the refusal names `--alongside` (`server/pages/hosting.ts:331`, the same words last night). Asked "where is the prices page?", it had it back in 6 s, with the unsent £196 still set.

## The update and the restarts

| When | Half-done | What the person saw, for how long | What came back | What Claude had |
|---|---|---|---|---|
| No Bun: `fd80382`, the last Python-only `main`, to today's, by `/reload-plugins` with Claude idle | Comment, paragraph, slider at £315 | In the terminal at once: "Leaf needs bun, which isn't in ~/.bun/bin or on the PATH", the line that installs it, and "Leaf paused · Run /reload-plugins to retry." The tabs said nothing was wrong: "Claude awaits", then "Queued for Claude" | All three | All, once Bun was in; a comment sent meanwhile too. Yes, those words were enough |
| Letters, `1469adb` to today's, reload | Comment, paragraph, slider at £201 | Nothing | All | All |
| Term, `/exit` and `--resume` | Own answer, comment under a closed tab | "Page offline — ask Claude for it" about 7 s, then "Leaf updated / Open latest" | Both | Both |
| Boats, reload | Comment | Nothing | Yes | Yes, answered in 8 s |
| Restart 1, 23:40, 3 s after a send, mid-typing | Paragraph, slider at £270, comment | Two boats tabs "Unable to connect" for 2 min: the new Claude told "carry on" didn't know of any page and asked; told which two, it had both up in 9 s | All (8 letters had been lost before it, fault 2) | All. The comment sent 3 s before had been begun by the old Claude, and the new one finished it |
| Restart 2, 23:52, the machine's own, nobody asked for it | One saved paragraph Claude hadn't read | Nothing: all three resumed before Firefox was back | Yes | Yes, with the next comment |
| Term ended for 20 s, mid-typing | Two comments, then a pick | "Not sent yet", "Page offline — ask Claude for it" | All, by themselves, without a reload | All, 3 s after `--resume` |
| Restart 3, 00:28, 3 s after a send, mid-typing | Four comments, slider at £196 | Letter without its rewrites 15 s (fault 3); prices "Unable to connect" until asked for | All, to the last letter typed | All |

Then two page servers were killed under a half-typed comment: back in 3 s each time, words whole.

## What held up

- **Half a sentence in four tabs at once** while versions and replies landed: each was there on coming back, in its box, with the caret in it, and was sent from the right place to the right Claude.
- **The page's own tabs**: a version that added one, renamed one, moved a question and cut one in two lost nothing. A link, the next question, the next thread and Back each opened the tab they led to. "Draft “ask callum about sun”" stood in the bar when the draft was under another tab.
- **Page search** (10 searches): open part, closed tab, closed fold; the page stayed at the match on leaving by Escape or by a click.
- **The modes**: begun with words selected, over a half-typed comment and with the panel open, one from another, and as a version landed, the words and the place stayed. Two small, older things: Escape in Draw or Design with words selected drops the words and stays in the mode; a click in an empty margin leaves none of them.
- **Which page wants them**: the "(n)" on the tabs matched the steps `q` took each time it was counted, but for fault 4.
- **The list**: 131 acts written down as they were made. The 89 with words in them were looked up in the pages' logs and the Claudes' own files: 84 stood once, where and with whom they were meant; the other 5 were found by hand, being short, repeated, or noted in my own shorthand. On fresh pages without a Claude, a script that played the same person made at least 280 more here and 83 on last night's. Each alarm it raised was its own mistake: a page used twice, or an edit it had already saved.
- **Stopping a page as it loads** (Escape): it came back by itself in 3 to 5 s, 3 of 3 on both. Once on each, "Leaf couldn't start" stayed up over 10 s under my script's keys; I couldn't make it happen again.

## What I didn't get to, and what I chose

- The brief's update from Python to Bun: `1469adb` already refuses to run without Bun. So the day began on it with Bun installed, and "no Bun" was tried apart, from `fd80382`, with one Claude and three pages. That machine had a Bun elsewhere, which Claude found and used; a real one may not.
- Only 131 acts were by the person among real Claudes, not 250; the rest had no Claude. The Claudes had cost $24.42 of the $30 by 00:32, so I stopped there.
- Only fault 1 was tried in a second browser. The clock was never moved, so a page left open overnight is untried.
- None of the commits on `main` since `09729e9a` touches the code named under faults 1 and 4.
