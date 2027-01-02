# Change Leaf's instructions

## Keep authoring a page fast

Leaf is often a developer tool, used by one person waiting on the page in the middle
of their own work, so the time an agent takes to produce a page is usually part of
its quality. Shipped instructions keep that path short: write the page, hand
it over, then run `page check` and look it over. Keep a reviewer subagent, render pass or
critique round off the path most pages take, and put it in the reference for a page
that has to be especially well made, such as one that will be published.

When pages or packages keep failing the same way, fix Leaf's runtime, widget,
Layout, default, or checker (`page check`, `package check`) where code can prevent
or diagnose the mistake (`checks-and-guidance.md`), and delete the guidance the
change makes unnecessary. Where the choice belongs to the author, improve the
guidance they read while writing and score it ("Score an instruction change"). That guidance is
usually the workflow's reference rather than a registry entry
(`skills/leaf/references/extending-leaf.md`, "Declaring a widget"), and a passage that
has grown into a list is rewritten around its goals. The fix states the
goal the failing page missed and what an author weighs to meet it, and offers the form
that passed the eval as a default to depart from where the content calls for it, not
as a requirement. Where the author passed over a widget, as by drawing a chart by hand
that the vocabulary already draws, the fix names the form in the workflow and sharpens
the entry's `description`, rather than naming the tag in the workflow (root
`AGENTS.md`, "Keep the layer open"). A package's own registry entries and
`instructions/author.md` may name any widget. When a feature changes what an agent can do or how, update
`SKILL.md` or the one owning reference and point others there; set goals for the user's
experience and leave format and phrasing to the agent.

## Tell a fault, a default and one user's preference apart

Every user's agent reads the shipped instructions, so a rule added there changes pages
and conversations for people who never asked for it. Where the maintainer corrects one
of their own pages, what was wrong with it decides where the correction goes:

- **The page failed them**: it misled them, hid something they needed, or lost or
  mishandled what they did. Fix Leaf's code, or the instructions on how to use it.
- **The page worked, and they would rather have it another way**, such as another order,
  format, tone or widget. Ship it as a default, worded as one and beside the defaults it
  joins or replaces, since another user can ask for the opposite in their own
  `instructions` or install a package that does it their way.
- **The correction rests on something particular to them**, such as the time they have,
  how they see, what they already know or the tools they use. Offer to add it to their
  own `instructions` (`skills/leaf/SKILL.md`, "Author the page"), and leave
  the shipped text as it is.

## Score an instruction change

Score both versions of a change to agent instructions that an agent could read more
than one way (a new or reworded rule, a competing goal, or removing text that may have
been producing a behavior). Deleting a description of an input that can no longer
arrive, or correcting a fact, needs no score. Choose the
eval by what the instruction is for:

- Leaf's shipped workflows: Leaf's suite in `evals/`.
- The root `AGENTS.md` or `SOUL.md`: `pnpm run eval:root-guidance`, which scores the
  working tree's text beside the merge base's (`evals/root-guidance/README.md`).
- Other maintainer guidance, such as this skill or an area's `AGENTS.md`: a temporary
  A/B in scratch that gives each arm its version of the passage, or a case in Leaf's
  suite where the development contract needs the suite's staging, such as a served
  page or an installed arm.

For Leaf's shipped workflows, run the merge base beside the working tree with
`--base`, using existing cases whose `metadata.tags` cover the passage or a
temporary YAML case file (`evals/README.md`, "Choosing what runs"), and record
what the runs showed in the commit message. `evals/README.md` owns the commands,
selection, arms, case format, and where results go. Count only runs whose native
trace shows they opened the changed file, and read the outputs as well as the
pass counts.

Every kept case costs time and money on each later run. So `evals/` keeps a case
for a user-visible outcome of a shipped workflow that no check or test catches,
with the grader controls it needs (`evals/README.md`, "Case format"), and drops
it once code or a check catches that outcome. Most instruction changes keep no
case, and one that nearly fits a kept case extends or tightens it. The cases of
a temporary A/B stay out of `evals/` unless one meets that bar. Where several
do, keep one for each independent way the workflow can fail. When two would fail
for the same reason, keep the harder, such as revising an existing page rather
than writing a new one. Maintainer guidance keeps a case for a decision that
would be costly to lose and that a later edit could drop without anyone
noticing.

Give a case's subject the task, context, tools and handoff it would receive in normal
use, with only the fixture facts the case needs, and keep grading criteria and harness
bookkeeping out of its input. Let the installed instructions teach the
workflow and route the subject to their references, rather than telling it what to
read or repeating their procedure; a replay preserves what the recorded session had
read. A case that states the situation plainly usually
passes on both arms, so paste in the earlier turns or competing instruction that
pulled the failing session the other way.
A rule that fails only late in a long session needs a replay of that session.
