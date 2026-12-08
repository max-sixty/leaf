Use `lf-playground` when the user compares live candidates (including a simulation whose
states or views the reader switches beside the choice), tunes a configuration, or
does both. Put it in the `lf-group` whose `label` asks the question
(`references/authoring-on-me.md`, "On the page"), and give it room with
`data-width="available"` (or place the group as a workspace body;
`references/page-layout.md`). Use `lf-options` for a fixed choice needing no controls or
composed preview, comments/`lf-diff` for prose or source critique, and before/after
captures for static visible changes.

## Shape the instrument

Build a playground as a design tool rather than a settings form:

- **The subject leads.** Show what the user is deciding at real size and in real
  surroundings. Keep the premise brief and leave visible preview facts in the preview.
- **Controls speak in shipped values.** Use the real units the build receives (`px`,
  `ms`, opacity, threshold) or show the resulting shipped value beside a relative
  control. For curves, stacks, or structured ranges, draw a direct instrument backed by
  a contributor slice ("Stateful previews").
- **Outcomes move with settings.** Show what each change causes (alert counts, panel
  widths, budget status) beside the control, updating live.
- **Keep controls and candidates still.** Place controls beside or above the preview,
  hold a shared preview's height across states (`references/page-layout.md`, "Space for
  changing text"), and keep any status line above it to one non-wrapping line (or below
  the frame).

## Layout and controls

Put shared tuning controls in a direct `<aside>` child so Leaf keeps them sticky and
docks Reset, Instruction, and Submit beside them; omit `<aside>` when there are no
shared controls:

- **Toolbar (`controls="toolbar"`):** Use when candidates need the full width. Shared
  `<aside>` options and actions sit sticky above the stage in one Choice frame, with a
  direct `<form method="dialog">` child lifted above it as a detached Preview lens.
  Write small option and state sets as `<fieldset>` radios (wrapping `<input
  type="radio">`) or `<button type="button" aria-pressed="…">` toggles, reserving
  `<select>` for long lists.
- **Right rail (default):** Omit `controls` for multi-parameter tuning forms so
  `<aside>` sits in a sticky right rail (stacking sticky on top on narrow screens).
- **Per-item controls:** When tuning several independent items against supplied
  measurements, put one comparison row per item in the preview — keeping prior and
  working settings, outcomes, and supplied alternatives beside its controls (and
  preserving that comparison in the final record) — and keep only shared settings in
  `<aside>`.

When 4+ tall visual candidates stack past one viewport and comparing their overall shape
together matters, add a `1:1` / `Overview` `button[aria-pressed]` toggle in the toolbar
that switches the candidate grid to 2 columns with `zoom`.

## Candidates, cardinality, and details

- **One selection surface.** Give each candidate in the preview its own radio (clicking
  any noninteractive area of a single-radio card selects it while inner controls stay
  operable), keeping candidate selection out of `<aside>` and styling the chosen card in
  page CSS (e.g. `:has(:checked)` with `--lf-accent`).
- **Align side-by-side candidates.** Arrange cards (e.g. CSS `subgrid` rows) so names,
  notes, and drawings start level across a row regardless of text wrapping, while each
  drawing keeps its natural height. Mount A/B candidates with identical starting content
  and settings.
- **Keep cardinality low.** Put mutually exclusive whole designs in candidate radios
  with coherent defaults settled per candidate. Expose a separate control in `<aside>`
  only when it is an independent axis applying to every candidate and visibly changing
  the preview.
- **Explain non-obvious options on hover.** Put a `<div popover>` directly inside the
  `<label>` or `<legend>` for breakpoints, cutoffs, modes, or trade-offs that need more
  context than a label.
- **Use presets for multi-parameter combinations.** Reserve presets for composed
  settings rather than one-to-one copies of candidate radios, setting every field the
  preset's look depends on, verified in both colour schemes, and named for its outcome
  (`Compact`, not `Preset 2`).

## Decision fidelity

