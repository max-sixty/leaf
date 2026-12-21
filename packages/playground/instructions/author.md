Use `lf-playground` for an interactive comparison or live preview: the reader tunes
settings, steps alternatives through the same states or drags a width, and picks with the
same controls. `lf-options` is enough where still pictures and words let them judge each
option.

## What the reader is deciding

Let the reader see the result while their hand is still on the control. Someone tuning a
line of type for a book cover needs to see the whole cover, and the type sizes in points
that will go to the printer.

The **preview** shows the result. **Choices** change the design. **Presets** set several
choices at once. **Scene** controls change the conditions you see it under, such as the
theme or which row has focus. Show every design in the same scene, at the same scale and
with the same content, using the real component with its own assets and behaviour where
possible.

When changing an existing design, put it beside the alternatives, labelled **Existing** or
with its branch name, such as `main`, and label the version that follows the choices
**Proposed**. Call a preset that reproduces the current design **Match existing**. Give
several alternatives a descriptive name each. A single preview needs no label.

Keep the controls and the parts being compared still as settings change
(`references/page-margins-and-layers.md`, "Space for changing text"). Whole pages can run
in `<lf-sample window>` (`references/live-samples.md`), and `lf-motion` can play several
animations in sync.

## Arrange the comparison

The surrounding `lf-group` asks the question. For a tool that fills one screen, put that
group inside `<main class="layout-workspace">` and wrap the stage in one container; inside
a longer document, give the playground `data-width="available"`. `controls="rail"` suits a
narrow or fluid stage, and the bar a wide comparison. A `.lf-compare` container keeps the
headers and previews of alternatives level. A preview that adapts to its width with
`@container` gives itself a container.

Let the reader compare alternatives together and inspect one closely; let them switch tall
ones between a scaled overview and actual size. Give each alternative its own radio in its
card, so the reader picks it where they see it, and show the selection on the design itself
with `:has(:checked)`. Clicking the body of a card with a single radio selects it. Keep a
setting separate when the reader might want it with any design.

Give each `<fieldset>`, option `<label>` or card, and `<lf-playground-preset>` its own `id`,
so the reader can comment on it. Name each option in a few words, and say what it means and
costs in a `<small>` after the name, as in `<label id="width-wide"><input type="radio"
name="width" value="wide"> Always wide <small>114 characters. Code: one
rule.</small></label>`; in the controls bar those words show as a tooltip. To explain a
setting, write its name in its legend as an `lf-gloss`.

## What reaches the agent

Only submission records a choice. A control whose value isn't part of the answer belongs in
the Scene form, which Leaf leaves out of submission and Reset: a sample journey is Scene
when the reader sets fares, and a choice when the reader picks a trip.

Name submitted fields with lowercase letters, digits and hyphens, starting with a letter or
digit. Range and number inputs send numbers, checkboxes send booleans, multiple selects
send arrays, and other fields send strings. A radio group with no selection sends `null`.

Write the task to carry out in `lf-playground-output` as ordinary HTML. Say where the
result belongs and how to check it. Reset restores the fields' authored defaults, so after
applying the recorded choice, set those defaults to the chosen settings.

A preview that needs a script, or lets the user edit something a field can't hold, is
described in `leaf page reference <page> lf-playground`, "Stateful previews".

Before handoff, verify that previews and measurements match values, the standalone
instruction reads on its own, fixtures are local, and decisions survive Reset and reload.
