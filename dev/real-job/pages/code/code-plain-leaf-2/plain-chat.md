### Person, 0 s after the request

How does zoxide decide which directory I meant? I'm about to change the ranking, so I need to know where everything happens. Make it an HTML page I can open in my browser.

### Agent, 53 s after the request

The build and tests pass. Before writing the page, I'll check the less obvious behaviours against the real binary.

### Agent, 93 s after the request

The build did rewrite three generated completion files, because `build.rs` does that on every build. I'll include that in my summary. Now I'll write the page.

### Agent, 147 s after the request

The page reads well in light and dark. One flaw: paths in the tables break mid-word, so I'll stop those from wrapping.

### Agent, 157 s after the request

I've written the page as one self-contained file. Open `~/A/work/zoxide-ranking.html` in your browser.

**How it decides:** zoxide sorts every directory it knows by score, then takes the first one that passes its filters: keywords match, not excluded, exists on disk, and isn't where you already are. The score is a stored visit count (`rank`) times 4, 2, 0.5 or 0.25, depending on how recent your last visit was.

**Your keywords only filter; they never affect the order.** `z foo` can pick `foobar` over an exact `foo`. So the size of your change depends on what you want:
- **Different recency weights:** edit one function, `Dir::score` (`src/db/dir.rs:21`).
- **Better matches ranked higher:** this is a bigger change, because sorting happens before the keywords are looked at (`src/db/stream.rs:11`).

The page also covers everywhere `rank` changes, a worked example, and what to edit for four kinds of ranking change.

Before you start:
- **No test covers the score formula, sort order or aging** (the step that shrinks ranks and drops low ones). A ranking mistake would still pass, so add tests for the current behaviour first.
- **Aging deletes entries with a rank below 1.** That can include a directory you've only just visited, and it matters if you change how much each visit counts.
- **`zi` relies on the score being exactly six characters wide** (`src/cmd/query.rs:60`).

I built zoxide and checked the worked example and most of the less obvious behaviours against the real program. I only read the code for `zi` and the shell integrations. All 18 existing tests pass.

**The build changed three of your files:** `build.rs` regenerates shell completions, and it rewrote `zoxide.bash`, `zoxide.fish` and `zoxide.nu` in `contrib/completions/`. Any `cargo build` here would do the same. This folder isn't a git repository, so I can't show you what changed or restore the old versions. If you have another copy, compare those three before committing.
