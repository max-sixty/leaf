# leaf

@skills/leaf/SOUL.md

`SOUL.md`, above, states Leaf's immovable principles: what a person using a Leaf page
and an agent writing one can count on. Breaking a guarantee it states, such as by losing
the user's selection or typed words, is a defect to fix, even if you list it as a call
the maintainer may reverse. The sections from here to "Repository map" are the
principles Leaf is built by.

Every instruction besides `SOUL.md`, in this file and in each area's `AGENTS.md`, is
guidance. When two rules conflict, or a simpler design would serve `SOUL.md` as well as
the rule does, weigh what each gives the user against how much harder it makes later
changes, and take the better. Do the same where no rule covers the case. If you depart
from a rule, rewrite it, or propose the new words where it is one of these principles.
Say what a user will see differently, with a picture where the difference shows.

## Leaf's role

Core owns shared state, event, and lifecycle guarantees; packages own domain behavior
and widget presentation. Judge a simplification by the mechanisms it removes and by
which combinations of packages it still allows, including packages Leaf doesn't ship.

An agent that writes a page, sets its data or changes Leaf reads what failed and tries
again. So let the parser or check that the agent already runs report the failure. Add or
keep code to prevent a failure only where it would otherwise pass silently into
something the user relies on, such as an admitted event or a stored decision.

## Stage

Leaf has no users, deployment, database or persisted state that constrains new code.
Prefer the simpler interface even when it is incompatible, and spend no code or test
complexity on compatibility with earlier runtimes. Moving
`worker/src/store-format.json`, changing an unversioned record's shape or, before 1.0,
moving `$events.protocol` is routine, so it is no reason to leave work out, defer it, or
batch it with other changes. Claims, logs and pages that earlier runtimes wrote are
disposable, and so are old records in the state home, which every worktree and session
on the machine shares: regenerate or delete them. Add no migration, compatibility shim,
validator for old records, fallback read or promise to remove any of these later, and
leave old state and recovery instructions out of the handoff. Renewal's refusal of a
page whose log holds an unknown event kind, lacks a named revision's files, or holds an
unreadable `drafts.json` is the one check of old records
(`server/source/layer-registry.md`, "Page protocol").

Tests should protect behavior a user depends on. Rewriting or deleting a test is
ordinary: check which behavior its assertion protects, change the test where doing
so makes a better app, and say in the commit which behavior changed.

Written contracts describe the current code and promise no compatibility. Every
consumer of them is in this tree, so when a different contract would make the code
simpler, change the contract and every consumer together, prose included. A change
that keeps every guarantee needs no edit to contract prose, which states the
guarantees rather than how the code meets them; an edit for clarity is still
welcome.

Coherent new features can be tried before every product detail is settled, as long
as any architectural problem they leave stays easy to fix.

## Current focus

Put first the work that makes Leaf's core better and simpler, or makes widgets and
packages easier to write. Small refinements to existing widgets matter less. A change
that needs a complication in the core is unlikely to land unless the case can be used to
make the core better.

## The maintainer decides

Make the improvements that the repository's goals and code already justify, and decide
what its guidance settles, without waiting for the maintainer. Say what you decided, and
cite the passage that settled it if there was one, so they can reverse it. Ask them only
about the changes listed below, or where a choice depends on a purpose the code can't
tell you.

A listed change waits for the maintainer's approval unless its entry says otherwise. A
request from them that named the change counts as approval. Meanwhile, land the rest of
the work where it stands alone, as a new control can land without its keyboard shortcut.

When a choice will come up again, propose a rule that would decide every such case, and
say what adopting it would change.

- **What Leaf is for**, and any change to `SOUL.md` or these principles.
- **A requirement that keeps code complicated.** When a guarantee, one of these
  principles, a feature or an earlier choice is what keeps code complicated, relaxing it
  (`SOUL.md`, "Keep Leaf's code plain") is the maintainer's choice. Tell them which it
  is, what keeping it costs in code, and what the user would see if Leaf relaxed it. The
  usual signs are a change that keeps working around the requirement, or one that costs
  far more code than the maintainer expected. If the requirement conflicts with a goal
  they set, also say what relaxing the goal would save and change. Keep the requirement
  until they decide.
