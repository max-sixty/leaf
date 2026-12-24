Use `lf-playground` for a form, an interactive comparison or a live preview. Put it
round an ordinary `<form>` and whatever follows its values, in the page's own layout and
with its own script. `lf-options` suits a choice the reader can judge from still
pictures and words.

## What the reader is deciding

**Choices** change the design, and the reader sends them. The **scene** is what the
design is seen in, such as the preview's width, its theme or the case it shows, and never
changes the answer. A sample journey belongs in the scene where the reader sets fares, and
in the choices where they pick a trip. Write the choices in the form with the submit
button, and the scene in a second form with none, which asks nothing: what the reader sets
there is in `leaf page state`. Leaf's layout heads the two Choices and Scene. A page that
only explores has a form with no submit button alone.

A **preset** sets several choices at once, as a whole proposal to start from. Label one
that reproduces the design as it is “Match existing”.

Give each setting a `<fieldset>` of radio buttons, which shows every option, rather than a
`<select>`. Name an option in a few words, and say what it means or costs in a `<small>`
after them, which Leaf's layout shows as the reader points at the option. Give each
`<fieldset>` and option `<label>` its own `id`, so the reader can comment on that one.

## What reaches you

A press on a submit button sends you the form, so take out your own `fetch`. Hold a form
back with the browser's validation, such as `required` or `setCustomValidity`; a
handler's `preventDefault()` doesn't. The example of `lf-playground` sends:

```json
{
  "values": { "surface": "plain", "radius": 12 },
  "changed": ["surface"]
}
```

`values` holds the enabled, named fields of that form, an empty one as `""`, or as
`null` for a number or a radio group with none picked. A checkbox with no `value` is
`true` or `false`, in CSS and presets too, and a multiple choice or the boxes of one
name, each with its own `value`, are a list. A field for a password, a card number, its
security code or a one-time code (`autocomplete="cc-number"`, `cc-csc` or
`one-time-code`) sends nothing. `changed` lists the fields that differ from what your
markup and scripts started them on. It doesn't say what the reader decided: go ahead
with the others and name them in your reply. The reader may never have looked at one of
those, so give starting values only to the settings of one thing, such as a gap and a
type size. Where you need a decision on each row, write radio buttons with none picked.

The button stays pressed until something changes, and pressed again it takes the answer
back. Where one press decides, make each answer a button with the same `name` and its own
`value`, which arrives in `values`, with the button's words in `says`.

The button's words say what a press does. `<output for="radius">` shows the field with
that `name` or `id` anywhere in the playground, so a summary of the answer is your own
HTML. Put it below the button, which stays next to the choice.

## Previews

CSS can draw a preview from `--lf-playground-field-NAME` and
`data-lf-playground-field-NAME` on `lf-playground`; a name may have hyphens. A script
draws once as it starts and again on the form's `input` event, which Leaf also sends
when it fills a field in. Fill a field as the script starts, before any `await`,
`fetch` or timer, for example from JSON in the page. A value a script sets later counts as the
reader's edit, and replaces theirs after a reload.

Show each alternative with the same real content at the same scale, and keep the
controls and previews in place as values change. Show a change to an existing design
beside that design, labelled “Existing” and “Proposed”. Give each whole design to pick
its own radio button.

Where the page has no layout, `controls="rail"` stands the form beside the preview and
`controls="top"` above it. A rail needs a Layout on `main` or a container of your own
round the playground. In a narrow window at least 30rem tall, either stands below the
preview.

Keep what no field holds, such as the order of a list, as JSON in a hidden field, and
dispatch a bubbling `input` event from that field on each change.

When a button reveals a text field, focus the field. Letters typed with focus still on
the button are Leaf's shortcuts.
