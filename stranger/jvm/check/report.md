**Add the second mend.** On `main`, "Leaf paused" still stands beside a finished, working page until the person next writes something, whenever Claude installs Bun and opens the page in one turn. On the branch it's gone before the page opens.

Seven fresh homes, 26 December, 00:51 to 01:04 UTC: Claude Code 2.1.358, Opus 5.6, auto mode, no Bun at the start. `/reload-plugins` was never typed. All three `main` commits hold `8fb27ef27a`.

| Home | Commit | Page opens, after asking | Turn ends, after the page | "Leaf paused" beside the page | Page says of Claude: as it opens / at 30 s / turn over | Comments reach Claude | Red "hook failed" lines | "Leaf needs bun" shown |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `main` 1 | `370fbbca` | 3 min 12 s | 10 s | **77 s, until I commented** | Working / **Away** / **Away** | 1 s | 1 | 2 |
| `main` 2 | `370fbbca` | 2 min 45 s | 5 s | **7 s, until my comment arrived** | Working / Working on it / Claude awaits | 4 s (sent mid-turn), under 1 s | 1 | 2 |
| branch 1 | `cdc43e46` | 3 min 38 s | 5 s | 0; gone 2 min 36 s before | Working / Claude awaits / Claude awaits | 1 s, and 7 s in a later turn | 0 | 1 |
| branch 2 | `cdc43e46` | 2 min 35 s | 4 s | 0; gone 81 s before | Working / Working on it / Claude awaits | 1 s, under 1 s | 0 | 1 |
| `main`, person installs Bun | `1ebda0a5` | 2 min 1 s after "go ahead" | 7 s | 0; gone 1 s after "go ahead" | Working / Working on it / Claude awaits | 2 s, 1 s | 2 | 3 |
| `main`, no Bun, 3 questions | `1ebda0a5` | | | stays | | | **5** | 6 |
| branch, no Bun, 3 questions | `cdc43e46` | | | stays | | | **0** | 1 |

- **Comments:** every one arrived by itself, and Claude never ran `leaf wait`. "Leaf paused" was gone after the first in both `main` homes. Only `main` 2's first and branch 1's second were sent while Claude worked; two others landed 2 and 4 s after the turn ended.
- **Red lines:** "UserPromptSubmit hook failed" or "Stop hook failed", each followed by "Leaf needs bun, which isn't in ~/.bun/bin or on the PATH your agent started with. This installs it in ~/.bun/bin: curl -fsSL https://bun.sh/install | bash". The dim line at install says it too.
- **What a newcomer would think, where the two differ.** *First prompt:* `main` shows a red failure for something they've just asked Claude to install; the branch shows none. *Page up, turn over* (`main-page-up.jpg`): `main` says "Leaf paused · Tries again at your next message or /reload-plugins.", so they'd think the page is dead and that they must do something first, though a comment would work. The branch shows the page's title, its open questions and a link there. On a wide window the page's "Away" is only a brown leaf until they point at it. *Bun never arrives:* `main` puts red lines around every unrelated answer, and they'd likely uninstall Leaf; the branch says it once and keeps the yellow line.
- **No difference** once the person has written again, or when they install Bun themselves.
- **One limit of the branch:** `leaf package list` and `leaf page list` worked but didn't end the pause; `leaf page init` did, in both homes. Nobody would notice, since every page starts with it.
- **Not checked:** a comment early in a long turn on `main` while paused, the real Bun installer, macOS. Claude Code put the sessions at $8.31, just over the $8.
