# Change Leaf's instructions

## Keep authoring a page fast

Leaf is often a developer tool, used by one person waiting on the page in the middle
of their own work, so the time an agent takes to produce a page is usually part of
its quality. Shipped instructions keep that path short: write the page, run
`page check`, look it over and hand it over. Keep a reviewer subagent, render pass or
critique round off the path most pages take, and put it in the reference for a page
that has to be especially well made, such as one that will be published.

When pages keep failing the same way, fix Leaf's widget, Layout, or default where code
can prevent it (`checks-and-guidance.md`). Where the choice belongs to the author,
improve the guidance they read while writing and measure it in `evals/`. That guidance
is usually the workflow's reference rather than a registry entry
(`skills/leaf/references/extending-leaf.md`, "Declaring a widget"), and a passage that
has grown into a list is rewritten around its goals. The fix states the
goal the failing page missed and what an author weighs to meet it, and offers the form
that passed the eval as a default to depart from where the content calls for it, not
as a requirement. Where the author passed over a widget, as by drawing a chart by hand
that the vocabulary already draws, the fix names the form in the workflow and sharpens
the entry's `description`, rather than naming the tag in the workflow (root
`AGENTS.md`, "Keep the layer open"). Leaf's own instructions (`skills/leaf/SKILL.md`,
its references, `browser/registry.json`, and `kernel-registry.json`) name forms (a
chart, a choice) or declared facts (`awaits`, `reading-role`), naming a package's
widget only as an example; a package's own registry entries and `instructions/author.md`
may name any widget. When a feature changes what an agent can do or how, update
`SKILL.md` or the one owning reference and point others there; set goals for the user's
experience and leave format and phrasing to the agent.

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

Which of a change's cases to keep depends on whom the instruction serves. Leaf's
development guidance, the root text and the maintainer guidance above, serves its
maintainer rather than many contributors, so its kept cases stay few. A
change to it keeps a case only for a call whose loss would cost the maintainer or
Leaf's users a lot and that a later edit could lose without anyone noticing, and most
such changes keep none. Leaf's suite keeps a case for each distinct failure of a
shipped workflow, and the controls those cases need. Either way, extend a kept case
that nearly fits rather than adding another, since every kept case costs time and
money on each later run.

For Leaf's suite, run the merge base beside the working tree with `--base`;
`evals/README.md` owns the commands, selection, arms, the case format and where results
go. Score
every case whose `metadata.tags` covers the passage, such as `asks` for decisions,
counting only runs whose native trace shows they opened the changed file, and read the
outputs as well as the pass counts.

Give a case's subject the task, context, tools and handoff it would receive in normal
use, with only the fixture facts the case needs, and keep grading criteria and harness
bookkeeping out of its input. Let the installed instructions teach the
workflow and route the subject to their references, rather than telling it what to
read or repeating their procedure; a replay preserves what the recorded session had
read. Where an author reaches the rule through `leaf page instructions`, the case
gives the subject a page to run it on (`evals/README.md`, "Case format"). A case that states the situation plainly usually
passes on both arms, so paste in the earlier turns or competing instruction that
pulled the failing session the other way.
A rule that fails only late in a long session needs a replay of that session.
