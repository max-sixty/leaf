# leaf

@skills/leaf/SOUL.md

`SOUL.md`, above, holds Leaf's immovable principles: what a person using a Leaf
page and an agent writing one can count on. The sections from here to "Repository
map" are the principles Leaf is built by. Both are the maintainer's direction, and
their words change only when the maintainer asks.

Every instruction besides `SOUL.md`, in this file and in each area's `AGENTS.md`, is
guidance, and guidance is weighed against other guidance. Where a rule pulls against
another, or against a simpler design that serves `SOUL.md` as well, weigh what each
gives the user and what it costs later changes, and take the better. A change that
departs from a rule rewrites the rule, and says what a user will see differently,
with a picture where the difference shows. Weigh a case no rule covers the same way.

## Leaf's role

Core owns shared state, event, and lifecycle guarantees; packages own domain
behavior and widget presentation. Judge a simplification by the mechanisms it
removes and by the combinations of packages it keeps possible or rules out, not only
by whether the bundled widgets use what it removes.

An agent that writes a page, sets its data or changes Leaf works in a fast loop: it
reads what failed and tries again. So Leaf lets a failure surface through the parser
or check already in the agent's path. Leaf adds code to prevent a failure only where
nothing in the agent's path would report it and it would pass silently into
something the user relies on, such as an admitted event or a stored decision. Every
check, option and special case costs every later maintainer, so remove one that
gives nothing beyond what the agent's next attempt would give.

A reasonable choice is the agent's to make. Leaf helps it choose well and reflects
back what a choice does, and refuses only input that would break a guarantee
whatever the agent meant. In particular, do not block or warn against standard web
platform features (`localStorage`, `<form>`, `<button>`, CSS Grid/Flex, inline
scripts) on an authored page just because an author might misuse them where a Leaf
primitive belongs: they have legitimate uses for client-side UI state and layout, and
policing them gets in the authoring agent's way (a widget module keeps its state as
`skills/leaf/references/module-state.md` says). Some choices harm the user only in some
cases, as an edit that relabels an option the user already picked can. Leaf accepts
such a choice and tells the agent what the choice did, rather than refusing every
choice of that kind to stop the worst one. Nor does Leaf's code make such a choice in
the agent's place, even where a fork of the agent acts for it, as in writing a thread's
summary. The code offers evidence, such as the range of messages it suggests folding
into the summary; the instructions state the goal; and the agent or the fork judges the
case. Code that decided by a cutoff on a measure would misjudge the cases near the
cutoff.

## Stage

Leaf has no users, deployment, database or persisted state that constrains new code.
Prefer the simpler interface even when it is incompatible, and spend no code or test
complexity on compatibility with earlier runtimes. Claims, logs and pages that
earlier runtimes wrote are disposable, and so are old records in the state home,
which every worktree and session on the machine shares: regenerate or delete them.
Add no migration, compatibility shim, validator for old records, fallback read or
promise to remove any of these later, and leave old state and recovery instructions
out of the handoff.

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

## The maintainer decides

Make the improvements the repository's goals and code already justify, and take a
call its guidance settles. The work doesn't wait on the maintainer for a call outside
the list below. Name the call, with the passage that settled it where one did, so
they can reverse it. Ask them only where a choice depends on a purpose or intent the
code can't tell you, or shapes what every later user, package author or change works
with:

- **What Leaf is for**, and any change to `SOUL.md` or these principles.
- **Waiving a guarantee.** A cost that breaks a guarantee `SOUL.md` states, such
  as losing the user's selection or typed words, is a defect to fix. Listing it
  as a call the maintainer may reverse doesn't make it a call. A cost to what
  guidance asks, such as a look or a rule of an area's `AGENTS.md`, is the change's
  own to weigh and take.
- **A requirement that keeps code complicated.** When a guarantee, one of these
  principles, or a choice the maintainer made expecting far less code is what
  keeps code complicated (`SOUL.md`, "Keep Leaf's code plain"), tell the
  maintainer what the requirement costs in code and what the user would see with
  less of it, and keep the requirement until they decide.
- **Taking a feature away.** `.claude/skills/developing-leaf/references/removals.md`
  says what a proposal to remove one rests on.
