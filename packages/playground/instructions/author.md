Use `lf-playground` for a form, an interactive comparison or a live preview. Put it
round an ordinary `<form>` and whatever follows its values, in the page's own layout and
with its own script. `lf-options` suits one question the reader can judge from all
options shown together as still pictures, drawings or words.

## Choices and scene

Write what the reader is deciding in a form with a submit button: those are the choices,
and a press sends them to you. Write how the preview is seen, such as its width, its
theme, which case it shows or whether all candidates appear together, in a second form
with no submit button: that is the scene. It is recorded, so `leaf page state` has it,
and it is never part of the answer. A playground that only explores has no submit button
at all: mark it `settled`, so that it asks nothing. In page state, `scripted` names the
settings of either form that your script worked out, not the reader.

A preset is a bundle: one button with `command="--set"` that sets several choices
together, for a whole proposal that no single option gives. In Leaf's layout, give each
setting a `<fieldset>` of its own with radio buttons, all in view, rather than a
`<select>`. Name an option in a few words, and put what it means or costs in a `<small>`
after them, in plain words. With `controls`, Leaf shows those words in one line under the
setting: the option's the reader points at or steps onto, or else the selected one's. The
example of `lf-playground` has all of these.

Mark the answer you advise as in any question, with `lf-recommended` round its name: an
option's, or a preset's where you advise the whole bundle.

Put a one-shot action on the preview, such as replaying an animation, in the scene too, as
an unstyled `<button type="button">` after its settings. To head such buttons, give them a
`<fieldset>` with its own `<legend>`, and put it and the settings' fieldsets inside one
outer `<fieldset>`, which keeps them on one row.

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

The button stays pressed until something changes. Where one press decides, make each
answer a button with the same `name` and its own
`value`, which arrives in `values`, with the button's words in `says`. Take out your own
`fetch`, and hold a form back with the browser's validation, such as `required` or
`setCustomValidity`; a handler's `preventDefault()` doesn't.

## Drawing the choices

The reader compares drawings, so draw each option where they pick it. Where a setting's
options can each be drawn small and still read, such as a color, a typeface, a layout's
outline, a button, a line of text, a small chart or a Leaf widget in an inline
`<lf-sample>`, put the drawing in each option's own `<label>`, after its words, and in
each preset's button. Leaf gives CSS there the values that option would set, with every
other setting as the page starts it. Each drawing then shows one change from the design
the page starts on, and stays as it is while the reader picks others. The preview shows
their picks together. Draw every option of such a setting, or none. Draw a control there as a
`<span>`, since a real button or link takes the press that would pick the option. An
option that holds any element but its radio button, its `<small>` and a name marked
`lf-recommended` counts as drawn.

With `controls`, the thing the choices change stands once, after the form, and Leaf gives
the choices a place beside or above it. Leave a setting undrawn where a small drawing
can't be read, such as a list or a table, or where what the option changes shows only on
the whole thing. Leaf then puts an ⓘ after each option's name, which opens a small picture
of the part of the preview that the option changes. Where the preview shows a Leaf
widget or a frame, or the page is too large to run again for each option, the setting
takes no ⓘ and its line of `<small>` words explains each option.

Without `controls`, set the options out in a layout of your own, with Proposed in view
beside or above them, and draw only as much of the thing as the choices change, so that
a setting's options can be seen together.

CSS reads a setting from `--lf-playground-field-NAME` with a style query, which takes the
value set nearest the drawing, so one set of rules draws every option. A name may have
hyphens. A part of the page that isn't a choice, such as Existing or a column that shows
one state, can set the property for what is in it.

```html
<style>
  .talk {
    border: 1px solid var(--lf-rule);
  }
  @container style(--lf-playground-field-surface: plain) {
    .talk {
      border-color: transparent;
    }
  }
</style>
<label id="surface-card">
  <input type="radio" name="surface" value="card" checked /> Card
  <span class="talk">10:30 Screenprinting</span>
</label>
<label id="surface-plain">
  <input type="radio" name="surface" value="plain" /> Plain
  <span class="talk">10:30 Screenprinting</span>
</label>
```

While the reader points at a preset or steps onto it, the properties and the
`data-lf-playground-field-NAME` attributes hold what it would set, so a preview drawn
from them shows it before a press. A script that draws the preview reads those
attributes and watches them change (`references/page-behavior.md`, "Follow widget
state"). Where it also edits a field, it starts from the value the field itself holds. A
script that draws from the form's controls, on the `input` event Leaf also sends when it
fills a field in, follows only a press. Draw at once: Leaf compares the pictures of a
setting's options as soon as each is set. Fill a field as the script starts, before any
`await`, `fetch` or timer, for example from JSON in the page. A value a script sets
later counts as a change, though as the page reloads it never replaces one the reader
set by hand.

Show each alternative with the same real content at the same scale, and keep the
controls and previews in place as values change: a preview that changes height moves what
is below it. Show a change to an existing design beside that design. Call the design as
it stands “Existing”, or by its branch, such as `main`, everywhere the page names it, a
preset included. Call the one that follows the choices “Proposed”. Offer whole designs as
`required` radio buttons with none picked, and draw them all at once. Where picking one
enlarges it, enlarge that same preview in place, which keeps what was typed in it. A page
that shows one design large before any is picked shows a new one rather than Existing,
and its radio buttons stay unpicked. Have the button say what its press starts, such as
“Build this design”.

With `controls`, put each example in a `<figure>`: a `<figcaption>` with its name in
`<strong>`, any `.lf-tag` chips and a short `<p>`, then the example, then any note in a
`<small>`. Side by side, the figures go in `.lf-compare`. The reader should see at a
glance where each example starts and ends, and never take its words for the page's. Leaf
draws an edge round a picture placed straight in the figure. Give any other example with
no edges of its own, such as bare words, a table or a chart, a card, as `.talk` has in
the example of `lf-playground`.

`controls="rail"` places the choices beside the preview, for one that is narrow or tall,
such as a phone's screen or a card, and `controls="top"` above it, for one that wants the
full width, such as a table or a whole page.

Keep what no field holds, such as the order of a list, as JSON in a hidden field, and
dispatch a bubbling `input` event from that field on each change.

When a button reveals a text field, focus the field. Letters typed with focus still on
the button are Leaf's shortcuts.
