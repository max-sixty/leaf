---
name: leaf-session-review
description:
  Reviews local agent conversations and Leaf state to propose concrete improvements to
  Leaf and to the user's Leaf practice. Use regularly or when asked to audit Leaf
  sessions, find Leaf friction, or improve how Leaf works in practice.
---

# Leaf session review

Review recent local conversations and Leaf state to surface long-horizon issues and
real user reactions that unit tests and synthetic evals miss: post-compaction drift or
reload storms, multi-turn context growth, user undos and corrections, ignored
reminders, background-fork noise and token cost, real latency, and harness quirks.
Produce concrete, evidence-backed proposals split between **Leaf itself** and **the
user's own practice and setup**.

## Step 1: Collect signals across Leaf state and harness logs

Run the bundled read-only collector script to gather quantitative metrics and exact
file/line pointers to candidate sessions and pages. Resolve `<skill-dir>` from the
directory holding this `SKILL.md` (in Claude Code, `${CLAUDE_SKILL_DIR}`):

```bash
python3 <skill-dir>/scripts/collect.py --days 14
```

- Pass `--since YYYY-MM-DD` (or another `--days N`) when the user asks for a specific
  window or "since my last review". Pass `--harness <name>` to focus on one harness.
- The script uses only the Python standard library, prints a compact summary, and
  writes the full JSON report (with direct page and transcript paths) to a temporary
  file whose path it prints (or pass `--out PATH`). It excludes developer previews
  (`preview.json`), temp/test deliveries, and non-CLI headless runs, and reports those
  exclusion counts.
- If the summary prints a `WARNING: unreadable sources:` line (for example because a
  sandbox blocked reading `~/.local/state/leaf` or a transcript store), report what
  could not be read rather than treating missing data as zero incidents.

## Step 2: Read primary evidence — friction and contrast cases

Never propose changes from aggregate numbers alone. Open the actual transcripts and page
logs (`events.jsonl`, `index.html`, `observations.jsonl`) using the paths and line
numbers in the collector's JSON report, and read
[references/lenses-and-logs.md](references/lenses-and-logs.md) for the six
observed-outcome lenses and per-harness inspection recipes.

Read across three groups so you see what separates smooth collaboration from friction:

1. **High-friction pages and sessions**: compactions on active pages, CLI refusal loops,
   browser runtime errors, slow pickups or unanswered user comments, user `undo`s and
   `about: "design"` comments, sandbox/permission blocks, and heavy context or
   background-fork burn.
2. **High-flow contrast sessions**: pages with deep multi-round user engagement, fast
   turnaround, decisive widget picks, and low friction. Read what the agent and Leaf did
   well here so proposed changes preserve what works and highlight actionable practice
   contrasts.
3. **Unopened vs read-only pages**: distinguish substantial pages the user opened and
   read (`read_only_pages`, with scroll/click/`seen` activity) from `unopened_pages`
   with zero lifetime engagement. On unopened pages, check whether handoff broke, the
   page arrived too late, or chat would have served better than a page.

When the window holds many candidate sessions, fan out transcript reading to parallel
subagents. Give each subagent exact session and page paths, and ask for quoted user
reactions, what was in context at each decision turn, and what happened next.

## Step 3: Verify context, check staleness, and attribute the layer

Before turning an observation into a proposal:

- **Reconstruct context before blaming instructions.** If an agent broke a Leaf rule,
  check whether the rule was in context at that turn (not evicted by compaction, not
  missing in a subagent, not truncated by a hook limit or `jq` filter).
- **Check staleness.** Compare each finding against the installed Leaf version (and
  against current `main` if running inside a Leaf checkout). Drop findings whose cause
  is already fixed, or note clearly that they predate the current install.
- **Assign one owning layer per finding:**
  1. **Leaf code**: runtime, server, CLI, hooks, delivery envelope, background forks,
     or bundled packages.
  2. **Leaf's shipped instructions**: `skills/leaf/SKILL.md` or its references.
  3. **Harness behavior or local config**: sandbox allowlists, `writable_roots`,
     auto-mode rules, hook limits, or harness bugs Leaf must accommodate.
  4. **User practice & personal setup**: how tasks are framed for Leaf, when to use a
     page vs chat, recurring preferences for personal memory/instructions, or personal
     skills/rules that collide with Leaf.
- **Weigh impact against cost.** Read `<skill-dir>/../leaf/SOUL.md` (when present in
  the Leaf plugin) when judging changes to Leaf. Report exposure (denominator and
  window), failure rate, and severity for each finding. Prefer fixing the underlying
  primitive, default, or delivery contract over adding an instruction rule or a
  special-case guard. Drop rare, low-severity hiccups that do not repay their
  maintenance or context cost.

## Step 4: Present proposals

Organize the review into four parts:

1. **Scope & health snapshot**: window, installed Leaf version, harnesses scanned (and
   any unreadable sources), exclusions, active pages/sessions, and key baseline figures
   (latency, CLI refusal rate, compaction incidence, background fork yield and token
   cost).
2. **What worked well**: 2–3 concrete patterns from high-flow sessions worth keeping.
3. **Proposed improvements to Leaf** (ranked by prevalence × severity): for each
   proposal, state the observed user or agent impact, exact count with denominator and
   window, concrete session/page evidence (and contrast with what worked), the owning
   layer, and a specific proposed change (mechanism, default, envelope shape, or exact
   instruction delta).
4. **Proposed improvements to your practice & setup**: concrete personal habits,
   harness configuration fixes, or additions/edits to personal instructions/memory,
   each backed by recurring evidence across independent sessions.

When running interactively with multiple proposals and supporting evidence, present the
review on a Leaf page (invoke the `/leaf` skill for authoring): put each proposal's
claim and proposed change up front, tuck raw session/log evidence into collapsed
`<details>` disclosures, and offer choices for which Leaf issues to draft or which
personal setup changes to apply. When the user asks for a chat summary, runs
non-interactively, or the window yields only a couple of findings, reply in markdown.

## Privacy and outward actions

Never modify the user's personal configuration or file a public GitHub issue without
explicit approval. When the user chooses a Leaf proposal to file against
`max-sixty/leaf`, draft a clean issue body that strips private repository names, local
file paths, session IDs, and confidential work excerpts, and show the draft for review
before running `gh issue create`.
