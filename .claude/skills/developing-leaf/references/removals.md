# Regular maintenance and removals

Whenever a survey, review, or nightly sweep reads a file, look for code that makes Leaf
harder to develop than it is worth:

- **A mechanism users wouldn't miss.** Ask who would notice if the mechanism were deleted
  and how much it slows nearby changes.
  - **Core code** (browser runtime, server, or shared contracts) affects every nearby
    change and must clear a much higher bar. Warning signs: a special case for one widget
    or gesture spread across multiple owners (for example, holding the page still during a
    gesture or carrying browser state to a replacement node); a public API called only by
    tests or a single example; or a mechanism that `git log --follow` shows has been
    patched repeatedly (without `--follow`, git stops at a file's last rename).
  - **Isolated modules** (a package, a widget, or a `leaf-dev` command) cost little
    outside their own files; remove one only when it is both large and unused.
  - **What to preserve vs. what can change.** Keep every guarantee in `SOUL.md` and every
    feature (root `AGENTS.md`, "Taking a feature away"). A small difference in look,
    first paint, or motion is an acceptable trade for simpler code, as long as the
    removal shows that difference.
  - **Proposing feature removals.** Removing a feature requires the maintainer's approval
    (root `AGENTS.md`, "The maintainer decides"). Include what users lose and what code
    it deletes ("Measure a removal", below). Because the maintainer builds features ahead
    of use, low usage on local pages doesn't prove a feature is unused — base the proposal
    on testing the feature directly, such as honestly trying to place it in an example.
- **Code that chooses for the agent.** Look for code that settles a choice or guesses
  state that belongs to the agent: code that refuses or warns on legitimate input,
  overrides what the agent wrote, infers work or meaning from indirect signals instead
  of declarations, or enforces a cutoff. Judge each case by `skills/leaf/SOUL.md`, "Let
  the agent decide", whoever asked for it. Because only a refusal prints a finding the
  agent reads, spot the others by comparing what the page or state shows with what the
  agent's write declared.
- **Several implementations of one capability.** Consolidate them into one, and move
  every caller to it (root `AGENTS.md`, "Fix the underlying issue"). Other copies seldom
  sit beside the file you're reading, so search for them as root `AGENTS.md`'s **What it
  repeats** says.
- **A mechanism a dependency or the platform already provides.** Delegate it (root
  `AGENTS.md`, "Use dependencies").
- **What the package interface could lose.** Inspect the canonical contract files
  (`browser/runtime/widget-api.ts`, `browser/runtime/effect-widget.ts`,
  `browser/runtime/threads.ts`, `browser/runtime/kernel-registry.json`,
  `browser/styles/tokens.css`, `browser/registry.json`, `server/source/registry.ts`) and
  their callers. Look for a function called by only one bundled widget, a key set by only
  one declaration, a styling name read by only one sheet, a name that duplicates HTML or
  another name, or a rule that every widget with some need has to repeat. When moving the
  behavior into Leaf — or moving the code into the library or widget — leaves authors less
  to learn and follow, make the move and remove the name or rule (`packages/AGENTS.md`, "A
  widget's need of Leaf").

## Measure a removal

Measure a removal or consolidation by making the change in a scratch worktree: `git diff
--numstat` gives what it deletes, and a probe or capture of the affected journey shows
what users lose. An estimate read off the code overstates the saving.

`uv run leaf-dev logs usage` counts what pages on this machine used: each widget,
package, command, and `leaf` command. Because it records only the people and agents who
worked here, an unused feature is a candidate to test (for example, by trying to place it
in a catalog example); the count alone doesn't decide a removal.
