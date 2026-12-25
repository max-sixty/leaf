**Yes, `main` can be launched**: a stranger has a working page about two minutes after the first command, and nothing they wrote was lost. Mend faults 1 and 2 first: both tell someone who has just installed Leaf that it is broken when it works.

| | Home 1: auto mode, how Claude Code 2.1.358 starts | Home 2: manual mode |
|---|---|---|
| Commit installed | 7442a09e | 7442a09e |
| Working page | yes | yes |
| First command to the page's link | 1 min 53 s | 2 min 54 s, about 70 s of it spent at approvals |
| First command to Claude's first answer there | 2 min 40 s | 3 min 53 s |
| Approvals before the page / before the first answer | 2 / 2, both Claude Code's own for any plugin | 10 / 12, those 2 included |
| Lost | nothing | nothing |

After the README they'd say: "Leaf makes my agent write its plans and reviews as a web page on my machine instead of terminal text. I comment on a sentence or pick an option there, and the agent does the work." That is what they got. The projects were files-to-prompt and strip-tags.

**Without Bun**, the terminal says at once: "leaf: the pages follower exited with code 127: Leaf needs bun, which isn't in ~/.bun/bin or on the PATH your agent started with. This installs it in ~/.bun/bin: curl -fsSL https://bun.sh/install | bash", and below it "Leaf paused · Run /reload-plugins to retry." Those words are enough to mend it. Asked for a page anyway, Claude gives its three suggestions in the chat, says Leaf needs Bun and offers to install it. The install screen itself never mentions Bun.

**Faults, in the order they'd meet them.** None is mended on `main` at 309daa1. "Older" means 1469adb6, before the move, does it too. Causes are in the `fault:` commits.
1. **Mend before launch. New.** After Bun is installed and plugins are reloaded, the next question brings up "Stop hook failed / Leaf needs bun…" in red. They'd think the install failed and do it again. 5 of 5 homes that asked something before installing Bun, 0 of 1 that installed it first, 0 of 3 on the old `main`. `f1-stale.jpg`
2. **Mend before launch, with 1. The old `main` has the same words; I didn't play them there.** Without `/reload-plugins`, "Leaf paused" stays up all session while the page, picks and comments work. They'd think their comments go nowhere. 2 of 2 homes. `e6-paused.jpg`
3. **Can wait. Older, from reading the code.** In manual mode they approve scripts of up to 100 lines that they can't judge: 15 approvals in the whole job, besides the plugin's 2. "A ~ in a variable's value can't be checked" came up in 3 of 3 homes. They'd press Yes without reading, or switch to auto mode. `k5-approval.jpg`
4. **Soon after launch. Older.** A thread on a whole section lies over the next section's text while the right margin is empty. They'd close it to read. One page of two, every time I opened it there, and again from the same file on old and new `main`. In two other homes a thread covered only a few letters or a radio circle at the text's edge. `k12-done.jpg`, `lab-old.jpg`
5. **Can wait. Older.** A comment written while Claude was closed is dated when it arrived: one 40 minutes old said "just now". 3 of 3. `d2-back.jpg`
6. **Leave.** A grey line in Claude's name says what it will do about a second after a comment, before Claude has read it. Right 4 of 4 times now; wrong once on the old `main`.

**Comments and picks, checked against the page and what Claude was handed.** All matched and were acted on:
- Home 1: "Does pathspec pull in anything else? I do not want a big dependency for this."; the `.gitignore` pick; "Say this in the README too, in one sentence."; "Do this one as well, please." (written offline); "Good. Leave the Click test alone."
- Home 2: "Is that also true inside a pre block?"; pick 1; "Keep the diff small, please. No refactoring." (Claude redid work to honour it). The picks and comments in two repeat homes matched too.
- Kept on the page, not delivered: home 2's offline pick and "Only in attributes. Leave the text alone." After the tab was closed and reopened they were marked "Not sent", with the words there to send again (`m4-return.jpg`). Home 1's "One more thing: bump the version." was written after Leaf was removed, and stayed "Not sent yet".

**Good enough to leave alone:** answers in 12 to 18 s where nothing needs approval; a pick to a tested change in 3 min; the open tab coming back to life in a new session, with the offline comment delivered by itself; "Waiting for you in Claude" on the page during an approval; updating (`claude plugin update leaf@leaf`, then `/reload-plugins`), which worked first time with the page still up (`g3-after.jpg`).

**Removing:** `/plugin marketplace remove leaf` worked, and no process was left. Left on disk: `~/.claude/plugins/cache/leaf` (184 MB, two versions), `~/.local/state/leaf` (1.6 MB: pages, key, records) and Bun. How it works tells them to delete the first two by hand. The README gives Claude Code users no update or remove command, only that page, and still says "Early days, not yet officially launched".

**Unlike a real machine:** root, in separate homes; no desktop, so I opened the links by hand in headless Chromium at 1440 by 900; bun.sh is refused, so Bun 1.5.0 came from its GitHub release; leaf.page is refused, so I read its pages under `docs/`; Claude Code was already signed in. I threw away one first start, because this machine's own Bun was on its PATH.
**Not tested:** leaf.page, Bun's own installer, a browser opening by itself, macOS, WSL, Codex, Antigravity.
**The maintainer may reverse:** playing home 1 in auto mode because it is the default, and calling fault 1 worth mending first though it costs only confidence. The sessions cost about $9 to $11 at list prices. Nothing was published on claude.ai.
