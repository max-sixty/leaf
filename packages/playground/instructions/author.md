Use `lf-playground` for a form, an interactive comparison or a live preview.
Write the fields as ordinary HTML (text boxes, numbers, dates, ticks), and Leaf
keeps what the reader enters and sends it to you when they submit. In a
comparison or preview, the reader can tune settings, step alternatives through
the same states or drag a width, then pick with the same controls. With
`explore` the reader can try settings without making a choice. You can use
`lf-options` when still pictures and words let the reader judge each option.

## What the reader is deciding

Let the reader see the result while their hand is still on the control.
Someone tuning a line of type for a book cover needs to see the whole
cover. Which word wraps first on the smaller paperback? A single
control for scale can help them explore quickly if they can also see
the type sizes in points that will go to the printer.

The **preview** shows the result. **Choices** change the design.
**Presets** set several choices at once. **Scene** controls change the
conditions you see it under, such as the theme or which row has focus.
Show every design in the same scene, at the same scale and with the same
content. Use the real component with its own assets and behaviour where possible.

When changing an existing design, put it beside the alternatives. Label
the current version **Existing** or use its branch name, such as `main`.
Label the version that follows the choices **Proposed**. Call a preset
that reproduces the current design **Match existing**. With several
alternatives, give each a descriptive name. A single preview needs no
comparison labels.

Keep the controls and the parts being compared still as settings change
(`references/page-margins-and-layers.md`, "Space for changing text").
Whole pages can run in
`<lf-sample window>` (`references/live-samples.md`), and `lf-motion` can
play several animations in sync.

## Arrange the comparison

Put a single-screen tuning or design tool's `lf-group` inside
`<main class="layout-workspace">` (`references/page-layout.md`) with a single
stage container so the preview and controls fill the window (especially with
`controls="rail"`). Use `data-width="available"` when embedding a playground
inside a longer document.
The surrounding `lf-group` asks the question. Put controls beside what they
change. Direct stage children stay unwrapped inside `<lf-playground>`; the
`lf-playground` registry entry covers `<aside>`, `<form method="dialog">`, and
radio-capsule rules. Add `controls="rail"` for narrow or fluid stages, and omit
it for wide fixed-width comparisons. A preview that adapts to its width with
`@container` gives itself a container.

Let the reader compare alternatives together and inspect one closely.
For tall alternatives, let them switch between a scaled overview and
actual size. Give each alternative its own radio in its card, so the
reader picks it where they see it, and show the selection on the design
itself with `:has(:checked)`. Clicking the body of a card
with a single radio selects it. Other controls stay operable.
Keep a setting separate when the reader might want it with any design.
Give each `<fieldset>`, option `<label>` or card, and
`<lf-playground-preset>` its own `id` (not just the inner `<input>`) so the
reader can comment directly on each control or option.
Name each option in a few words, and say what it means and costs in a
`<small>` after the name, as in `<label id="width-wide"><input type="radio"
name="width" value="wide"> Always wide <small>114 characters. Code: one
rule.</small></label>`. On pointer devices, an option in a `<fieldset>` inside
`<aside>` or `<form method="dialog">` keeps those words out of its capsule and
shows them in a tooltip on hover or keyboard focus; on touch screens and print
they stay visible inline. To explain
a setting, write its name in its legend as an `lf-gloss`: the reader points at
the name to read the explanation, or presses it to keep it open.

## What reaches the agent

Only submission records a choice. Put Scene controls in a direct
`<form method="dialog">` so Leaf leaves them out of submission and Reset.
For example, a sample journey belongs in Scene when the reader sets fares,
and in Choices when the reader picks a trip.

Add `explore` on `<lf-playground>` when the reader is inspecting appearance
across options rather than recording a choice.

Name submitted fields with lowercase letters, digits and hyphens,
starting with a letter or digit. Range and number inputs send numbers,
checkboxes send booleans, multiple selects send arrays, and other fields send
strings. File inputs send nothing, nor do fields for a password, a card number,
its security code or a one-time code (`autocomplete="cc-number"`, `cc-csc` or
`one-time-code`). A radio group with no
selection and an empty number box send `null`, and a number box can send a
number outside its `min` and `max`. Place `<output for="NAME">` beside the
label. For a working CSS preview see the `lf-playground` example in `leaf page reference <page>`.

A submission also lists in `changed` the fields and slices whose value differs from the
authored default. The others stand as the page set them: go ahead with those and name them
in your reply. So start only the settings of one thing, such as a gap and a type size, on
what you propose. Where each row needs a decision, write radio buttons with none picked,
since an unticked box looks the same whether the reader decided or not.

Write the task to carry out in `lf-playground-output` as ordinary HTML (its
registry entry covers line breaks), unless a child widget sets the instruction.
Say where the result belongs and how to check it. Reset restores the fields'
authored defaults. After applying the recorded choice, set those defaults
to the chosen settings so the design stays visible.

## Stateful previews

Stage CSS can transition smoothly between field values using `var(--lf-motion-mark)`
and `var(--lf-motion-ease)`, disabled under `prefers-reduced-motion: reduce`.

A preview that computes results from the fields needs only a page script that
reads `data-lf-playground-field-NAME` on `<lf-playground>`
(`references/page-behavior.md`, "Follow widget state").

Where the user edits something a field can't hold, such as filter rows or a graph, write a
declared page widget (`page/registry.json` + `page/widgets/<tag>.js`,
`references/extending-leaf.md`) inside `<lf-playground>`. It submits that data as a
structured slice through `PlaygroundShare` and `PlaygroundMessage`, imported from
`/widgets/lf-playground.js`:

- Read `{ values, instruction, chosen, choosable }` reactively through
  `reads: { playground: { provider: PlaygroundShare, optional: true } }`; the widget can
  mount before its playground does, so a required read fails the widget there.
- Declare structured slices in that read, with
  `report: () => ({ slices: { filters: { default: DEFAULT_FILTERS } } })`. Add
  `editor: "query-editor"` when a slice has an interactive editor whose focus should stay
  independent of the previews, keep slice names distinct from field names, and leave
  `name` off slice editor controls. Add `actions: true` in `report` when the widget draws
  its own Submit/Undo and Reset controls (omitting Leaf's footer bar and leaving
  `<lf-playground-output>` inline), and mark its submit button with
  `data-lf-playground-choose` so Leaf anchors its `[1]` shortcut badge there.
- Update slices with `$.send(PlaygroundShare, PlaygroundMessage.SetValues({ values: { filters: next } }))`,
  set the submitted instruction with
  `$.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text: instruction }))`,
  and submit, withdraw, or reset with `PlaygroundMessage.Choose()` and
  `PlaygroundMessage.Reset()`.

For structured values, point `contract` on `lf-playground` at a `$data.contracts`
entry in `page/registry.json`.

Store user-edited data (filter rows, graph nodes) as one view-independent slice with
stable item keys, endpoint-keyed relations, and display-independent item decisions
(`accepted`, `rejected`, or `undecided`). Convert canvas or SVG pointer input to model
coordinates with a matching keyboard route, and dispatch `lf-layout` after geometry
changes.

Before handoff, verify that previews and measurements match values, the standalone
instruction reads on its own, fixtures are local, and decisions survive Reset and reload.
