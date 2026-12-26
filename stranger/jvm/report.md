**Can `main` be launched? Yes.** A stranger reached a working page in both homes and no word or answer was lost. I'd mend one thing first: Leaf goes on saying it's paused after Claude has installed Bun.

What they take from the README: "Leaf is a Claude Code plugin that puts Claude's plans and choices on a web page. I comment on a sentence there and Claude changes the page." They expect one line to install it, one sentence to ask, and a page.

| | Home 1 | Home 2 |
| --- | --- | --- |
| Project | jsemver, Maven, 7,900 lines | zt-exec, Gradle, 8,300 lines |
| Commit installed | `7442a09e`, updated to `309daa18` | `7442a09e` |
| Permission mode | auto, now Claude Code's own default | manual |
| Who dealt with Bun | the person, at once | Claude, after they had asked for the page |
| First command to page | 2.7 min | 4.5 min |
| First command to first answer | 4.0 min (3.2 without my pause) | 5.7 min |
| Approvals before the page | 2, both at the install | 2 at the install and 12 more, 2 of them this machine's fault |
| Approvals from the page to the first answer | 0 | 4 |
| Sent, and handed to Claude | 5 of 5 | 3 of 3 |

**Missing Bun.** They're told within a second or two of "✓ Installed leaf. Plugin is now active.": "leaf: the pages follower exited with code 127: Leaf needs bun, which isn't in ~/.bun/bin or on the PATH your agent started with. This installs it in ~/.bun/bin: curl -fsSL https://bun.sh/install | bash", then "Leaf paused · Run /reload-plugins to retry." (`a4-installed`). Those words are enough to mend it. If they ask for a page regardless, Claude explains and installs Bun (1 of 4) or gives its three suggestions in chat and asks first (3 of 4).

**Faults, in the order they'd meet them**
1. *"Leaf paused" stays up, and the page opens saying "Away", after Claude installs Bun* (`f1-leaf-paused`, `f1-page-away`). They'd think it's broken, though comments are still answered, in 7 to 54 s (its commit says 15 to 60). 4 of 4 homes; 0 of 1 where the person ran `/reload-plugins`. Not new: `1469adb6` stayed paused too (1 of 1). Cause: one failed launch pauses the module until `/reload-plugins`, and its note is one "the model doesn't read" (`hooks/claude-code.ts:410-421`, `946-949`), so Claude can't pass it on. **Mend before launch**: it meets everyone who skips the Bun line.
2. *In manual mode, Leaf's own commands keep asking.* 12, 5 and 9 approvals before the page in 3 homes, the last two with Bun already there. The skill allows bare `leaf …` commands, but Claude joins them to others or uses the full path. They couldn't judge `leaf wait` (`a-wait-approval`) or `delivery ack`, and one request ran to 360 lines, where they'd switch to auto. Not tried on `1469adb6`, whose skill has the same instruction. Can wait, since auto is the default.
3. *A comment written offline turns from "39m ago" to "just now" when it arrives* (`f2-offline-39m`, `f2-back-just-now`). 3 of 3. Not new: the same on `1469adb6` (1 of 1). Cause: the server stamps its own time on arrival (`server/records/admission.ts:810` at `309daa18`). Can wait.

`origin/main` had mended neither 1 nor 3 when I last looked, just after 00:00 UTC.

**Waits over 10 seconds.** Asking to page, 1.7 min in home 1, with Claude saying what it was doing. Comment to answer, 25 s in home 1, with "On it" on the page in about 2 s; 54 s in home 2, four approvals included. Pick to finished fix, 1 min and 3.4 min.

**Leave alone.** The page itself: selecting text offers a comment box, and picks show at once. A comment sent while Claude works. "Page offline — ask Claude for it" and "Not sent yet" after quitting. Coming back 39 minutes later with "I had a page open about the pre-release fix, can you bring it back?": the page returned in the same tab in about 10 s and the waiting comment was acted on. Updating from `/plugin` with the page open (`u-updated`), then a comment answered.

**Left after Uninstall:** no process. `~/.bun` (166 MB); both versions of Leaf in Claude Code's plugin cache; the marketplace entry and its clone; `~/.local/state/leaf` (1.2 MB, with the page and its key); Bun's lines in `~/.bashrc`. The README has no removal steps. "How it works" does, but they'd have to open it first.

**Worth knowing.** The page can show a line in Claude's name before Claude has the comment: "Adding a changelog line…" came 14 s early. It's a separate short model call and came true each time, so I haven't counted it as a fault. `1469adb6` already needed Bun as well as `uv`.

**How this differs from a real machine.** It ran as root behind a proxy. bun.sh is refused, so Bun 1.5.0 came from its GitHub release, copied by hand in homes 1 and 2; in the repeats a stand-in for the installer's address did it. Add the real download to the times. Claude Code couldn't launch a browser, so its layout check never ran. leaf.page is refused, so I read `docs/how-it-works.html` instead. The repeats got `7442a09e`, `3480ee4a` or `309daa18`, as `main` moved.

**Not tested.** Bun's real installer, macOS, a page opening by itself, the layout check, a third person's network. No session published to claude.ai. The sessions used about $9 at my estimate of list prices.
