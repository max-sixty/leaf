Yes, `main` can be launched: a stranger got from the README to a working page in both homes, and nothing they wrote was lost.

| | First home (vue-wordle) | Second home (todo-react) |
|---|---|---|
| Commit installed | `7442a09e` | `7442a09e` |
| First command to page, by the clock | 2 min 26 s, about 50 s of it my pauses | 1 min 11 s |
| First command to first answer | 3 min 18 s, about 90 s of it my pauses | 1 min 42 s |
| Approvals before the page | 2 for Leaf, 1 for the folder | the same |
| Approvals from page to first answer | 0 | 0 |
| Waits: page; reply; pick built | 59 s; 12 s; 94 s | 52 s; 12 s; 55 s |
| Words or answers lost | 0 of 5 | 0 of 4 |

They used Claude Code's default, now auto mode, which asks nothing else. A third home in manual mode took 7 approvals to the page. Every long wait said what Claude was doing.

**What they expected** (README): Claude writes a page they comment on in the browser, all on their machine; one command, then a tab with three choices. That is what they got, except that they open the link themselves.

**Faults, in the order they'd meet them.** All of 1, 2, 3 and 5 are older than the move to Bun (`1469adb6`), 3 judged from its text. No commit on `origin/main` (`fdb3c07a`) mends any.
1. **Every Leaf command asks in manual mode**, though the site says most don't. They can't judge a command with 51 lines hidden. 7 of 7 calls, 2 homes. `f5-long-approval.jpg`. Mend before launch, or correct the sentence: `SKILL.md`'s allowed patterns miss `P=~/…; leaf …`.
2. **The page doesn't say the terminal is waiting for an approval.** "It's stuck": the thread said "working out…" for 87 s. 3 of 3, 2 homes, manual mode only. `f1-waiting-not-said.jpg`. Mend before launch: pages with their own layout start folded to the leaf icon, whose colour is all that changes (`browser/runtime/panel/panel.ts`, header).
3. **After quitting, such a page looks live**; only the leaf turns grey. 2 of 2, 2 homes. `f2-offline-not-said.jpg`. Same cause and mend. The first home's page had room for the bar and said "Page offline — ask Claude for it".
4. **Bun installed after Leaf:** the terminal keeps "Leaf paused" and the page "Away" while both work. 2 of 2 homes, on `4564da54`. `f4-paused-terminal.jpg`. Can wait: `hooks/claude-code.ts` clears `paused` only on `/reload-plugins`. I didn't try it on the old commit.
5. **Claude ends unrelated plans and reviews by offering a Leaf page**, and the first manual approval opens with that instruction. "It advertises itself." 3 of 3 homes. `f3-offer-line.jpg`, `f3-approval.jpg`. The maintainer's call; I'd say so in the README.
6. Small, seen once each: an open thread covers the circle it tells them to press (`f6-thread-covers-choice.jpg`); a comment 40 minutes old reads "just now" once sent; tab and terminal still say "pick one" after the pick.

**Leave alone**
- Without Bun, or with 1.3.10, Claude says so, gives its three suggestions in the terminal and offers to install it. Bun installed while Claude Code was already open is found.
- Comments sent while Claude worked were acted on in the same turn. After quitting, two comments and a pick said "Not sent yet"; all three reached the next session, one after its tab was closed (`a5-unsent-after-40-min.jpg`, `a6-back.jpg`).
- Updating took 6 s and `/reload-plugins`, and the open page went on working.
- Removing it stopped every process. It leaves 184 MB in `~/.claude/plugins/cache/leaf`, 1.6 MB in `~/.local/state/leaf` (pages and key) and Bun, 166 MB. The site says so; the README has neither update nor removal steps for Claude Code.

**How this differs from a real machine:** they ran as root, since model access here reaches only root; Bun 1.5.0 came from GitHub; leaf.page was read under `docs/`; no browser opened by itself; Claude Code's own update was refused, a red line in every terminal picture. Terminal pictures are drawn from the terminal's text.

**Not tested:** bun.sh's installer, a Mac, WSL, Safari, a phone, other agents, a slow network. Sessions cost about $9 to $12 by my estimate from their token counts.
