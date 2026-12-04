---
name: hill-climb-ui
description: Runs iterative improvements to Leaf UI and authoring instructions through fast comparisons with plain HTML. Use to start or resume a hill-climbing campaign.
---

# Hill-climb UI

Find why real Leaf pages fall behind plain HTML, trace each gap to its root cause in Leaf
(runtime, widgets, theme, or authoring instructions), fix the root cause, and confirm that
fresh Leaf authors produce better pages. Load `/developing-leaf` for repository work.
[`evals/README.md`](../../../evals/README.md) owns `leaf-dev eval` command options, and
[`notes/agent-usability-evals.md`](../../../notes/agent-usability-evals.md) holds past findings.

## The loop

1. **Author fast single-turn pairs from prompt templates.** Start with single-turn prompt
   templates in [`evals/prompts/case.yaml`](../../../evals/prompts/case.yaml)
   (`uv run leaf-dev eval run prompts/patch-review --harness codex --condition both`, or
   `'prompts/*' ... -j 4`) rather than multi-turn workflows. Most layout, visual hierarchy,
   theme, widget, and ergonomic gaps appear on a single authored turn in 3–6 minutes per
   sample instead of 15–30 minutes. Add new prompt templates as variants there when
   testing a new task shape. Reuse saved HTML controls within a campaign so later rounds
   re-author Leaf alone. Reserve full multi-turn workflows for changes that touch comments,
   revisions, or decision delivery.
2. **Operate both live pages like a skeptical user, then read the source and trace.**
   Open the live Leaf and HTML pages in headless Chromium at 1280×800 (yourself or via an
   unblindfolded live critic—Sol, Astra, or Opus). Click every primary control, switch
   views, scroll top to bottom, and attempt the task's decision. Judge the **whole rendered
   experience**, never excluding Leaf's fixed chrome:
   - Click-induced scroll jumps or lost reading position
   - Competing sticky/fixed headers, rails, or nested scrollers
   - Floating panels, thread cards, or comment pins covering content
   - Typography, visual hierarchy, density, and scannability compared with HTML
   - Workflow friction (extra clicks, missing confirmations, buried decisions)

   Then read Leaf's authored HTML/CSS and tool-call timeline beside HTML's: why did the
   Leaf author spend extra calls or pick a worse structure? Classify each gap by owner:
   **Leaf runtime/widget**, **Leaf theme/CSS**, **Leaf instructions**, or **author choice**.

3. **Fix the root cause—subtractive first.** Before adding an instruction, widget option,
   or runtime rule, test whether **removing or relaxing** what got in the author's way
   (a theme rule, a pinned widget header, scroll magic, or a conflicting instruction)
   closes the gap. Prefer one fix in Leaf's code or defaults over prose asking authors to
   work around it.
   - Do not count task-specific layout snippets pasted into package docs, or tweaks to
     eval/report machinery, as hill-climb wins. Fix an eval blocker only far enough to
     unblock the product experiment.
4. **Confirm on fresh authors and deliver a live Leaf triage report.** Re-run fresh Leaf
   authors on the affected task and one dissimilar task against the HTML control (or
   `--base`). Keep a change only when rendered behavior and interaction feel clearly
   improve. End every cycle by rendering and serving a compact Leaf page with
   `leaf-dev eval report --review ... --output-url ...` (serving `evidence/` on a tethered
   static server so every saved output opens live in one click; see `evals/README.md`,
   "Render a report"). Make the page a first-class triage surface rather than a summary
   with a couple of On Mes tacked onto the end:
   - **Suggested changes (primary triage surface):** list every candidate next change or
     open UX call that needs maintainer judgment (core UX, tradeoffs, bigger ideas; use
     side tabs or a deck once there are several so the maintainer can whizz through them).
     Each item pairs the motivating defect (screenshot and link to the saved output that
     surfaced it) with concrete visual previews or same-scale wireframes of the options,
     their code cost, and an `<lf-options>` decision so the maintainer can pick, refine,
     or comment in place.
   - **Changes already made & scorecard:** compact baseline-vs-current pair verdicts, the
     PR link, and before/after visual comparisons (`<lf-eval-cite before=... after=...>`
     plus targeted crops) so the maintainer can preview what landed alongside the live
     Outputs tab.

## Scoping a run

With no run limit, finish one complete cycle and put that live triage report in front of
the user so their taste steers the next cycle before spending more tokens. For longer
runs, fan out across distinct tasks or competing hypotheses rather than repeating `n=2`
splits on one prompt tweak; check in once a real product fix lands or if a pattern points
to a larger design call.

`MODELS` and `JUDGE_MODELS` in `dev/leaf_dev/arms.py` own default author and judge pins.
Sol can run fast diagnostic and critic passes
(`--from RUN --judge discovery --model gpt-6.2-sol` or `--judge pair --model gpt-6.2-sol`);
cross-check with Astra or Opus only when a verdict is close or would change whether a fix
lands. Validate lasting fixes on both harnesses when the failure could depend on harness
behavior.
