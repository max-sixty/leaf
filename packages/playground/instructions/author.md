Use `lf-playground` for a form, an interactive comparison or a live preview. Put it
round an ordinary `<form>` and whatever follows its values, in the page's own layout and
with its own script. `lf-options` suits a choice the reader can judge from still
pictures and words.

## Choices and scene

Write what the reader is deciding in a form with a submit button: those are the choices,
and a press sends them to you. Write how the preview is seen, such as its width, its
theme or which case it shows, in a second form with no submit button: that is the scene.
It is recorded, so `leaf page state` has it, and it is never part of the answer. A
playground that only explores has no submit button at all, and asks nothing.

In Leaf's layout, group the fields of each form in a `<fieldset>` whose legend says
which it is: Presets, Choices or Scene. Give each setting a `<fieldset>` of its own with
radio buttons, all in view, rather than a `<select>`. Name an option in a few words, and
put what it means or costs in a `<small>` after them, in plain words. In Leaf's layout,
as the reader points at an option they see a picture of the preview with each option of
its setting, over these words, which stand under the option's name on a touch screen.
The example of `lf-playground` has all of these.

A preset is a whole proposal, set by one button. Its `value` is form data, as in a URL:

```html
<button
  id="flat"
  commandfor="programme"
  command="--set"
  value="surface=plain&amp;radius=0"
>
  Flat
</button>
```

## What reaches you

The example's button sends:

```json
{
  "values": { "surface": "plain", "radius": 12 },
  "changed": ["surface"]
}
```

`values` holds the enabled, named fields of that form, an empty one as `""`, or as
`null` for a number, or a radio group or select with none picked. A checkbox with no
`value` is `true` or `false`, and a multiple choice or the boxes of one name, each with
its own `value`, are a list. `changed` lists the fields that differ from what the page
started them on. It doesn't say what the reader decided: go ahead with the others, which
the reader may never have looked at, and name them in your reply. Give starting values
only to the settings of one thing, such as a gap and a type size. Where you need a
decision on each row, write radio buttons with none picked.

The button stays pressed until something changes, and pressed again it takes the answer
back. Where one press decides, make each answer a button with the same `name` and its own
`value`, which arrives in `values`, with the button's words in `says`. Take out your own
`fetch`, and hold a form back with the browser's validation, such as `required` or
`setCustomValidity`; a handler's `preventDefault()` doesn't.

## Previews

CSS can draw a preview from `--lf-playground-field-NAME` and
`data-lf-playground-field-NAME` on `lf-playground`; a name may have hyphens. A script
draws once as it starts and again on the form's `input` event, which Leaf also sends
when it fills a field in. Draw at once: Leaf compares the pictures of a setting's
options as soon as each is set. Fill a field as the script starts, before any `await`, `fetch` or timer,
for example from JSON in the page. A value a script sets later counts as the reader's
edit, and replaces theirs after a reload.

Show each alternative with the same real content at the same scale, and keep the
controls and previews in place as values change: a preview that changes height moves what
is below it. Show a change to an existing design beside that design. Call the design as
it stands “Existing”, or by its branch, such as `main`, everywhere the page names it, a
preset included. Call the one that follows the choices “Proposed”. Offer whole designs as
`required` radio buttons with none picked, and draw them all at once until one is.
Picking one shows it at full size to tune, and a “Show all” button with `form=""` clears
the pick.

Where the page has no layout, `controls="rail"` stands the choices beside the preview,
for one that is narrow or tall, such as a phone's screen or a card, and `controls="top"`
above it, for one that wants the full width, such as a table or a whole page. A rail needs
a Layout on `main` or a size container of your own (`container-type: inline-size`) round
the playground. In a narrow window at least
30rem tall, either sticks to the window's lower half, under the preview.

Keep what no field holds, such as the order of a list, as JSON in a hidden field, and
dispatch a bubbling `input` event from that field on each change.

When a button reveals a text field, focus the field. Letters typed with focus still on
the button are Leaf's shortcuts.
