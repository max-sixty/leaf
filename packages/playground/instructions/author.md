Use `lf-playground` when the user compares live candidates, tunes a configuration, or
does both. Put it in the `lf-group` whose `label` asks the question
(`references/authoring-on-me.md`, "On the page"), and give it room with
`data-width="available"` (or place the group as a workspace body;
`references/page-layout.md`). Use `lf-options` for a fixed choice needing no controls
or composed preview, comments/`lf-diff` for prose or source critique, and before/after
captures for static visible changes. Keep single-page scripts inline; reusable widgets
belong in a package (`references/packages.md`).

## Shape the instrument

Build a playground as a design tool rather than a settings form:

- **The subject leads.** Show what the user is deciding at real size and in real
  surroundings. Keep the premise brief; leave visible preview facts in the preview and
  put substantial optional appendices in a disclosure.
- **Controls speak in shipped values.** Use the real units the build receives (px, ms,
  opacity, threshold) or display the resulting shipped value beside a relative control.
  For curves, stacks, or structured ranges, draw a direct instrument backed by a
  contributor slice ("Stateful previews").
- **Outcomes move with settings.** Show what each change causes (alert counts, panel
  widths, budget status) beside the control, updating live.
- **Keep controls still and reachable.** Never place controls below a variable-height
  preview. For a resizing shared preview, hold its frame to its tallest state and keep
  any status line above it to one non-wrapping line (or below the frame).

## Layout and controls

Put shared controls in a direct `<aside>` child so Leaf keeps them sticky and docks
Reset, Instruction, and Submit beside them:

- **Toolbar (`controls="toolbar"`):** Use when candidates need the full width. `<aside>`
  renders as a sticky top bar above a frameless stage, where inline `<fieldset>` radios
  (wrapping their `<input type="radio">`) and `<button type="button" aria-pressed="…">`
  toggles share one segmented toggle face.
- **Right rail (default):** Omit `controls` for multi-parameter tuning forms so
  `<aside>` sits in a sticky right rail (stacking sticky on top on narrow screens).
- **Per-item controls:** When tuning several independent items against measurements,
  put each item's controls beside its row in the preview and keep only shared settings
  in `<aside>`.

When 4+ tall visual candidates stack past one viewport and seeing their overall shape
move together matters (for example across a scrubbed width), add a `1:1` / `Overview`
toggle (`button[aria-pressed]`) in the toolbar:

```css
#my-playground[data-view="overview"] .candidates {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
#my-playground[data-view="overview"] .candidate-frame {
  zoom: 0.58;
}
```

## Candidates, cardinality, and details

- **One selection surface.** Give each candidate in the preview its own radio (clicking
  any noninteractive area of a single-radio card selects it, while inner controls stay
  operable). Do not duplicate the candidate selector in `<aside>`, and style the chosen
  card in page CSS (e.g. `:has(:checked)` with `--lf-accent`).
- **Align side-by-side candidates.** Arrange cards so names, notes, and drawings start
  level across a row regardless of text wrapping, while each drawing keeps its natural
  height. Mount A/B candidates with identical starting content and settings.
- **Keep cardinality low.** Put mutually exclusive whole designs in candidate radios
  with coherent defaults settled per candidate. Expose a separate control in `<aside>`
  only when it is an independent axis applying to every candidate and visibly changing
  the preview.
- **Explain non-obvious options on hover.** Whenever a parameter or choice needs more
  context than its label (breakpoints, cutoffs, modes, trade-offs), put `<div popover>`
  directly inside its `<label>` or `<legend>`. Leaf opens it on hover/focus (below in a
  toolbar, beside in a rail) and adds an info button to pin it open.
- **Use presets only for multi-parameter combinations.** Never mirror candidate names.
  Set every field a preset's look depends on, verify it in both colour schemes, and name
  it for its outcome (`Compact`, not `Preset 2`).

## Decision fidelity

Wrap the real component, document, or generated output rather than redrawing it in
markup; load companion assets from `vendor/` or `leaf page media`
(`references/authoring-evidence.md`). Use realistic product copy inside previews and
keep prototype commentary outside.