- **Taking a feature away.** A feature is something a user can do on a page, or a page
  or widget an author can build, by whatever route. A name in the package interface, an
  exact look and how a widget first paints aren't features.
  `.claude/skills/developing-leaf/references/removals.md` says what a proposal to remove
  one must show.
- **Lifting a restriction.** When a restriction Leaf imposes, such as a content security
  policy or a validator's refusal, blocks a feature, don't drop the feature or quietly
  work around the restriction. Say what it blocks, what it protects and what lifting it
  would cost.
- **An open visual or interaction design.** Show the candidates side by side and let the
  maintainer pick one (`/developing-leaf`, "Explore an open design"). Beside each
  picture, say what the candidate costs in code, since a pick made on looks alone can
  commit Leaf to complicated code.
- **Changing core UX.** Core UX is how the user does a task on every page, such as
  commenting, replying or moving through the page, and the keyboard shortcuts of Leaf's
  runtime and bundled packages. A smaller change within one of these tasks, such as what
  one press of Escape closes, is yours to weigh.
- **Growing the package interface**, which includes making an existing part of it more
  complicated, as an option on an API does. A new interface kind (`packages/AGENTS.md`,
  "Interface kinds"), Leaf element, public module or data contract needs the maintainer.
  For other growth, an independent reviewer (Tend on a pull request) can approve the
  addition if nothing smaller works. The commit names the addition and says why.
  Shrinking or clarifying the interface, renaming part of it, or adding a sibling to an
  existing family, such as a theme token, is yours to weigh.
- **Complicating the core**: adding a mechanism to the browser runtime or the server
  that later changes there must account for, such as state several modules read, a
  special case handled in several of them, a queue with its own ordering rules, or a
  parent/child or sibling relationship between pages. A fix within the code's existing
  design, or a change that leaves the core simpler, is yours to weigh.
- **Adding a version number.** A new versioned record, schema version or version space
  needs the maintainer. Leaf has two: `$events.protocol`, for what a page saves, and
  `worker/src/store-format.json`, for `leaf.page`'s SQLite tables.
  Moving one of them when its contract requires it needs no approval, except raising
  `$events.protocol`'s major version, which needs the maintainer.

## Responsiveness

When the user acts, draw every result that follows from the act alone, such as a posted
message, a widget's new state, whether its own question is answered, or a resolved
thread. Draw it in the task that handles the act, before the next frame. A disabled
control, a spinner or a delivery status is not that result. Facts that depend on the
rest of the log, such as whose turn a thread is, come from the server and show within
100 ms, even on the largest page. Never predict them in the browser. Make the server
faster instead.

The work Leaf does for one input depends on what changed and what the window shows, not
on page size or session length. The time to load a page, and to compute its current
state from its markup and log, grows no faster than `n log n` in page size `n`.
Admitting an event on the server may take longer as the log grows. `leaf-dev bench`
reports growth for a person to judge, and no test passes or fails on a timing.

Before landing a change to the work the browser runtime does for an input or a load, run
`leaf-dev bench` on the base and on the change, and fix a measurement that is newly over
its limit or whose order of growth rose. `browser/runtime/AGENTS.md` sets the runtime's
targets for one keystroke and one wheel step.

## Pages across Leaf updates

A page saves its authored content, its log, its unsent words and its package selection;
the serving Leaf supplies the runtime, state, composed layer and rendering.
`$events.protocol` is the semantic version of what a page saves. A Leaf promises to open
every page of its own major version up to its own minor, or before 1.0 only its own
number's. So from 1.0 a saved name, such as a widget's verb, stays, and a change adds
beside it. The build refuses too low a move, but can't see a saved value take a new
meaning, which is major (`server/source/layer-registry.md`, "Page protocol").

## Fix the underlying issue

One owner defines each shared concept, in a contract that covers every use, and each
capability has one API. Each consumer selects and transforms the API's data itself. That
several consumers need the same transformation is no reason for another API. Extend the
API where it falls short of its own job. Add another only for a capability or guarantee
that composing the existing one can't provide.

