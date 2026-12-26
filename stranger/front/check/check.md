The mend works: with `eaf1b19e`, "Leaf paused" went 3 to 5 s after "go ahead" in all four homes where Bun came late, and never came back.

| | A, default | B, default | C, default | D, manual | `main` (`309daa18`), default |
|---|---|---|---|---|---|
| Plugin from | local clone | local clone | GitHub branch | local clone | local clone |
| "Leaf paused" gone after "go ahead" | 5 s | 4 s | 3 s | 5 s | never |
| Page, on opening and once Claude's turn ended | Claude awaits | Claude awaits | Claude awaits | Claude awaits | **Away** |
| Comment and pick wake idle Claude | both under 1 s | both under 1 s | both under 1 s | both under 1 s | both under 1 s |
| How Claude gets them | by themselves | by themselves | by themselves | by themselves | `leaf wait`, twice |
| "hook failed" lines | 0 | 0 | 0 | 0 | 1 |
| "Leaf needs bun" message | once | once | once | once | once, plus the red copy |

- **Manual mode (D):** 10 approvals before the page and 6 after it, 1 to answer the comment and 5 to build the pick. None was for `leaf wait`. I didn't run `main` in manual mode, so the approvals saved aren't measured.
- **The red line** on `main` read "UserPromptSubmit hook failed / Leaf needs bun, which isn't in ~/.bun/bin or on the PATH your agent started with. This installs it in ~/.bun/bin: curl -fsSL https://bun.sh/install | bash". There was no "Stop hook failed" this time, because Claude asked its question inside the turn, so none ended before Bun came.
- **Bun never arrives (a sixth home, on the branch):** three unrelated questions, all answered normally. Leaf gave its "needs bun" message once, on installing the plugin, and no "hook failed" line. The yellow "Leaf paused · Run /reload-plugins to retry." stayed throughout. That advice can't help until Bun is there, and only the dim message above it says so.
- **Small, still there:** in A and B the terminal's Leaf line said "Away" for about 1 s at each of the 4 wakes, while the page said "Working". My session on `1469adb6` showed it too, so it isn't from this mend. I'd guess the line is read between the watch ending and the turn being recorded.

**How the homes differ from a user's:** given a folder, Claude Code 2.1.358 fills its plugin cache but ran the skill and `leaf` from the folder itself. So I added C, installed from the branch on GitHub, which ran from the cache. Every installed copy of the branch holds `unpause`. I watched the terminals once a second and stopped the build in C and on `main` to save money. The longest idle stretch after the mend was about 90 s.

Pictures: `1-mended-terminal.jpg` (C), `2-mended-page.jpg` (D), `3-main-terminal.jpg`, `4-main-page.jpg`, `5-no-bun-terminal.jpg`. About $5 at list prices, scaled from my token counts by one session's `/cost`.
