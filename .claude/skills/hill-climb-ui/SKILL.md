---
name: hill-climb-ui
description: Runs iterative improvements to Leaf UI and authoring instructions through fast comparisons with plain HTML. Use to start or resume a hill-climbing campaign.
---

# Hill-climb UI

Find why real Leaf pages fall behind plain HTML, trace each gap to its owning layer in
Leaf (core runtime and CSS, bundled packages and themes, checks, or authoring
instructions), fix the cause, and confirm that fresh Leaf authors produce better pages.
Load `/developing-leaf` for repository work. [`evals/README.md`](../../../evals/README.md)
owns `leaf-dev eval` commands and options, `dev/leaf_dev/arms.py` owns default author and
judge model pins, and
[`notes/agent-usability-evals.md`](../../../notes/agent-usability-evals.md) holds past
findings.

## Scope and concurrency

Size each wave to the token budget, machine load, and goal:

- **Lean** (when token-sensitive or checking one narrow hypothesis): 1–2 tasks, `-j 1–2`,
  one fix PR at a time, cross-checking only close verdicts.
- **Wide** (when tokens are plentiful for broad discovery): 6–8 diverse active tasks
  (`-j 4–6` authors; follow `evals/README.md`, "Isolation and models", for live-judge
  concurrency to bound browser load), fanning out 2–4 disjoint fix PRs in isolated
  worktrees.

With no run limit, finish one cycle and put the live triage report in front of the user
so their taste steers the next cycle before spending more tokens. On longer runs, check
in once a real product fix lands or a pattern points to a larger design call.

Reuse saved HTML controls within a campaign so later waves re-author Leaf alone, matching
Leaf and HTML author models in each pair. Keep each harness or `--model` override in its
own run, and pass only the two columns you want to compare to `--from ... --judge pair`
(`saved_pairs` skips tasks with more than two columns, and same-harness runs share a
column label). Cross-check close verdicts and ~20% of pairs on a wide run using a second
judge model or an opposite-family reviewer inspecting the served pages directly, so author
and judge do not share one model's blind spots (`evals/README.md`, "Isolation and models",
covers which harness runs each judge; see "Pair-judge calibration" there for
Gemini-vs-Codex `--judge pair` behavior and cross-checking Antigravity-only runs).

## Cases and viewports

Start with single-turn prompt templates in
[`evals/prompts/case.yaml`](../../../evals/prompts/case.yaml) (`prompts/*`) rather than
multi-turn workflows: most layout, hierarchy, theme, widget, and ergonomic gaps appear in
one authored turn in minutes. Add new variants there when a real task shape is missing.
Reserve multi-turn workflows for changes touching comments, revisions, or decision
delivery.

- **Active basket:** span distinct task shapes from `evals/prompts/case.yaml` (such as
  data boards, rework briefs, code or design reviews, interactive tools, and phone-first
  briefs).
- **Held-out set:** freeze 2–3 untouched cases before Wave 1 (including a plain-page
  proportion guard such as `prompts/night-bus`, where extra widgets hurt) and evaluate
  them only at milestones so instructions do not overfit the active basket.
- **Native viewports:** run each brief at the window its reader uses (`--viewport phone`,
  `short`, or `desktop`; `WINDOWS` in `dev/leaf_dev/browser.py`).

## The wave loop

1. **Author and inspect live pages, then read traces.** Run a single-turn `prompts/*` wave
   against HTML, then operate both live pages at their task viewports (via live
   `pair`/`discovery` judges and direct headless Chromium inspection). Judge the whole
   rendered experience, including Leaf's fixed chrome:
   - Click-induced scroll jumps or lost reading position
   - Competing sticky/fixed headers, rails, or nested scrollers
   - Floating panels, thread cards, or comment pins covering content
   - Visual hierarchy, typography, density, scannability, and task-fit proportion
   - Workflow friction (extra clicks, missing confirmations, buried decisions)

   Read `split` orders (where both presentation orders disagree) separately from unanimous
   wins and true ties as a judge-noise signal. Inspect Leaf's authored HTML/CSS and saved
   tool traces beside HTML's (turn counts, `page check` retries, vocabulary lookups) to
   see why Leaf took extra steps or picked a worse structure.

2. **Fix the owning layer — subtractive first.** Classify each gap by owner:
   - **Core runtime, CSS, and checks** (`browser/`, `src/`)
   - **Bundled packages, widgets, and themes** (`packages/`)
   - **Authoring instructions and registry metadata** (`skills/leaf/`,
     `browser/registry.json`, `packages/*/registry.json`)
   - **Eval cases, viewports, and judges** (`evals/`, `dev/leaf_dev/`)

   Before adding an instruction, widget option, or runtime rule, test whether removing or
   relaxing what got in the author's way (a theme rule, pinned header, scroll behavior, or
   conflicting guidance) closes the gap. Prefer one fix in Leaf's code or defaults over
   prose asking authors to work around it. Fix eval or report machinery only where it
   blocks or blinds the product experiment, and do not count eval tweaks or task-specific
   doc snippets as product wins.

   When fanning out parallel fix PRs across isolated worktrees, assign disjoint file
   scopes (at most one PR per wave touching shared hubs such as `browser/registry.json`,
   `browser/base.css`, or `skills/leaf/references/page-authoring.md`) and verify each PR
   on its targeted case before merge. Route changes that root `AGENTS.md` ("The
   maintainer decides") reserves to the live Leaf triage page rather than landing them
   autonomously.

3. **Confirm on fresh authors and update the live Leaf triage report.** Re-run fresh Leaf
   authors on affected and dissimilar tasks against the HTML control (or `--base`), and
   keep a change only when rendered behavior and feel improve. Update the campaign's live
   Leaf report (`evals/README.md`, "Render a report") as a triage surface:
   - **Suggested changes (primary surface):** open UX calls and candidate next fixes (use
     side tabs or a deck once there are several). Pair each motivating defect (screenshot
     and link to the saved output) with same-scale visual previews or wireframes, code
     cost, and an `<lf-options>` decision.
   - **Landed changes & scorecard:** baseline-vs-current pair verdicts, PR links,
     Leaf-vs-HTML trace turn/retry counts, and before/after visual comparisons beside the
     live Outputs tab.

## Periodic meta-review

After Wave 2 (to catch early setup, case, or rubric drift) and every 3 waves thereafter,
dispatch a fresh, context-blind reviewer subagent — cross-checking periodically on an
opposite model family or harness. Hand it only the saved run directories, landed PRs,
held-out results when run, and Leaf-vs-HTML trace summaries, without the coordinator's
narrative, and ask:

- **Level balance:** Are landed fixes reaching core runtime, CSS, checks, and bundled
  packages, or drifting into instruction prose tweaks?
- **Subtraction vs. accretion:** Are changes removing friction and complexity, or adding
  rules, options, and workarounds?
- **Case and viewport health:** Are active cases saturated or missing real Leaf usage,
  and do held-out cases move in the same direction?
- **Judge calibration:** Do primary judge verdicts agree with direct browser inspection
  and opposite-family spot-checks?
- **Next wave:** What should the next wave double down on, pivot away from, add, or stop?