In every change and review, ask whether the problem is a symptom of a deeper one, such
as a missing primitive, a misplaced boundary or an unstated rule several packages share.
Trace the cause upward, layer by layer, until you reach a layer that is correct as
designed, and fix the layer just below it. A second special case, a caller repeating its
callee's rule, or a flag passed down a stack to reach one use suggests that the fault is
higher up.

If every layer works as designed, judge the design. If the outcome breaks a guarantee in
`SOUL.md`, fix the design. Otherwise keep the outcome and say why, or change the design
and judge the new one on every case it governs.

Don't fit a rule or a value to the cases at hand, such as a list of tags, one widget's
name, or a size tuned to one page. It improves every case it was fitted to, so a survey
of those cases can't show its cost, and every later change has to account for it. Where
some cases do need different treatment, give a reason that would hold for a new case
too: why they need it, or why this value is right for them. Where an exception already
stands, replace it with the rule the behavior calls for, or remove it.

Where a simple change ends the defect, make it, and don't add an optimization for a cost
nobody has measured. If this change can't make the underlying fix, propose it. A patch
over the symptom that leaves the code harder to maintain, or the underlying fix harder
to make, doesn't go in, even with that fix filed, because the next change has to undo
the patch first.

## Use dependencies

For an established capability, use a maintained dependency, the platform or the standard
library, in prototypes too. Implement a mechanism yourself only when no existing one
meets a concrete requirement. A control's look starts from an established UI library's
design, drawn in Leaf's tokens. Design Leaf's own only where that fails a requirement
such as legibility. Build browser dependencies in Leaf's build pipeline and ship the
built assets.

## Repository map

The repository root is the plugin root harnesses install: `bin/leaf` is its launcher,
`hooks/` registers `leaf hook` per harness, `sidecars/` holds Antigravity's Desktop
sidecar, and `skills/leaf/` is the shipped skill for page/package authors.
`.claude/skills/developing-leaf/` is the maintainer workflow (load `/developing-leaf`
for any work on Leaf itself). Read an area's `AGENTS.md` before changing or reviewing
it: `server/`, `browser/`, `browser/runtime/`, `browser/runtime/dom/keyboard/`,
`packages/`, `tests/`, `examples/`, `dev/` (including `evals/`), `dev/in_page/`
(including `tests/in_page/`), `build/` (plus `worker/README.md` for `leaf.page`).

`libraries/` holds the packages Leaf publishes to npm for apps that have no Leaf in them.

The README and the home page (`docs/index.html`) present Leaf in a simple frame: what it
is, something to look at, and how to install it. Leaving a fact out of them needs no
reason. The table of guides in `docs/internals.html` (`#topic-map`) says what each of
the other guides is for.
`docs/` holds the site's Leaf pages (figures there must be reproducible from the tree).
`notes/` holds research, and plans for designs under way. Open work, parked designs
included, lives in GitHub issues. Keep tool config under `.config/` unless a tool
requires a root file. Commit no binary or large file apart from generated `vendor/`
bundles and `browser/types/public/` declarations; publish images to
`max-sixty/leaf-assets` as part of the change, without separate approval
(`dev/ts/lib/leaf-assets.ts`).

### Where instructions live

Each instruction has one home, at the lowest level that every agent who needs it reads.
Skills often don't reach subagents or Tend, so an instruction whose loss would break
something goes in an `AGENTS.md`: this file where it holds for the whole repository, or
an area's where most changes there must weigh it, since every session in the area reads
that file whole. A task's procedure, whose loss only slows the task, goes in
`/developing-leaf`. An instruction that only some changes need goes where those changes
will meet it. A trap, such as an engine behavior that makes a style rule costly, is
explained in the comment of the check that refuses it or the header of the module that
avoids it; the area's `AGENTS.md` names only the goal it breaks and that check. No other
file repeats the rules of this `AGENTS.md` or sends its reader back to them, though one
may point to a detail here.