When changing an existing interface, include today's state as a labeled baseline, copy
unchanged controls, words, icons, tokens, and states from product files, and change
only what is under review — never substitute emoji or Unicode symbols for icons. Mount
interactive components through their real entry point (or `<lf-sample window>` for
whole-page/Leaf-interface candidates; `references/live-samples.md`) so listeners, focus,
and lifecycle remain live. For animation comparisons, compose `lf-motion` inside the
preview as `motion`'s author instructions describe.

## Fields, CSS reflection, and output

Submitted fields are native `input`, `select`, or `textarea` elements with lowercase
hyphenated `name`s (`[a-z0-9-]`). Mark page-local inspection controls (test cases,
viewport scrubbers, zoom toggles) or their container with `data-local` (using distinct
radio `name`s from submitted fields) so they stay sticky inside `<aside>` without
joining submitted values; switching a case keeps the configuration, applying a preset
keeps the case, and every candidate shows the same case. Include data in submitted
configuration only when editing that data is the task. Range/number inputs submit
numbers, checkboxes submit booleans, `<select multiple>` submits an array, other fields
submit strings, and unchecked radio groups submit `null`. Give every label, fieldset,
radio label, candidate card, and preset an `id` so comments anchor to it. Place
`<output for="NAME">` beside its `<label>`, not inside it.

From first paint (and mirrored onto `<lf-sample>` roots), Leaf reflects each field onto
`lf-playground` as `--playground-NAME` (numbers bare, text quoted for `content`) and
`data-playground-NAME` (space-separated for `<select multiple>`):

```css
.candidate {
  border-radius: calc(var(--playground-radius) * 1px);
}
#my-playground[data-playground-compact="true"] .candidate {
  padding: var(--lf-sp-2);
}
```

`lf-playground-output` carries the task instruction sent on submit: name the target,
where the change goes, and how to verify it afterward. After submitting, the button
reads **Undo choice** while values and instruction match the saved choice; editing
either restores submit, and Undo withdraws the choice while keeping working values.
Unsubmitted `tune` edits reach thread messages as `unsent`.

After applying a submitted configuration, author each field at the chosen value so the
playground stays open as a record; Reset returns to that record while further edits
read as working values.

## Stateful previews

Write preview logic in an inline `<script type="module">` (`references/page-behavior.md`).
`playground.values` returns the immutable record of fields and declared slices (or
`undefined` before first draw). Declare structured slices via
`playground.slices = { filters: { default: DEFAULT_FILTERS, editor: "query-editor" } }`
(keep visual candidates outside `editor` so their focus stays put, keep slice names
distinct from field names, and leave `name` off slice editor controls). Write slices
with `playground.values = { filters: next }` and set `playground.instruction` to plain
text when generating the instruction in script. Wrap setup in `whileInterfaceConnected`
so first paint waits and slices re-declare on reconnect:

```html
<script type="module">
  import { whileInterfaceConnected } from "/runtime/widget-api.js";
  import { keepsText } from "/runtime/lib/keeps.js";

  const FIRED = { 0.5: 31, 1: 12, 2: 4 };
  const playground = document.getElementById("alert-playground");

  whileInterfaceConnected(playground, (signal) => {
    const draw = () => {
      const { values } = playground;
      if (!values) return;
      keepsText(
        document.getElementById("alert-5xx-outcome"),
        `Would have fired ${FIRED[values["5xx-threshold"]]} times`,
      );
      playground.instruction = `Set payments-5xx-rate to over ${values["5xx-threshold"]}% and show me the config diff.`;
    };
    playground.addEventListener("change", draw, { signal });
    draw();
  });
</script>
```

To replace Leaf's action bar, write `<button type="submit">` and optional
`<button type="reset">` inside `lf-playground`. For structured values, point `contract`
on `lf-playground` at a `$data.contracts` entry in `page/registry.json`. Store
user-edited data (rows, graph nodes) as one view-independent slice with stable keys,
dispatch `lf-layout` after geometry changes, and keep native inputs mounted without
rewriting unchanged values.

Before handoff, verify comparison, submission, Reset, reload, and `leaf page export
--runtime`: previews and measurements match values, the standalone instruction makes
sense on its own, and decisions survive Reset and reload.
