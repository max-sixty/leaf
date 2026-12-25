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
  "changed": ["surface"]
}
```

`values` holds the enabled, named fields of that form, an empty one as `""`, or as
`null` for a number, or a radio group or select with none picked. A checkbox with no
`value` is `true` or `false`, in CSS and presets too, and a multiple choice or the boxes
of one name, each with its own `value`, are a list. A field for a password, a card number, its
security code or a one-time code (`autocomplete="cc-number"`, `cc-csc` or
`one-time-code`) sends nothing. `changed` lists the fields that differ from what your
markup and scripts started them on. It doesn't say what the reader decided: go ahead
with the others, which the reader may never have looked at, and name them in your reply.
Give starting values only to the settings of one thing, such as a gap and a type size.
Where you need a decision on each row, write radio buttons with none picked.

The button stays pressed until something changes, and pressed again it takes the answer
back. Where one press decides, make each answer a button with the same `name` and its own
`value`, which arrives in `values`, with the button's words in `says`.

A form with no submit button asks nothing, and what the reader sets is in `leaf page
state`: use one for a page that only explores, or a second in the playground for the
scene a preview is seen in, such as its width or theme. Leaf's layout heads that second
form Scene, and one that is sent Choices. It shows a `<small>` in an option's label as
the reader points at the option, or under the option's name on a touch screen.

The button's words say what a press does. `<output for="radius">` shows the field with
that `name` or `id` anywhere in the playground, so write a summary of the answer
yourself, below the button.

## Previews

CSS can draw a preview from `--lf-playground-field-NAME` and
`data-lf-playground-field-NAME` on `lf-playground`; a name may have hyphens. A script
draws once as it starts and again on the form's `input` event, which Leaf also sends
when it fills a field in. Fill a field as the script starts, before any `await`,
`fetch` or timer, for example from JSON in the page. A value a script sets later counts as the
reader's edit, and replaces theirs after a reload.

Show each alternative with the same real content at the same scale, and keep the
controls and previews in place as values change. Show a change to an existing design
beside that design. Call the design as it stands “Existing”, or by its branch, such as
`main`, everywhere the page names it, a preset included. Call the one that follows the
choices “Proposed”. Offer whole designs as `required` radio buttons with none picked,
and draw them all at once until one is. Picking one shows it at full size to tune, and a
“Show all” button with `form=""` clears the pick.

Where the page has no layout, `controls="rail"` stands the form beside the preview and
`controls="top"` above it. A rail needs a Layout on `main` or a size container of your
own (`container-type: inline-size`) round the playground. In a narrow window at least 30rem tall, either stands below the
preview.

Keep what no field holds, such as the order of a list, as JSON in a hidden field, and
dispatch a bubbling `input` event from that field on each change.

When a button reveals a text field, focus the field. Letters typed with focus still on
the button are Leaf's shortcuts.