Wrap the real component, document, or generated output rather than redrawing it in
markup; load companion assets from `vendor/` or `leaf page media`
(`references/authoring-evidence.md`). Show each candidate's controls and distinguishing
states directly, wire interactions where trying them tells more than static states, use
realistic product copy for visible and accessible text, and keep prototype commentary
outside.

When changing an existing interface, include today's state as a labeled baseline, copy
unchanged controls, words, real SVG/asset icons (rather than emoji or Unicode
substitutes), tokens, and states from product files, and change only what is under
review. Mount interactive components through their real entry point so listeners, focus,
and lifecycle remain live. Embed whole-page or Leaf-interface candidates in
`<lf-sample window>` inside the preview (`references/live-samples.md`), keeping
comparison labels and outer controls outside the samples, and compose `lf-motion` for
animation comparisons (`motion`'s author instructions).

## Fields, CSS reflection, and output

Submitted fields are native `input`, `select`, or `textarea` elements with lowercase
hyphenated `name`s (`[a-z0-9-]`). Put page-local inspection controls (states, test cases,
viewport widths) in a direct `<form method="dialog">` child so Leaf excludes them from
submitted values and Reset: switching a case keeps the configuration, applying a preset
keeps the case, and every candidate shows the same case. Include data in submitted
configuration only when editing that data is the task. Range/number inputs submit
numbers, checkboxes submit booleans, `<select multiple>` submits an array, other fields
submit strings, and unchecked radio groups submit `null`. Give every label, fieldset,
radio label, candidate card, and preset an `id`, and place `<output for="NAME">` beside
its `<label>`, not inside it.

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
where the change goes, and how to verify it afterward. Omit it when a child widget sets
the instruction through `PlaygroundShare` (Leaf synthesizes the instruction popover from
that text). After applying a submitted
configuration, author each field at the chosen value so the playground stays open as a
record beside what came of it, labeling any later change as working state while Reset
returns to the record.

## Stateful previews

Write stateful preview logic as a declared page widget (`page/registry.json` +
`page/widgets/<tag>.js`, `references/page-behavior.md`) placed inside `<lf-playground>`.
Import `PlaygroundShare` and `PlaygroundMessage` from `/widgets/lf-playground.js`:

- Read `{ values, instruction }` reactively through
  `reads: { playground: { provider: PlaygroundShare, optional: true } }`; the widget can
  mount before its playground does, so a required read fails the widget there.
- Declare structured slices by reporting `{ slices: { filters: { default: DEFAULT_FILTERS } } }`
  (add `editor: "query-editor"` when a slice has an interactive editor whose focus should
  stay independent of visual candidates, keep slice names distinct from field names, and
  leave `name` off slice editor controls).
- Update slices with `$.send(PlaygroundShare, PlaygroundMessage.SetValues({ values: { filters: next } }))`
  and set the submitted instruction with
  `$.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ instruction }))`.

```js
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const FIRED = { 0.5: 31, 1: 12, 2: 4 };

const AlertOutcome = Html.component({
  name: "page/AlertOutcome",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: { playground: { provider: PlaygroundShare, optional: true } },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const threshold = h.reads.playground?.values?.["5xx-threshold"] ?? 1;
    const count = FIRED[threshold] ?? 0;
    return h.p.text(`Would have fired ${count} times`);
  },
});

export default defineWidget("lf-alert-outcome", AlertOutcome);
```

`<lf-playground-preset>` targets declared slices alongside form fields. For structured
values, point `contract` on `lf-playground` at a `$data.contracts` entry in
`page/registry.json`.

Store user-edited data (filter rows, graph nodes) as one view-independent slice with
stable item keys, endpoint-keyed relations, and display-independent item decisions
(`accepted`, `rejected`, or `undecided`). Convert canvas or SVG pointer input to model
coordinates with a matching keyboard route, and dispatch `lf-layout` after geometry
changes.

Before handoff, verify that previews and measurements match values, the standalone
instruction reads on its own, fixtures are local, and decisions survive Reset and reload.
