Use `lf-playground` for an interactive comparison or live preview. The reader tunes
settings, steps alternatives through the same states or drags a width, then picks with
the same controls. With `explore` they look without choosing. `lf-options` does where
still pictures and words let the reader judge each option.

Let the reader see the result while their hand is still on the control. Someone tuning a
line of type for a book cover needs to see the whole cover, and which word wraps first on
the smaller paperback.

The **preview** shows the result, `<aside>` holds the **choices** that change the design,
and **presets** set several at once. A direct `<form method="dialog">` holds **Scene**
controls, which change the conditions a design is seen under, such as the theme or the
sample data, and are never sent. Show every design in the same scene, at the same scale and
with the same content, with the real component and its assets where you can.

An existing design stands beside the alternatives as **Existing**, or under its branch's
name, the version that follows the choices is **Proposed**, and a preset called **Match
existing** brings the current one back. Set alternatives side by side in a `.lf-compare`,
each with its own radio in its card, and mark the pick with `:has(:checked)`. Where they are
tall, let the reader switch between a scaled overview and actual size.

Keep the controls and the parts being compared still as settings change. Where a state's
words or preview can differ in size, stack every state in one grid cell (`grid-area: 1 / 1`)
with `visibility: hidden` on those not shown, so the box always has the largest one's room.

Name each option in a few words and say what it means and costs in a `<small>` after the
name. Give each `<fieldset>`, option `<label>` and `<lf-playground-preset>` an `id`, so the
reader can comment on it.

A tool that is the whole page goes, in its `lf-group`, in `<main class="layout-workspace">`,
and one inside a longer page takes `data-width="available"`.

Only what the reader submits reaches you. Write the task to carry out in
`lf-playground-output`, so that it reads on its own: what to do, where the result belongs
and how to check it. Once you have applied a choice, make it the fields' default.

A script that computes from the settings reads `data-lf-playground-field-NAME` on the
`lf-playground`, and watches it with a `MutationObserver` given `{ attributes: true }`.