- **Lifting a restriction.** A restriction Leaf imposes, such as a content
  security policy, a validator's refusal, an import allowlist or a markup limit,
  doesn't decide whether a feature is allowed. When one blocks a feature, don't
  drop the feature or quietly work around it: say what the restriction blocks,
  what it protects and what lifting it would cost. It may guard something the
  maintainer values, or be a side effect nobody chose.
- **An open design.** Where a visual or interaction design is still open after
  these principles, show the candidates side by side and let the maintainer
  select one (`/developing-leaf`, "Explore an open design"). Beside each
  candidate's picture, say what it costs in code, such as the mechanisms it adds,
  since a pick made on looks alone can commit Leaf to complicated code.
- **Changing core UX.** Changing how the user does a task on every page, such as
  commenting, replying or moving through the page, or adding or rebinding a
  keyboard shortcut, in Leaf's runtime or a bundled package. A user learns these
  once and relies on them everywhere, so the maintainer keeps the whole set in
  view. A smaller change within one of these tasks, such as what one press of
  Escape closes, is the change's own to weigh.
- **Growing the package interface.** Expanding what package authors must learn and
  follow ("Keep the package interface small"). Review growth directly against git
  diffs to the canonical contract files (`browser/runtime/widget-api.ts`,
  `browser/runtime/effect-widget.ts`, `browser/runtime/threads.ts`,
  `browser/runtime/kernel-registry.json`, `browser/styles/tokens.css`,
  `browser/registry.json`, `src/leaf/base/schema.py`). Changes that
  leave authors with no more to learn and follow are the change's own to weigh:
  shrinking the interface, narrowing a contract to drop an unused case, clarifying
  existing behavior in prose, renaming, or adding a sibling in an existing family
  such as a theme token. Modest additions — a new option or field on an existing
  API, reshaping an existing rule, or a single small addition within an existing
  kind — land without waiting on the maintainer once an independent review (Tend on
  a pull request, or an independent reviewer when landing without one) confirms the
  tradeoff against `packages/AGENTS.md`, "A widget's need of Leaf". Name the
  addition and why nothing smaller covers it in the commit as a call the maintainer
  may reverse. Substantial growth waits for the maintainer: a new kind of interface
  (`module-authoring.md`, "The interface"), a new Leaf element, a new public module,
  a new data contract, or a broad addition. A modest addition a reviewer declines
  to approve also waits for the maintainer.
- **Complicating the core.** Adding to the browser runtime or the server a
  mechanism that later changes there must reason about, such as a mode or state
  several modules read, a special case spread across owners, or a queue with
  ordering rules of its own. Such code costs every change near it
  (`.claude/skills/developing-leaf/references/removals.md`). A fix that keeps the
  code's existing design, or a change that leaves the core simpler, is the change's
  own to weigh.

A change the list holds lands only once the maintainer has approved it, except where
an item lets an independent review settle it. A request from the maintainer that
named that very change approves it. Land the rest of the work without it where the
rest stands alone, as a new control can land without its keyboard shortcut.

A choice that will come up again for each new case is better settled once.
Propose the rule that would decide every such case, with what adopting it
changes, rather than asking about the case in front of you.

## Responsiveness

When the user acts, draw every result that follows from the act alone (a posted
message, a widget's new state, whether its own question is answered via `awaits`, or a
resolved thread) before the next frame. Facts that depend on the rest of the log, such
as whose turn a thread is or whom an obligation waits on, arrive with the server's
reading of the gesture (within 100 ms); never predict that reading in the browser—make
the server path faster instead.

An input's work depends on what changed and what the window shows, not on page size or
session length; page load and reading computation grow no faster than $O(n \log n)$ in
page size $n$ (server admission may grow with log length). `leaf-dev bench` reports
growth for a person to judge; no test passes or fails on a timing (`tests/AGENTS.md`,
"Results do not depend on execution speed"; `browser/runtime/AGENTS.md` holds the
runtime targets).

Leaf's browser runtime is partway through a move onto idiomatic Effect
(`browser/AGENTS.md`, "Renderers"). Targets apply once the move is done; until then,
judge each step and prototype by idiom, never add a custom cache or index that the
idiomatic form wouldn't have, and answer only for growth (`!` in `leaf-dev bench`, base
beside head: fix a new `!` or a raised order before landing). Beyond that run and its
`!` fixes, no step, prototype or review compares designs by timings, holds a merge on a
timing, or investigates one.

