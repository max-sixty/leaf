Use `lf-playground` for a form, interactive comparison, or live preview. Wrap an ordinary
`<form>` and whatever follows its values in your own layout and script. Use `lf-options`
instead when static pictures, drawings, or words show every option at once
(`authoring-questions.md`, `authoring-comparisons.md`).

## Choices and view

Separate what the user is **deciding** from how they **inspect** it:

- **Choice form**: a form with a submit button that records the user's answer. Label the
  button with what pressing it starts, such as “Build this design”.
- **View form**: a second form with no submit button controlling how the preview is seen,
  such as width, theme, sample case, or side-by-side view. Leaf records it in
  `leaf page state` and never treats it as the answer. A playground that only explores has
  no submit button and carries `settled` so it asks nothing.
- **Presets and one-shot actions**: a preset button with `command="--set"` sets multiple
  choice fields at once for a whole proposal. Put one-shot preview actions such as replay
  as `<button type="button">` in the view form; wrap sibling `<fieldset>`s in one outer
  `<fieldset>` to keep them on one row.
- **Controls layout**: with `controls`, give each setting its own `<fieldset>` of visible
  radio buttons rather than a `<select>`. Put a concise name on each option and a plain
  `<small>` note of cost or effect, which Leaf displays in one line under the setting on
  hover or selection. Mark your recommendation with `lf-recommended` on the option's or
  preset's name.

## What reaches you

Submitting the choice form sends `values` and `changed`:

```json
{ "values": { "surface": "plain", "radius": 12 }, "changed": ["surface"] }
```

`values` holds all enabled named fields: empty text is `""`, empty numbers or unpicked
radios and selects are `null`, valueless checkboxes are booleans, and multi-picks are
arrays. `changed` lists fields differing from initial markup. Unchanged fields in `values`
still ship, so proceed with them and name them in your reply. Give starting values only to
settings of one thing; leave radio buttons unpicked—and `required` where a pick is
needed—for independent row decisions or whole-design picks. Where one press decides, give
each answer button the same `name` and distinct `value`; it arrives in `values` with its
label in `says`. Omit custom `fetch`, and gate submission with native validation such as
`required` or `setCustomValidity` rather than `preventDefault()`.

Store state that has no visible control, such as list order, as JSON in a named hidden
input inside the form, dispatching a bubbling `input` event on change. When a button
reveals a text field, focus it immediately so typed letters do not trigger Leaf shortcuts.

## Drawing options and previews

Let the user judge changes by eye at the control itself without hunting:

- **Inline option drawings**: when a setting's options stay legible small—such as colors,
  fonts, buttons, layout thumbnails, small charts, or inline `<lf-sample>`—draw each
  option inside its `<label>` after its text and inside preset buttons, drawing every
  option of that setting or none. Leaf scopes CSS custom properties on each option to that
  option's value plus initial defaults for everything else, so each swatch isolates one
  change while the main preview combines all picks. Draw controls inside labels as
  `<span>`, because real buttons and links swallow the pick. Any element in a `<label>`
  besides its input, `<small>`, and `lf-recommended` name counts as drawn.
- **Auto-previews with `controls`**: the preview stands once after the form—use
  `controls="rail"` beside tall or narrow previews like phone screens, and
  `controls="top"` above wide previews like tables. Leave settings undrawn when small
  thumbnails cannot be read; Leaf adds an ⓘ popover showing the affected region, or falls
  back to `<small>` text when the preview holds a Leaf widget, an iframe, or heavy
  content.
- **Custom layout**: without `controls`, place options beside or above “Proposed” and draw
  only what the choices change so options stay visible together.

Drive styling from `--lf-playground-field-NAME` CSS container style queries so one rule
set renders every option and preview. Non-choice areas such as “Existing” can set the same
property directly:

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

Hovering or focusing a preset temporarily updates `--lf-playground-field-NAME` and
`data-lf-playground-field-NAME` so previews respond before a click. Scripts drawing the
preview should observe those attributes (`references/page-behavior.md`, "Follow widget
state") rather than only `input` events, draw synchronously since Leaf snapshots options
immediately, and initialize any scripted fields synchronously before any `await`, `fetch`,
or timer. In page state, `scripted` records script-computed values.

Keep all alternatives at the same scale with the same real content, and hold control and
preview heights steady so switching never shifts layout. Place changes beside the current
design, always called “Existing” or its branch such as `main`, with the interactive result
called “Proposed”. If showing one large preview before any radio is picked, show a
proposed design and leave radios unpicked; enlarge picked designs in place so typed input
survives. With `controls`, wrap each preview in `<figure>`—a `<figcaption>` with
`<strong>` title, `.lf-tag` chips, and short `<p>`, then the preview, then any `<small>`
note—using `.lf-compare` for side-by-side figures, and give unbordered previews a card
frame so example content stays distinct from page prose.
