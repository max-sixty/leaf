Use `lf-playground` for a form, an interactive comparison or a live preview. Put it
round an ordinary `<form>` and whatever follows its values, in the page's own layout and
with its own script. `lf-options` suits a choice the reader can judge from still
pictures and words.

## Choices and scene

Write what the reader is deciding in a form with a submit button: those are the choices,
and a press sends them to you. Write how the preview is seen, such as its width, its
theme or which case it shows, in a second form with no submit button: that is the scene.
It is recorded, so `leaf page state` has it, and it is never part of the answer. A
playground that only explores has no submit button at all: mark it `settled`, so that it
asks nothing. In page state, `scripted` names the settings of either form that your
script worked out, not the reader.

A preset is a whole proposal, set by one button with `command="--set"`. In Leaf's
layout, give each setting a `<fieldset>` of its own with radio buttons, all in view,
rather than a `<select>`. Name an option in a few words, and put what it means or costs
in a `<small>` after them, in plain words, which stands under its name on a touch screen.
The example of `lf-playground` has all of these.

With `controls`, as the reader points at an option, they see a picture of the preview with
each option of its setting, over the options' words. A preview that shows a Leaf widget or
a frame has no pictures, only the words. Where the reader would judge one option better
large than all of them small, as among many options or fine differences, write
`data-pictures="one"` on the setting's `<fieldset>`: they see the one they hover,
beside the currently selected option. A second `<form>` (the scene) shows only each option's
`<small>` words, with no pictures, since it sits directly above the live preview.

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

The reader compares drawings, so draw each option where they pick it. Where the drawing is
small enough to repeat, such as a button, a line of text, a small chart or a Leaf widget
in an inline `<lf-sample>`, put it in the option's own `<label>`, after its words. Leaf
gives CSS there the values that option would set, with the other settings as the reader
has them, and does the same in the button of a preset inside the playground. Each drawing
then has its name beside it, and the list of choices is the whole comparison. Draw a
control there as a `<span>`, since a real button or link takes the press that would pick
the option.

For that, leave out `controls` and set the options out in a layout of your own, with
Proposed in view beside or above them. Draw only as much of the thing as the choices
change, so that a setting's options can be seen together.

A drawing too big to repeat, such as a screen or a page in a frame, stands once, after the
form, and `controls` gives the choices a place beside it.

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

A script draws once as it starts and again on the form's `input` event, which Leaf also
sends when it fills a field in. Draw at once: Leaf compares the pictures of a setting's
options as soon as each is set. Fill a field as the script starts, before any `await`,
`fetch` or timer, for example from JSON in the page. A value a script sets later counts
as a change, though as the page reloads it never replaces one the reader set by hand.

Show each alternative with the same real content at the same scale, and keep the
controls and previews in place as values change: a preview that changes height moves what
is below it. Show a change to an existing design beside that design. Call the design as
it stands “Existing”, or by its branch, such as `main`, everywhere the page names it, a
preset included. Call the one that follows the choices “Proposed”. Offer whole designs as
`required` radio buttons with none picked, and draw them all at once until one is.
Picking one enlarges that same preview in place, which keeps what was typed in it. A
“Show all” preset with an empty value, such as `value="design="`, clears the pick.

`controls="rail"` places the choices beside the preview, for one that is narrow or tall,
such as a phone's screen or a card, and `controls="top"` above it, for one that wants the
full width, such as a table or a whole page.

## Annotating examples

Keep labels, chips, and notes describing an example outside the example itself, on the
playground's framing ground, so they never read as part of the shown UI and stay legible
when an example switches color scheme.

Inside `lf-playground[controls]`, wrap each annotated example in `<figure>` with a leading
`<figcaption>` (a leading `<strong>` title, optional `.lf-tag` chips, and an optional
short `<p>` summary) and an optional trailing `<p>` note after the example. Leaf drops the
figure's side margins, spans `<figcaption>` across the preview, and flows the title,
chips, and `<p>` summary inline on one line; a `<figure>` nested inside a mocked preview
stays untouched. Place side-by-side figures in `.lf-compare` so their example boxes stay
level when one caption wraps.

For an example that needs a container of its own on `controls="top"`'s `--lf-field`
ground, give that inner box a lifted card surface and reset `--lf-ground`, `color`, and
`--lf-block-frame` on it (rather than on the `<figure>`):

```css
.example {
  --lf-ground: var(--lf-card);
  --lf-block-frame: 1;
  background: var(--lf-ground);
  color: var(--lf-ink);
  border-radius: var(--lf-r);
  box-shadow:
    0 0 0 1px var(--lf-border),
    var(--lf-raise-1);
  padding: var(--lf-sp-2) var(--lf-sp-3);
}
```

Leave that wrapper off for an example that draws its own edges, such as a miniature window,
a screenshot, a chart, or a `<pre>` block.

Keep what no field holds, such as the order of a list, as JSON in a hidden field, and
dispatch a bubbling `input` event from that field on each change.

When a button reveals a text field, focus the field. Letters typed with focus still on
the button are Leaf's shortcuts.
