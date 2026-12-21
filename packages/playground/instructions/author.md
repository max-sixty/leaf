Use `lf-playground` for an interactive comparison or live preview. The reader
can tune settings, step alternatives through the same states or drag a width,
then pick with the same controls. With `explore` the reader can try settings
without making a choice. You can use `lf-options` when still pictures and words
let the reader judge each option.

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
change. Set side-by-side alternatives in a `.lf-compare` container (its
vocabulary entry says how) so their headers, captions and previews stay
level when one wraps. Direct stage children stay unwrapped inside `<lf-playground>`; the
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
checkboxes send booleans, multiple selects send arrays, and other fields
send strings. A radio group with no selection sends `null`. Place
`<output for="NAME">` beside the label. For a working CSS preview see
the `lf-playground` example in `leaf page reference <page>`.

Write the task to carry out in `lf-playground-output` as ordinary HTML (its
registry entry covers line breaks).
Say where the result belongs and how to check it. Reset restores the fields'
authored defaults. After applying the recorded choice, set those defaults
to the chosen settings so the design stays visible.

## Stateful previews

Stage CSS can transition smoothly between field values using `var(--lf-motion-mark)`
and `var(--lf-motion-ease)`, disabled under `prefers-reduced-motion: reduce`.

A preview that computes results from the fields needs only a page script that
reads `data-lf-playground-field-NAME` on `<lf-playground>` and observes it with
`{ attributes: true }` (`references/page-behavior.md`, "Follow widget state").

Where the user edits something no control holds, such as filter rows or a graph, hold it as
JSON in a hidden field, `<input type="hidden" name="filters" value='[…]'>`. The page script
draws an editor from `data-lf-playground-field-filters` and records an edit as a user's own
would be:

```js
const input = playground.querySelector("[name=filters]");
input.value = JSON.stringify(next);
input.dispatchEvent(new Event("input", { bubbles: true }));
```

Presets, Reset, Undo, reload and submission then treat it as any other field. Put the editor
in `<aside>` with the other controls, and leave `name` off its own controls. Store the data
independently of how it is drawn, with stable item keys. Convert canvas or SVG pointer input
to model coordinates with a matching keyboard route, and dispatch `lf-layout` after geometry
changes. Write the part of the instruction the data decides into an element of its own inside
`lf-playground-output`.

Before handoff, verify that previews and measurements match values, the standalone
instruction reads on its own, fixtures are local, and decisions survive Reset and reload.
