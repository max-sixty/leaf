# Regular maintenance and removals

Whenever a survey, a review or the nightly sweep reads a file, look for code that makes
Leaf harder to develop than it is worth:

- **A mechanism users wouldn't miss.** Ask who would notice it gone and what it costs
  the changes around it. Code woven into the core runtime, the server or a shared
  contract costs every nearby change, so it must clear a much higher bar. Signs that
  such code doesn't clear it: a special case for one widget or gesture spread across
  several owners, such as code that holds the page still during the gesture or carries
  browser state to a replacement node; a public API whose only callers are tests or a
  single example; a mechanism that `git log --follow` shows was patched again and again
  (without `--follow`, a file's history stops at its last move). Code in its own module,
  such as a package, a widget or a `leaf-dev` command, costs little beyond its own
  files; remove it only when it is large and unused. Keep what `SOUL.md` guarantees, and
  each feature: something a user can do on a page, or a page or widget an author can
  build, by whatever route. A name of the package interface is not one. Nor is how a
  thing looks, when it first paints or exactly how it moves: a small difference in one
  of them is a price a removal may pay, and the removal shows it. Taking a feature away
  is the maintainer's call (root `AGENTS.md`, "The maintainer decides"), so propose the
  removal with what users lose and what it deletes, measured below. The maintainer
  builds features ahead of their use, so little use on the maintainer's own pages
  doesn't show that a feature is unused: rest the proposal on a test of the feature
  itself, such as an honest attempt to place it in an example.
- **Code that chooses for the agent.** Code can settle a choice the agent could make by
  refusing it, by overriding what the agent wrote, by reading a meaning off the form of
  the agent's act rather than its declaration, or by binding the agent to a cutoff. Each
  stays or goes by root `AGENTS.md`, "Leaf's role", whoever asked for it. Only a
  refusal prints a finding the agent reads, so find the others by comparing what the
  page draws with what the agent's write declared.
- **Several implementations of one capability.** Consolidate them into one, and move
  every caller to it (root `AGENTS.md`, "Fix the underlying issue"). The other copies
  seldom sit beside the file you're reading, so search for them as root `AGENTS.md`'s
  **What it repeats** says.
- **A mechanism a dependency or the platform already provides.** Delegate it (root
  `AGENTS.md`, "Use dependencies").
- **What the package interface could lose.** Inspect the canonical contract files
  (`browser/runtime/widget-api.ts`, `browser/runtime/effect-widget.ts`,
  `browser/runtime/threads.ts`, `browser/runtime/kernel-registry.json`,
  `browser/styles/tokens.css`, `browser/registry.json`, `src/leaf/base/schema.py`) and
  their callers. Look at a function one bundled widget calls, a key one declaration
  sets, a styling name one sheet reads, a name that says what HTML or another name
  already says, and a rule that every widget with some need follows. Where moving the
  promise into Leaf, or the code into the library or the widget, leaves authors less to
  learn and follow, make the move and remove the name or the rule (`packages/AGENTS.md`,
  "A widget's need of Leaf").

## Measure a removal

Measure a removal or consolidation by making the change in a scratch worktree: `git diff
--numstat` gives what it deletes, and a probe or capture of the affected journey shows
what users lose. A count read off the code overstates the saving.

`uv run leaf-dev logs usage` counts what the pages on this machine used: each widget,
package, command and `leaf` command. It records the people and agents who worked here,
so a feature nothing used is a candidate to test, as by giving it a place in a catalog
example, and the count alone decides no removal.
