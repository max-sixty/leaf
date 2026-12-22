Use `lf-playground` for a form, an interactive comparison or a live preview. Put it
round an ordinary `<form>` and whatever follows its values, in the page's own layout and
with its own script. `lf-options` suits a choice the reader can judge from still
pictures and words.

## What reaches you

A press on a submit button sends you the form, so take out your own `fetch`. Hold a form
back with the browser's validation, such as `required` or `setCustomValidity`; a
handler's `preventDefault()` doesn't. The example of `lf-playground` sends:

```json
{
  "values": { "surface": "plain", "radius": 12 },
  "changed": ["surface"],
  "instruction": "Use plain talks with 12 px corners."
}
```

`values` holds every named field, an empty one as `""`, or as `null` for a number or a
radio group with none picked. A lone checkbox is `true` or `false`, in CSS and presets
too, and several with one name are a list. `changed` lists the fields that differ from
your markup. Go ahead with the others and name them in your reply. Where you need a
decision on each row, write radio buttons with none picked.

One button with no `name` sends the settings together, and gives its place to “✓ Sent to
Claude” and Undo until something changes. Where one press decides, make each answer a
button with the same `name` and its own `value`, which arrives in `values`, with the
button's words in `says`. Those buttons stay, and that line comes below the form.

A form with no submit button sends nothing. Use one for a page that only explores, and a
second one in the same playground for how a preview is seen, such as its theme.

In `lf-playground-output`, beside the button, say in one sentence what you will do with
the answer. `<output for="radius">` shows the field with that `name` or `id`, there or
anywhere in the playground. Once you have applied the answer, make its values the ones
the fields start on.

## Previews

CSS can draw a preview from `--lf-playground-field-NAME` and
`data-lf-playground-field-NAME` on `lf-playground`; a name may have hyphens. A script
listens for the form's `input` event instead, which Leaf also sends when it fills a
field in.

Show each alternative with the same real content at the same scale, and keep the
controls and previews in place as values change. Show a change to an existing design
beside that design, labelled “Existing” and “Proposed”. Give each whole design to pick
its own radio button, in its card.

Where the page has no layout, `controls="rail"` stands the form beside the preview and
`controls="top"` above it. In a narrow window either stands below the preview.

Keep what no field holds, such as the order of a list, as JSON in a hidden field, and
dispatch a bubbling `input` event from that field on each change.