## Pages across Leaf updates

A page records only its authored content, its log and its package selection; the
serving Leaf supplies the runtime, state, composed layer and rendering. `$events.protocol`
is Leaf's only version: bump it only when a logged event schema or persisted record
changes incompatibly, never for changes to what the serving Leaf supplies
(`src/leaf/layer-registry.md`, "Page protocol"). While Leaf is in alpha, public package
APIs may change without a bump.

## Fix the underlying issue

When packages or runtimes share a concept, one owner defines its meaning in a
contract that covers each use. Keep one canonical API per capability. Each consumer
selects and transforms the canonical API's data in its own code, and that several
consumers would share such code is no reason to expose it as a new API. Add a
separate API only for a capability or guarantee that composing the existing one
can't provide, and extend the canonical API when its own responsibility is
incomplete.

Every change and review asks whether the immediate problem is a symptom of a deeper
one, such as a missing primitive, a misplaced boundary or an unstated rule several
packages share. Trace the cause upward from the symptom, layer by layer, until you
reach a layer that is correct as designed, and fix the layer just below it. If the
change can't make that fix, its author or reviewer names and proposes it. A passing
test for the reported case proves only that case. A second special case, a caller
repeating its callee's rule, a guard enforcing a rule the code never states, or a
flag passed down a stack to reach one use suggests that the boundary those pieces of
code share is still unsettled.

Where a simple change ends the defect, make it. A larger change that would also
save work nobody has measured as a cost adds a mechanism that no user benefits
from ("Weigh what a change adds").

Don't add another patch on top of existing ones. A change that fixes the symptom
and leaves the code harder to maintain doesn't go in, even with the real fix
filed behind it, because the next change has to undo the patch first. Defer an
underlying fix only when the change leaves it as easy to make as before.

## Use dependencies

For an established capability, use a maintained dependency, the platform or the
standard library, in prototypes too. Leaf's own code holds product-specific behavior
and the integration of its dependencies, and implements a mechanism itself only when
no existing one meets a concrete requirement. In the browser, use the platform's
layout, cascade and focus model first (`browser/AGENTS.md`, "The browser answers
first"). A control's look starts from the UI library Leaf ships, themed through its
tokens; draw Leaf's own only where that fails a requirement such as legibility. Build
browser dependencies in Leaf's build pipeline and ship the built assets.

## Repository map

The repository root is the plugin root harnesses install (`.claude-plugin/`,
`.agents/plugins/`, `package.json` `pi` key); `skills/leaf/` is the shipped skill for
page/package authors, and `.claude/skills/developing-leaf/` is the maintainer workflow
(load `/developing-leaf` for any work on Leaf itself). Read an area's `AGENTS.md`
before changing or reviewing it: `src/`, `browser/`, `browser/runtime/`,
`browser/runtime/dom/keyboard/`, `packages/`, `tests/`, `examples/`, `dev/`, `build/`
(plus `worker/README.md` for `leaf.page`).

`docs/` holds the site's Leaf pages (figures there must be reproducible from the tree);
`notes/` holds research, WIP plans and `notes/TODO.md` (delete a note once its design
lands and move its contract beside the code). Keep tool config under `.config/` unless
a tool requires a root file.

### Where instructions live

Place each instruction at the lowest level every actor who needs it reads, and keep one
home per rule: this file for repo-wide principles and invariants, an area's `AGENTS.md`
for area contracts, a module header for one module's contract and product decisions
(with what the maintainer approved and what alternatives cost), a protocol reference
under `src/leaf/` for cross-module boundaries, a project skill (`/developing-leaf`,
`running-tend`) for task procedures, and commit messages for history and measurements.
Other files neither repeat this file's rules nor point back to them. Text in the tree
says what holds now, never how it came to be, and points to code lists rather than
copying them into prose.

In shipped text and agent instructions, a review reports these defects:

- text written for a reader other than the one it addresses (such as diff-code
  explanation in maintainer guidance instead of a module header);
- a second copy of a rule another text owns;
- a rule or example that a change to Leaf's own code would make unnecessary, such as
  one that has each caller repeat a step a shared helper or Layout could take, or avoid
  a trap a different default would remove. The review names that change ("Fix the
  underlying issue");
- a sentence its reader can parse only on a second read (undefined coined terms, vague
  pronouns, or a rule joined in one sentence to its mechanism and exceptions);
- a sentence about how a rule came to be; on `docs/`, also story/thesis headings where
  a topic name belongs or an opener that restates its heading.

## Cross-runtime invariants

### The document starts state; the log changes it

Authored markup is initial state and the append-only event log records each change
(`src/leaf/events.md`, `src/leaf/page-storage.md`). Every reading of current state
starts from live markup and applies standing events: never add a database,
current-state file, per-widget replay list, or DOM attribute as a source of truth.
Record anything current state needs from replaced versions on the log when learned so
no current-state read parses an earlier version. User decisions survive revisions
unless the changed element is marked `restated`; `undo` names the withdrawn gesture and
never deletes or negates an event. Python computes one consistent reading of the log
(`src/AGENTS.md`) and browser `applicationState` combines authored state, the server's
reading and unresolved tab gestures (`browser/runtime/AGENTS.md`).

### Validate once and share readings

Validate each input once at entry (`src/leaf/validation.md`): admission stamps declared
widget meaning onto events so later readers use those fields directly, and events name
dependencies by declared ids rather than prose words. Derive each page fact once and
share readings (`event_facts.py`) rather than storing second copies.

### Read what the page states

Take every fact about a page from declared HTML structure, standard attributes, Leaf
attributes on Leaf elements, registry entries, or the event log—never from how content
looks or what its words say. Restyling changes no fact Leaf holds; rewording changes
only words.

### Keep the layer open

Core runtime, server, stylesheets and Leaf's own instructions (`skills/leaf/`,
`browser/registry.json`, `kernel-registry.json`) never branch on or hardcode a content
widget's tag name; read declared facts from the registry (`developing-leaf`,
`references/instruction-changes.md`). Packages, tests and `leaf-dev` may name the
widgets they compose or exercise.

