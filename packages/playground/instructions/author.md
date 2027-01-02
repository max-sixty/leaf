Use `lf-playground` for a form, interactive comparison, or live preview: wrap an ordinary
`<form>` and whatever follows its values in your own layout and script. Use `lf-options`
instead when static pictures, drawings, or words show every option at once
(`authoring-questions.md`, `authoring-comparisons.md`).

## Choices and view

Separate what the user is **deciding** from how they **inspect** it:

- **Choice form** (has a submit button): records the user's answer when submitted. Label
  the button with what pressing it starts (“Build this design”).
- **View form** (no submit button): controls how the preview is inspected (width, theme,
  sample case, side-by-side toggle). Leaf records it in `leaf page state`, never as the
  answer. A purely exploratory playground has no submit button and carries `settled` so it
  asks nothing.
- **Presets & one-shot actions**: a preset button (`command="--set"`) sets multiple choice
  fields at once for a whole proposal. Put one-shot preview actions (like replay) as
  `<button type="button">` in the view form (wrap sibling `<fieldset>`s in one outer
  `<fieldset>` to keep them on one row).
- **Controls layout**: with `controls`, give each setting its own `<fieldset>` of visible
  radio buttons rather than a `<select>`, putting concise labels on options and a plain
  `<small>` note of cost or effect (Leaf displays the hovered/selected option's `<small>`
  in one line under the setting). Mark your recommendation with `lf-recommended` on the
  option's or preset's name.

## What reaches you

Submitting the choice form sends `values` (all enabled named fields—empty text as `""`,
empty number or unpicked radio/select as `null`, valueless checkbox as boolean, multi-pick
as array) and `changed` (fields differing from initial markup):

```json
{ "values": { "surface": "plain", "radius": 12 }, "changed": ["surface"] }
```

Unchanged fields in `values` still ship—proceed with them and name them in your reply.
Provide initial values only for settings of one thing; for independent row decisions or
whole-design picks, leave radio buttons unpicked (with `required` where a pick is needed).
Where one press decides, give each answer button the same `name` and distinct `value`
(delivered in `values`, with its label in `says`). Omit custom `fetch`, and gate
submission with native validation (`required`, `setCustomValidity`) rather than
`preventDefault()`.

Store state that has no visible control (such as list order) as JSON in a named hidden
input inside the form, dispatching a bubbling `input` event on change. When a button
reveals a text field, focus it immediately so typed letters do not trigger Leaf shortcuts.

## Drawing options and previews

Let the user judge changes by eye at the control itself, without hunting:

- **Inline option drawings**: when a setting's options stay legible small (colors, fonts,
  buttons, layout thumbnails, tiny charts, inline `<lf-sample>`), draw each option inside
  its `<label>` (after its text) and inside preset buttons—drawing every option of that
  setting or none. Leaf scopes CSS custom properties on each option to _that_ option's
  value plus initial defaults for everything else, so each swatch isolates one change
  while the main preview combines all picks. Draw controls inside labels as `<span>` (real
  buttons/links swallow the pick). Any element in a `<label>` besides its input,
  `<small>`, and `lf-recommended` name counts as drawn.
- **Auto-previews (`controls`)**: with `controls`, the preview sits once after the form
  (`controls="rail"` beside tall/narrow previews like phone screens; `controls="top"`
  above wide previews like tables). Leave settings undrawn when small thumbnails are
  unreadable—Leaf adds an ⓘ popover showing the affected region (unless the preview holds
  a Leaf widget/iframe or is too heavy, in which case `<small>` text explains each option).
- **Custom layout**: without `controls`, place options beside or above “Proposed” and draw
  only what the choices change so options stay visible together.

Drive styling from `--lf-playground-field-NAME` CSS container style queries so one rule
set renders every option and preview (non-choice areas like “Existing” can set the same
property directly):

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
<label id="surface-card"
  ><input type="radio" name="surface" value="card" checked /> Card
  <span class="talk">10:30 Screenprinting</span></label
>
<label id="surface-plain"
  ><input type="radio" name="surface" value="plain" /> Plain
  <span class="talk">10:30 Screenprinting</span></label
>
```

Hovering or focusing a preset temporarily updates `--lf-playground-field-NAME` and
`data-lf-playground-field-NAME` so previews respond before a click. Scripts drawing the
preview should observe those attributes (`references/page-behavior.md`, "Follow widget
state") rather than only `input` events, draw synchronously (Leaf snapshots options
immediately), and initialize any scripted fields synchronously before any `await`,
`fetch`, or timer (`scripted` in page state records script-computed values).

Keep all alternatives at the same scale with the same real content, and hold control and
preview heights steady so switching never shifts layout. Place changes beside the current
design—always called “Existing” (or its branch, e.g. `main`) vs “Proposed”. If showing one
large preview before any radio is picked, show a proposed design (leaving radios
unpicked), and enlarge picked designs in place so typed input survives. With `controls`,
wrap each preview in `<figure>` (a `<figcaption>` with `<strong>` title, `.lf-tag` chips,
and short `<p>`, then the preview, then any `<small>` note; use `.lf-compare` for
side-by-side figures) and give unbordered previews a card frame so example content stays
distinct from page prose.
