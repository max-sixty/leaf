# Control legibility

Do Leaf's real controls and UI idioms read as what they do to someone seeing the app for
the first time? Leaf shows a symbol wherever a standard one exists (`browser/AGENTS.md`,
"Controls are few and quiet") and uses compact idioms like margin marks, inline choices,
and a floating panel ending in the icon. This experiment captures real rendered
Leaf views (`VIEWS` in `views.ts`) and runs two checks on every view against a cold
vision reader with zero Leaf documentation:

1. **Numbered-control reading (`reading`).** Shows the magenta-numbered capture and asks
   what clicking each control appears to do before hovering. The judge compares each
   reading against the control's live Chromium accessibility-tree name and flags
   misreadings, unclear controls, and same-view collisions (two distinct controls read
   as the same action).
2. **Cold task discovery (`discovery`).** Shows the aligned unnumbered capture and asks
   lay-user tasks. The judge verifies each click description visually against the
   numbered capture, catching affordances that users cannot spot without numbers.

## Run

```sh
pnpm run eval:legibility --repeat 3
EVAL_HARNESS=antigravity pnpm run eval:legibility --repeat 3
pnpm run eval:view
```

Running `eval:legibility` captures the views from this working tree into
`.tmp/control-legibility/` via `views.ts`, then runs Promptfoo on the host's signed-in
login (`models` and `judge_models` in `dev/arms.json`) and writes `results.json`
there. Set `EVAL_HARNESS` and `EVAL_JUDGE_HARNESS` to `claude-code`, `codex` or
`antigravity` to select the reader and judge harnesses
(`dev/ts/lib/harnesses/ask.ts`). To capture screenshots and `tests.json` without calling
any model:

```sh
bun evals/control-legibility/views.ts
```

## Reading the results

- `legible`: share of numbered controls in the view read as their actual action.
- `symbol_legible`: same share restricted to controls with no visible words inside them
  (icons, marks, checkboxes, and badge-only buttons), so worded controls do not mask
  symbol failures.
- `collision_free`: `1` when no two distinct controls in the view were read as the same
  action, `0` otherwise (which fails the row).
- `discovery`: share of cold user tasks on the unnumbered capture that landed on an
  accepted target rather than clicking the wrong control or failing to find one.

Readings vary from run to run; repeat (`--repeat 3`) and act on failures that recur.