Where a reader needs one, a module's header holds a high-level spec: what the module is
for, the decisions that shape it, and what other code may rely on. `server/AGENTS.md` lists
the references that hold the boundaries modules share. Other comments are few, since the code, its names and
its tests say how it works, and the commit message holds the detail behind a change,
where `git blame` leads. A comment belongs beside its code where a later agent would
otherwise make a mistake that no test stops, or undo a choice of the maintainer's, an
accepted exception included. Name that choice in the code even where a guide or contract
explains it. A change that makes a passage wrong corrects or cuts it rather than adding
to it.

State the goal a rule serves. When nobody can name a rule's goal and `git log -S` shows
no failure behind it, cut the rule. Text in the tree says what holds now; how it came to
be, and measurements, go in the commit message. Point to a list the code holds rather
than copying it.

When the maintainer makes a call that will come up again, the change that carries it out
also puts it in the guidance or code that its next case will meet; a note in one agent's
memory reaches no other agent. Their preferences for their own pages ship as defaults,
except those that suit only them
(`.claude/skills/developing-leaf/references/instruction-changes.md`, "Tell a fault, a
default and one user's preference apart").

In shipped text and agent instructions, a review reports these defects:

- text written for another reader, such as a sentence in guidance that explains how the
  diff's code works;
- a second copy of a rule;
- a rule or example that a change to Leaf's own code would make unnecessary, such as a
  step each caller repeats that a shared helper could take. The review names that
  change;
- a sentence its reader can parse only on a second read (undefined coined terms, vague
  pronouns, or a rule joined to its mechanism and exceptions);
- how a rule came to be.

On the site's pages (`docs/`), a review reports a sentence that takes a second read, a
story or thesis heading where a topic's name belongs, and an opening sentence that
restates its heading.

## Cross-runtime invariants

### The document starts state; the log changes it

Authored markup is initial state and the append-only event log records each change
(`server/records/events.md`, `server/storage/page-storage.md`). Every reading of current state
starts from live markup and applies standing events, so never add another source of
truth, such as a database, a replay list or a DOM attribute that code reads back. Where
current state needs a fact from a replaced version, Leaf records the fact on the log
when it learns it, so no reading of current state parses an earlier version. User
decisions survive revisions unless the changed element is marked `invalidated`; `undo`
names the withdrawn update and deletes nothing.

### Validate once and share readings

Validate each input once, at entry (`server/source/validation.md`). Admission writes what a
widget's declaration says an event means into fields of that event, and later readers
use those fields. Derive each page fact once and share the reading. Events name
dependencies by declared ids rather than words.

### Read what the page states

Take every fact about a page, a name to show included, from declared HTML structure,
standard attributes, Leaf attributes on Leaf elements, registry entries or the event
log. A rule that guesses a fact from how content looks or what it says has to agree in
both runtimes and gets patched for each page it misreads, so where nothing declares the
fact, have the author declare it. Restyling changes no fact Leaf holds; rewording
changes only words.

### Keep the layer open

Core runtime, server and stylesheets never name, list or branch on a widget that a
package ships. They read the facts in each tag's registry declaration, which is the
tag's complete schema, so a new widget needs only its own package's files. Core may name
Leaf's own elements (`browser/registry.json`). Leaf's own instructions (`skills/leaf/`,
`browser/registry.json`, `kernel-registry.json`) ask for a form, such as a chart, or a
declared fact, and name a package's widget only as an example. Packages, tests and
`leaf-dev` may name the widgets they compose or exercise.

### Keep the package interface small

Bundled packages use only the public package interface (`packages/AGENTS.md`, "The
package interface"). The interface sprawls through additions that each look reasonable
alone. Prioritize parsimony of the interface; keep its cardinality low. Adding one name
with which Leaf does some work itself can leave authors less to learn than a rule that
every widget needing the work must follow. Meet each widget need with the smallest
interface possible (`packages/AGENTS.md`, "A widget's need of Leaf"); a smaller
interface is worth a small visible difference.

### Wait for the event that ends the work

Code waits for the event that ends the work (a response, process exit, lease release or
socket close), so a slow machine only makes the wait longer. A lock over a short critical
section on a record waits in the kernel queue with no default deadline; a wait on another
process's startup or shutdown — a page server, a Codex adapter or a sandbox bridge — uses
a finite budget (`server/agents/session-lifetime.md`, "Starting a server") and refuses
with an inspection hint rather than hanging behind a stuck process. Elsewhere, set a
deadline only to cap a cost or where an outside party imposes one; make it at least 10×
the work on a loaded machine, shared across steps, and when it expires take a slower path
rather than fail.

## Weigh what a change adds

Weigh each addition, such as a mode, special case, tolerance, retry, timer, option or
reliance on a dependency's internals, against what it costs later changes and users, by
the bar `.claude/skills/developing-leaf/references/removals.md` sets for keeping
existing code. Keep one whose benefit is concrete and which no cheaper change could
replace; otherwise make the cheaper change, or ask for it in review.

- **What it repeats**: search the whole tree, across languages, by the question a
  helper, constant, selector or check answers, not its name; export, move or generate
  rather than copy.
- **What it puts between the author and HTML**: add a tag, class, attribute, markup
  reader or rewrite only for what HTML and CSS can't say.
- **What it buys**: a behavior a user sees, an outcome the maintainer asked for, or a
  cost it measurably removes. A green test buys only what it protects.
- **Where its cost lands**: what the change reaches, whatever it claims. Compare a
  selector's or guard's scope with its condition, and count how often a guard fires on a
  correct setup. A cost paid on every page usually outweighs a fix for one transition.
- **The cheaper change**: the platform or a dependency, a fix in the owning layer,
  deleting a stale copy, or leaving the gap with an issue filed. Repeated patches around
  one gap (`git log -L`) suggest that the primitive under it is wrong. When every option
  keeps the same behavior, as patching a dependency and building Leaf's own mechanism
  around it often do, first weigh changing the design that needs that behavior, and
  judge that change by what the user would see.

A review tests a contract's claims with cases of its own. Narrow a claim that fails only
on a path nothing in the tree takes, unless package authors can take that path and a
break there would pass silently into something the user relies on. When a review fix
adds another branch or flag, ask first whether the approach is wrong.

## Working on the repository

- Before writing user-visible text, or naming a concept, control, field, flag, event
  kind or identifier, look for its entry in
  `.claude/skills/developing-leaf/references/glossary.md`. Each is one line, with the
  name to use. For user-visible text, also read `reader-facing-words.md` beside it, which
  says who speaks each string and how.
- When you add a core feature or materially change one, update the feature gallery
  (`examples/AGENTS.md`). When a change affects what an agent can do, or how it does it,
  update `skills/leaf/SKILL.md` or the owning reference. Score an instruction change
  that an agent could read two ways (`/developing-leaf`, "Score an instruction change").
  After changing how a harness runs Leaf (hooks or sandbox), run the agent journey on
  that harness.
- Run focused tests for what the change touches, including the browser tests of whatever
  uses it, since a pull request's CI runs few of them and the rest run after the merge.
  Never run the broad suite or whole browser tiers by hand on a shared host
  (`tests/AGENTS.md`, "Selecting checks", which also covers `pnpm run check`).
- Before pushing, run `wt lint`, since commits run no hooks. It runs every pre-commit
  hook on the files the branch changes, and CI runs them on every file;
  `uv run pre-commit run -a` runs only the formatters and quick checks, in seconds.
  `npx prettier` rewraps lines the hooks won't restore.
- Land through a GitHub pull request, which squash-merges to `main` (use `wt merge` only
  when asked). Tend reviews it, and merges it on approval if CI has passed by then.
  Otherwise the session that opened it merges it (`gh pr merge --squash`) once Tend has
  approved its current head and CI passes. Code written by anyone but the maintainer or
  Tend waits for the maintainer to merge it. A failure that `main` also shows doesn't
  block the merge. A Tend review that comments instead of approving holds the merge
  until its finding is fixed or, for a change the maintainer decides, they approve.
