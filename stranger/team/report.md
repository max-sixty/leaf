**Yes, `main` can be launched.** Following the README, a stranger got a working page in 2 to 4.5 minutes, nothing they wrote was lost, and nothing made them give up. I'd mend fault 1 first.

| | Home 1: air (Go, 4,743 lines) | Home 2: ky (TypeScript, 4,915 lines) |
| --- | --- | --- |
| Leaf commit installed | `7442a09` | `7442a09` |
| First command to link | 4 min 30 s | 2 min 2 s |
| First command to first pick | 6 min 37 s | 4 min 3 s |
| First comment answered in | 71 s | about 20 s |
| Pick to finished change | 2 min 7 s | 5 min 8 s |
| Approvals before the page, after it | 2, 0 | 2, 0 |

Over 2 minutes of home 1's wait was the project's own slow tests; the terminal named each step. Both homes ran Claude Code's default, which is now auto mode. A third home in manual mode (h3, `3480ee4`) had 9 approvals between the sentence and the link, 23 in all. They could judge most, but not the one holding the page's raw HTML ("52 more lines"). `3-skill-approval.jpg`

**Faults, in the order they'd meet them**
1. **"Leaf paused" and "Away" after installing Bun as told.** Without Bun, Leaf says so and gives the command. Once it's installed the page works, but the terminal keeps "Leaf paused" and the page says "Away". They'd think it's broken, though their pick is acted on. 2 of 2 without `/reload-plugins`, 0 of 1 with it. The code at `1469adb` pauses the same way (read, not run). **Mend before launch**: many new users won't have Bun. `4-no-bun.jpg`, `4-paused.jpg`, `4-away.jpg`
2. **The page returns at a new address and an unsent comment stays in the old tab.** This happens if another program took the page's port while Claude was closed. The old tab says "trying again…" for good, and `docs/using.html` promises it will send. Claude noticed each time and asked for the words, so they retyped them. 1 of 3 ordinary reopenings, then 1 of 1 with the port taken on purpose. Older: 1 of 1 at `1469adb`. It can wait: several homes shared this machine's ports, so one person should rarely meet it. `5-old-tab.jpg`, `5-moved.jpg`, `6-old-version-same.jpg`

Neither is mended on `origin/main` at `6b224fe`. Causes, with file and line, are in the two `fault:` commits (which name `09729e9`, my branch's base, by mistake for `309daa1`).

**Smaller things, not pushed as faults**
- The README doesn't say how to update or remove Leaf in Claude Code; `docs/how-it-works.html` does. I'd add one line before launch.
- Uninstalling from `/plugin` leaves about 280 MB of Leaf under `~/.claude/plugins` and 1.6 MB of pages and records in `~/.local/state/leaf`. No process stayed.
- Only after the install does `/plugin` warn that a hook "reads every prompt you send" and "may approve or rewrite every tool call". The README could say why first.
- In a new chat, the first plan or review ends by offering a Leaf page (2 of 2). The skill asks for this on purpose; the README doesn't mention it.
- One status line stood unchanged for about 4 minutes while Claude worked (seen once, home 2).

**Leave alone:** the install (under a minute); the pages; comments picked up within seconds, even mid-task; "Waiting for you in Claude" while an approval waits (`3-waiting-for-approval.jpg`); offline comments kept as drafts when the tab is closed or reloaded (2 of 2, `2-kept-as-draft.jpg`); updating with the page open; the message for a Bun that's too old. All 9 comments and 7 answers match the page's record and what Claude was given, one comment only after being retyped (fault 2).

**Unlike a real machine:** root in a container, with no desktop, so no browser opened by itself. Bun came from npm because bun.sh is refused, and leaf.page was read under `docs/`. Claude Code's theme and folder trust were set before the clock, its auto-update was refused, and pnpm was missing, which added approvals in home 3.
**Not tested:** macOS, WSL, Codex, Antigravity, Pi, bun.sh's installer, leaf.page, a phone, a second day.

**My choices:** I read home 1's transcript once before its run was over, which changed no later step. I answered approvals in a third home because auto mode asks for almost none. The old version ran only fault 2's steps, with a stand-in program holding the port. The sessions cost about $9 of the $12: $7.85 from their transcripts, plus an estimated $1 for Leaf's own model calls.
