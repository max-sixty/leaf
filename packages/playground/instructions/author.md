A form the user fills in, settings they tune on a live preview, or designs they compare
through the same states, sent to you with the form's own button (`lf-playground`).

Write a plain HTML form and put `<lf-playground>` round it and round what follows its
values. Its submit button records the choice. A form with no submit button is for looking.

Let the reader see the result while their hand is still on the control. Someone tuning a
line of type for a book cover needs to see the whole cover, and which word wraps first on
the smaller paperback.

The **preview** shows the result, **choices** change the design, and **presets** set several
at once. **Scene** controls change the conditions a design is seen under, such as the theme
or the sample data, and go in a second form with no submit button, so they are never sent.
Show every design in the same scene, at the same scale and with the same content, with the
real component and its assets where you can.

An existing design stands beside the alternatives as **Existing**, or under its branch's
name, and the version that follows the choices is **Proposed**. A preset that brings the
current one back is called **Match existing**. Set alternatives side by side in a `.lf-compare`,
each with its own radio in its card, and mark the pick with `:has(:checked)`. Where they are
tall, let the reader switch between a scaled overview and actual size.

Keep the controls and the parts being compared still as settings change. Where a state's
words or preview can differ in size, stack every state in one grid cell (`grid-area: 1 / 1`)
with `visibility: hidden` on those not shown, so the box always has the largest one's room.

Name each option in a few words and say what it means and costs in a `<small>` after the
name. Give each `<fieldset>`, option `<label>` and `<lf-playground-preset>` an `id`, so the
reader can comment on it.

Once you have applied a choice, make it the fields' authored values.

Where the reader edits something no control holds, such as filter rows or a graph, keep it
as JSON in a hidden field. The page's script draws an editor from the field's value, and
sets an edit as the reader's own would be: `input.value = JSON.stringify(next)`, then
`input.dispatchEvent(new Event("input", { bubbles: true }))`.
