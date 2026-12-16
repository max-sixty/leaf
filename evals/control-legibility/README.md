# Control legibility

Do Leaf's real controls and UI idioms read as what they do to someone seeing the app for
the first time? Leaf shows a symbol wherever a standard one exists (`browser/AGENTS.md`,
"Controls are few and quiet") and uses compact idioms like margin marks, inline choices,
and a floating leaf bar. This experiment captures real rendered Leaf views in place and
tests a cold vision reader (given zero Leaf documentation) in two complementary ways on
every view:

1. **Numbered-control reading in context (`reading`).** Shows the view with
   collision-free magenta numbers on every visible interactive control and asks what
   clicking each one appears to do before hovering. The judge checks each reading
   against the control's live DOM accessible name and flags misreadings, unclear
   controls, and **same-view collisions** (two distinct controls read as the same
   action).
2. **Cold task discovery (`discovery`).** Shows the same view clean and unnumbered and
   asks concrete lay-user tasks ("Throw away your unsaved edits", "Jump to the passage
   this comment thread is about", "Open the panel showing items waiting on you"). The
   judge verifies each click description visually against the aligned numbered capture,
   catching invisible or non-idiomatic affordances that a numbered sweep misses.

## Run

```sh
pnpm run eval:legibility -- --repeat 3
pnpm run eval:view
```

The command first runs `evals/control-legibility/views.py` to serve real example pages
from this working tree through `leaf_dev.visits` and `leaf_dev.states`, capture both
clean and numbered screenshots into `.tmp/control-legibility/`, and write `tests.json`
with live DOM ground truth. Promptfoo then evaluates every view on the host's Claude
login (`MODELS` and `JUDGE_MODELS` in `dev/leaf_dev/arms.py`).

To capture the views alone without calling any model:

```sh
uv run python evals/control-legibility/views.py
```

## Views

- `thread-panel` (`ship-review`, `floating_thread`): floating panel thread header
  (`Back to Threads`, `Show on page`, `Expand`, `Resolve thread`, `Close`), per-message
  actions (`Add reaction`, `Copy link to message`, `Copy as Markdown`), inline choices
  and `Done`, `Dictate`, and the bottom leaf badge.
- `thread-card-edit` (`review-a-plan`, margin card with open message rewrite):
  `Open in panel`, `Dismiss thread view`, `Discard`, `Save`, and `Dictate` in real
  margin context — directly testing Undo/Discard vs Dismiss/Close collisions.
- `on-me-panel` (`ship-review`, On Me panel open over the document): `Show` locate
  buttons, inline choices + `Done` + `Discuss`, panel tabs (`Menu`, `On Me`,
  `On Claude`, `Threads`), `Group On Me` arrange chooser, `Close`, bottom `Next On Me`,
  and the leaf button.
- `find-bar` (`review-a-plan`, page search with a visible highlighted match):
  `Previous match`, `Next match`, `Close search`, and `Page menu` in search context.
- `page-surface` (`ship-review`, `leaf_folded`): margin comment marks, group `Comment`
  mark, page-level `<lf-options>` picks, and the folded corner leaf with badge and news
  dot.

## Reading the results

- `legible`: fraction of numbered controls in the view read as their actual action.
- `symbol_legible`: same fraction restricted to non-worded controls (icons, marks,
  checkboxes, and badge-only buttons), so worded tabs do not mask symbol failures.
- `collision_free`: `1` when no two distinct controls in the view were read as the same
  action, `0` when a same-view collision occurred (which also fails the row).
- `discovery`: fraction of cold user tasks on the clean screenshot that landed on the
  intended control rather than clicking the wrong control or failing to find one.

Readings vary from run to run; repeat (`--repeat 3`) and act on failures that recur.

## Parts

- `views.py`: drives real Leaf states, extracts live DOM accessible names and visible
  labels, places collision-free callout badges, validates every discovery task target
  against live controls, and writes clean/numbered PNGs plus `tests.json`.
- `provider.mjs`: cold vision reader (`reading` and `discovery` modes).
- `grade.mjs`: grades readings + same-view collisions and visually verifies discovery
  answers against the aligned numbered capture.
- `promptfooconfig.yaml`: Promptfoo wiring over `.tmp/control-legibility/tests.json`.