### Keep the package interface small

Bundled packages use only the public package interface (`packages/AGENTS.md`, "The
package interface"); `browser/runtime/lib/` is shared web code outside the interface.
The interface sprawls through additions that each look reasonable alone, so keep it
small and coherent. Its size is how much an author has to learn and follow: how many
names and rules it holds, and how complex each one is. Meet each widget need with the
smallest interface possible (`packages/AGENTS.md`, "A widget's need of Leaf"); a
smaller interface is worth a small visible difference.

### Wait for the event that ends the work

Code waits for the event that ends the work (a response, process exit, lease release or
socket close), so a slow machine only makes the wait longer. Set a deadline only to cap
a cost or where an outside party imposes one (at least 10× the work on a loaded
machine, shared across steps), taking a slower fallback path when one expires rather
than failing.

## Weigh what a change adds

Weigh each addition against what it costs later changes and users (by the same bar
`.claude/skills/developing-leaf/references/removals.md` sets for keeping code):

- **What it adds**: a mode, branch, special case, allowlist/tolerance member, wait,
  retry, timer, public option, speculative layout space, or reliance on dependency
  internals.
- **What it repeats**: search across directories, languages and packages by the
  question a helper, constant, selector or check answers, not its name; export, move or
  generate rather than copy.
- **What it puts between the author and HTML**: add a tag, class, attribute, markup
  reader or rewrite only for what HTML and CSS can't say.
- **What it buys & where its cost lands**: weigh concrete user benefit (not a green
  test alone) against everyone who pays for the selector, guard or mechanism; a cost
  paid on every page usually outweighs a fix for one transition.
- **The cheaper change**: a platform/dependency primitive, fixing the owning layer, or
  deleting a stale copy. When `git log -L` shows repeated patches around one gap, ask
  whether the underlying primitive is wrong.

A review tests contract claims with cases of its own. Narrow a claim that fails only on
untaken paths unless a silent failure would corrupt user-relied state ("Leaf's role").
When a review fix adds another branch or flag, ask first whether the approach is wrong.

## Working on the repository

Run focused tests for what the change touches (`tests/AGENTS.md`, "Run what the change
needs"; don't run the broad suite or whole browser tiers by hand on a shared host) and
`pnpm run check` before landing. Score ambiguous instruction changes per
`/developing-leaf`, "Score an instruction change". Land through a GitHub pull request
(squash-merges to `main`; use `wt merge` only when asked). An inherited failing check
blocks nothing; Tend follows `.claude/skills/running-tend/SKILL.md`.
