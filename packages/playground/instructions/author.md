Use `lf-playground` for a form, an interactive comparison or a live preview. Put it
round an ordinary `<form>` and whatever follows its values, in the page's own layout and
with its own script. `lf-options` suits one question the reader can judge from all
options shown together as still pictures, drawings or words.

## Choices and view

What the reader is deciding goes in the form that is sent. How they see the preview,
such as its width, its theme, which case it shows, a replay of its motion or whether all
candidates appear together, is the view, in a form of its own that is never part of the
answer.

A preset is a bundle: it sets several choices together, for a whole proposal that no
single option gives.

Mark the answer you advise as in any question, with the class `lf-recommended` on its name:
an option's, or a preset's where you advise the whole bundle.

## What reaches you

The example's button sends:

```json
{
  "values": { "surface": "plain", "radius": 12 },
  "changed": ["surface"]
}
```

`values` holds the enabled, named fields of that form, an empty one as `""`, or as
`null` for a number, or a radio group or select with none picked. `changed` lists the
fields that differ from what the reader last sent, or from what the page started them on
where they have sent none. It doesn't say what the reader
decided: go ahead with the others, which the reader may never have looked at, and name
them in your reply. Give starting values only to the settings of one thing, such as a
gap and a type size. Where you need a decision on each row, write radio buttons with
none picked.

Leaf sends the form itself, past a handler's `preventDefault()`, so only the browser's
validation, such as `required` or `setCustomValidity`, holds it back. Leaf then takes
the reader to the first such field, opening a fold or tab around it. What no field
holds, such as the order of a list, can go as JSON in a hidden field, with a bubbling
`input` event from it on each change. A value your script writes after its first run, as
once a `fetch` returns, counts as a change. In page state, `scripted` names the settings
your script worked out, not the reader.

## Drawing the choices

The reader compares drawings, so draw each option where they pick it: in its own
`<label>`, and in a preset's button. In Leaf's layout (`controls`) only a small one fits
there, such as a color, a typeface or a line of text. Leave the rest to the preview, or
set the options out in a layout of your own. Mark a drawing that holds words
`aria-hidden="true"`, or they read as part of the option's name in the answer. The reader should be able to see the
settings and the preview together.

CSS reads a setting from `--lf-playground-field-NAME`, which holds the value set nearest
the drawing, so one set of rules draws the preview, every option and a part that shows
one state, such as Existing. An `lf-chart` whose `for` names the playground draws from
its settings with no script of yours, and follows a preset once it is pressed. A script draws any other preview from the
`data-lf-playground-field-NAME` attributes (`references/page-behavior.md`, "Follow
widget state"). While the reader points at a preset, these hold what it would set and
the form's controls keep their own values, so a script that edits a field starts from
the control.

Letters typed while a button has focus are Leaf's shortcuts, so a button that reveals a
text field moves focus to it.

Show every alternative with the same real content at the same scale, whole designs all
at once with none picked. Keep the controls and previews in place as values change: a
preview that changes height moves what is below it. Show a change to an existing design
beside that design. Call the design as it stands “Existing”, or by its branch, such as
`main`, everywhere the page names it, a preset included, and the one that follows the
choices “Proposed”. The reader should see at a glance where each example starts and
ends, and never take its words for the page's.
