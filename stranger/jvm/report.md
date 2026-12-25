**Can `main` be launched? Not answered yet: no stranger's Claude session has run.** Without
a model, `main` at `7442a09e` installs, says what it lacks, starts and serves a page.

This is an interim report, not the run that was asked for. The stranger's Claude Code
stopped at its sign-in screen in the home made for them, so nobody has asked it for a page.
There are no approvals, no minutes to a first page or answer, no second home, no return
after 40 minutes and no comparison with the older commit.

What follows was typed by hand in a shell, once, in one fresh home (jsemver, Maven, 7,900
lines of Java), with neither Bun nor `uv` on `PATH`. The page was written by hand too.

| Step | What happened | Picture |
| --- | --- | --- |
| `claude plugin install leaf --marketplace max-sixty/leaf` | 5 s. Doesn't mention Bun. Ends "1 userConfig option not yet set — run /plugin configure leaf@leaf" | `n1-install.jpg` |
| Any `leaf` command without Bun | Exit 127, with the words below | `n2-nobun.jpg` |
| Bun 1.5.0 put in `~/.bun/bin` | The next `leaf` command worked in the same shell, with `PATH` unchanged | |
| Page checked and served | Served on loopback. The check drew nothing, as this home has no working browser, and said so | |
| Pick an option, comment on a sentence | Both on the page and in its log; the comment is marked "No agent" | `n7-sent.jpg` |
| Comment with the server stopped | Marked "Not sent yet" | `n8-stopped.jpg` |
| Server started again | That comment reached the log about 2 s later, with no reload | `n9-back.jpg` |
| Update, uninstall, remove marketplace | "Already at the latest version", then both removals succeed | `n10-remove.jpg` |

The words without Bun, in full: "Leaf needs bun, which isn't in ~/.bun/bin or on the PATH
your agent started with. This installs it in ~/.bun/bin: curl -fsSL
https://bun.sh/install | bash". A person could mend it from those words alone.

Left after removal: the plugin's copy under `~/.claude/plugins/cache` (77 MB), whose `leaf`
still ran seconds later; `~/.local/state/leaf`; the page's folder; Bun; and the page's
server, which kept running because it had been started as persistent. Whether Claude Code
clears its cache later wasn't watched.

Worth watching in the real run: the install line about an unset option, since it reads like
an unfinished step and says neither what the option is nor that it can wait.

How this differs from a person's machine: it runs as root behind a proxy; bun.sh is refused,
so Bun came from its GitHub release; a stand-in for `xdg-open` only notes the address; and
the browser is headless Chromium at 1440 by 900 with `navigator.webdriver` false.
