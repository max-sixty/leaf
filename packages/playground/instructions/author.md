Use `lf-playground` when the user compares candidates, tunes a configuration, or does
both. A playground can have just one choice: the candidate to build. Write each
candidate in the preview with its own radio, so the user selects the actual example
rather than a second selector elsewhere. `lf-options` remains useful for a fixed choice
that needs no playground controls or composed preview. To critique a document or
source, use Leaf's comments, suggestions or `lf-diff` instead, and for a visible
change, before-and-after captures with a question beside each.

Put the playground in the `lf-group` whose label asks its question, with any context that
lives outside it (`references/authoring-on-me.md`, "On the page"). Keep
behavior that one page uses in that page's module, which can define custom elements, add
state to the playground and derive its output. Behavior several pages reuse belongs in a
package (`references/packages.md`, "Package reach").

## What the user is doing

In a playground the user settles something they will live with, such as a shadow
scale, an alert threshold or an animation, by changing it and watching what changes.
Build the page around that loop, as a design tool's inspector or a good tuning
instrument is built, rather than as a form that collects values. These considerations
follow from it:

- **The subject leads.** The thing being decided, at the size and in the surroundings
  where the user will meet it, takes most of the space; the premise, controls and
  actions take what they need to be read and reached. A type scale judged on one
  heading reads differently from one set in a full page of the product.
- **Controls speak in what ships.** A control set in the values the build will
  receive, such as a layer's offset, blur and opacity, or a threshold in milliseconds,
  lets the user read the decision off the control. A setting expressed relative to
  something else, such as a percentage of today's value, hides what will be built
  unless the resulting value shows beside it.
- **A parameter with a shape can have an instrument.** A curve, a stack of layers, a
  position or a range over data often reads better drawn and dragged than as a row of
  sliders. A page can draw its own and keep its value in the playground as a
  contributor slice ("Stateful previews").
- **Consequences move with the setting.** Where the user weighs an outcome, such as
  how often an alert would have fired or how many pages exceed a budget, draw it beside
  the setting that produces it, updating with every change.

## Placement and space

Keep each control within sight of what it changes, so the user watches the effect
while moving it. An `<aside>` directly inside `lf-playground` stands in the rail beside
the preview, above the playground's actions; everything else the playground holds,
except its presets and `lf-playground-output`, is the preview, and a field written
there stands where authored. Fields in both places are submitted, and presets and Reset
set them.

When tuning against supplied measurements, start with one comparison row per
independently tuned item. Keep its prior and working settings, their outcomes, and the
supplied alternatives' outcomes together, with its controls beside them. Coupled
settings belong in the same row. Keep the comparison in the preview, and preserve it
when the interaction becomes a final record. Use another arrangement when it makes the
relationships clearer.

For a visual design, give the actual candidate room to be judged. A few controls beside
each candidate keep their effects in view; when controls crowd the candidate, an
inspector lets the user edit the selected item while the candidates remain available
for comparison.

Choose the playground's space by what the user needs to see and operate together
(`references/page-authoring.md`, "Composing a page"). For more room in a reading
column, put `data-width="available"` on the playground, which widens it inside its
question's group (`references/page-layout.md`, "Bounds and widths"). A workspace gives it the window, with its group as the workspace's body
(`references/page-layout.md`, "A workspace"). Candidates the user compares fit the
window together, each picture sized as `references/authoring-on-me.md` says.

Keep the premise focused on what the user is setting and why, so the preview, controls
and submission remain easy to reach. Leave facts already visible in the preview there.
Supporting qualifications can go behind a disclosure when they interrupt the task;
`lf-gloss` opens on hover, focus or a tap without moving the page.

An A/B comparison mounts both candidates in the preview with the same configuration and
starting content. When candidates appear side by side, align their names, notes and
drawings in rows, so each candidate's name starts level with the others' however many
lines it wraps to. Each drawing keeps its own height.

Keep controls still as the user operates them. When one shared preview resizes as the
user switches candidates or cases, place its controls in the `<aside>` or above the
preview rather than below it, hold the preview's frame to a fixed height for its tallest
state, and keep any status line above it to one non-wrapping line (or place it below the
frame).

## Decision fidelity

Start from the real artifact. Wrap the existing component, document or generated output
rather than redrawing it in page markup. A companion package can carry browser-ready
code and fixtures under `vendor/`, and page images go through `leaf page media`
(`references/authoring-evidence.md`). Load these assets from the page's own origin.

Show each candidate as the interface being decided, so the user can judge it as they
would use it: its content, its controls where they are proposed to go, the context
around it, and the states that tell the candidates apart. A sketch, wireframe or diagram
can be rough and unwired if it shows those things; naming a control in prose does not
show it. Make an interaction work where trying it tells the user more than seeing its
states side by side, such as how a menu opens or a card rises under the pointer. Before
asking which candidate the user prefers, check that the views support the choice, and
add what is missing. Use product copy for visible and accessible text,
and put commentary about the prototype in the surrounding playground only where needed.

When the decision changes an existing interface, include its current state as a labeled
baseline. Derive each candidate from the baseline and change only what is under review.
Draw everything else as the product shows it, copied from the files that define it: its
controls and words, its icons and logos, theme tokens and interaction state. The user
reads any difference from the product as part of the proposal, so a lookalike, such as
an emoji, a Unicode symbol or a plain dot standing in for an icon or logo, shows a change
nobody proposed. Where a part can't be copied, leave a plain blank of its size.

When the comparison is about a component's own behavior, such as its focus handling or
the state it keeps, mount it through its production entry point, or build and serve each
candidate's source revision. A copy of its DOM keeps the appearance but none of its
listeners, state or lifecycle, so handlers wired onto the copy show behavior the product
won't have. An interaction that only brings a candidate into the state being judged,
such as hovering a card to show the raised style under review, can be wired on a copy.

## Controls, samples, and output

The controls are an ordinary form. Each `input`, `select` or `textarea` with a `name`
in the playground is one field of the configuration, and radios that share a name are
one field. A range or number input submits a number, a checkbox true or false, a
`<select multiple>` the list of its selected options' values, and any other field its
value as a string; a radio group with none checked submits null. Field
names use lowercase letters, digits and hyphens. A control without a `name`, or one
that belongs to a `<form>` of its own, is no field. On a page that wears the reading
face, as a page in the `reading` theme does, these plain controls wear Leaf's faces, a
radio or checkbox inside its `<label>` among them
(`references/page-layout.md`, "Page CSS and Leaf's controls"). In the aside, Leaf
stacks what you write, sets a field's words above it and stands a fieldset's radios
one per line; in the preview, lay them out yourself.

Radios keep every option's label visible. A `select` saves space when scanning current
settings across many items, at the cost of opening a menu to read the other labels.
Choose the control within the comparison composed under “Placement and space”; presets,
Reset and the submitted values work the same. When an option or fieldset in `<aside>`
needs more explanation than its label—such as a diagram, animation or trade-off—put a
standard `<div popover>` directly inside its `<label>` or `<legend>`. Leaf opens it
beside the rail on hover and adds a quiet info button to pin it open.

Keep the configuration the user is choosing apart from the cases used to inspect it.
Controls and presets describe what to build. Give preview cases and inspection settings
their own labeled native controls in a `<form method="dialog">` of their own, so
their page-local state stays outside the playground's submitted values. Changing the case
keeps the configuration, applying a preset keeps the case, and every candidate shows
the same case. When editing the data is itself the task, the data belongs in the
configuration.

Factor the decision to keep cardinality low. Mutually exclusive whole designs belong in
the candidate radios, with secondary choices (icons, labels, field sizing) settled as
coherent defaults on each candidate rather than split into extra controls. Put a
parameter in `<aside>` only when it is an independent axis the user needs to decide
alongside the candidate, applies to every candidate, and visibly changes the preview. If
the user didn't ask to tune a parameter and a sensible default would do, drop the
control even if it could be wired to every candidate.

Offer presets when combinations of several independent parameters make useful starting
points for further tuning; skip presets that only mirror candidate names. Choose each
preset's values together so they produce a consistent appearance on every surface they
change, rather than optimizing each control separately. A preset sets every field its
look depends on, since a field it leaves out keeps the user's last value. Before handoff,
look at each preset in both themes on every surface it changes, and rework or drop any
you would not ship. Name a preset for its outcome: `Compact`, not `Preset 2`.

In this comparison, the `format` radios name which candidate to build. Each candidate
holds its own radio, and pressing the noninteractive body of the box that holds that
radio and no other of its group selects it, as pressing its label does; buttons,
editors and media inside remain operable without selecting it. Do not put a second
`format` control in the rail. Draw the candidates' arrangement and the chosen one with
the page's CSS, such as a grid of cards whose `:has(:checked)` card wears the accent.

Give each field's label or fieldset, each radio's label, each candidate's box and
each preset an `id` that names it, such as `format-banner`. When the user comments on
one of them, the comment records its id, which tells you which one they mean.

```html
<style>
  .notification-candidates {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
    gap: var(--lf-sp-3);
    margin: 0;
    padding: 0;
    border: 0;
  }
  .notification-candidate {
    padding: var(--lf-sp-3);
    border: 1px solid var(--lf-rule);
    border-radius: var(--lf-r);
    background: var(--lf-card);
  }
  .notification-candidate:has(:checked) {
    border-color: var(--lf-accent);
  }
</style>
<lf-group id="notification-ask" label="Which deployment notification should we build?">
  <h2>Which deployment notification should we build?</h2>
  <lf-playground
    id="notification-playground"
    submit-label="Create notification"
    data-width="available"
  >
    <aside>
      <label id="radius"
        >Corner radius, px
        <input type="range" name="radius" min="0" max="24" value="10" />
      </label>
      <label id="compact"
        ><input type="checkbox" name="compact" /> Compact spacing</label
      >
    </aside>
    <lf-playground-preset id="preset-compact" label="Compact">
      <lf-playground-setting for="radius" value="4"></lf-playground-setting>
      <lf-playground-setting for="compact" value="true"></lf-playground-setting>
    </lf-playground-preset>
    <fieldset id="format" class="notification-candidates">
      <legend>Notification</legend>
      <article id="format-banner" class="notification-candidate">
        <label
          ><input type="radio" name="format" value="banner" checked /> Banner</label
        >
        <h3>Checkout deployed</h3>
        <p>Review the deployment run.</p>
      </article>
      <article id="format-status-strip" class="notification-candidate">
        <label
          ><input type="radio" name="format" value="status strip" /> Status strip</label
        >
        <p>Checkout · deployed · 18 checks passed</p>
      </article>
    </fieldset>
    <lf-playground-output>
      Build the <output for="format"></output> notification with
      <output for="radius"></output>px corners and compact spacing set to
      <output for="compact"></output>. Replace the notification component and show its
      before-and-after comparison and browser test.
    </lf-playground-output>
  </lf-playground>
</lf-group>
```

An `<output for="NAME">` anywhere in the playground shows field NAME's current value,
such as a range's reading beside its words, and a multiple select's values separated
by commas. A `<label>` names the first control inside
it, so give a reading its own place beside the label rather than inside it, and place
it with the page's CSS, such as at the end of the words' line:

```html
<div class="reading" id="radius">
  <label
    >Corner radius, px <input type="range" name="radius" min="0" max="24" value="10"
  /></label>
  <output for="radius">10</output>
</div>
```

For animation comparisons, compose an `lf-motion` in the playground's preview and put
the candidates and their radios in its body. Motion supplies the optional shared
playback, speed and timeline; its toolbar stays visible while the candidates scroll.
The motion package's author instructions describe recorded video and authored animation
sources. Playback is inspection state, so it never enters the submitted configuration.
Keep duration or easing in playground controls only when the user is choosing those
parameters for the implementation. Show the current interface as a labeled baseline
beside the selectable alternatives when the decision changes an existing interface.

Apply shared parameters with page CSS. From first paint, Leaf sets each field's value
on the `lf-playground` as a custom property, `--playground-NAME`, and an attribute,
`data-playground-NAME`. A number reaches CSS bare, so give it its unit there; the words
typed into a text field reach it as a quoted string, for `content`; and a multiple
select's values reach it separated by spaces, so `[data-playground-NAME~="VALUE"]`
matches one of them:

```css
.notification-candidate {
  border-radius: calc(var(--playground-radius) * 1px);
}
#notification-playground[data-playground-compact="true"] .notification-candidate {
  padding: var(--lf-sp-2);
}
```

To study Leaf's own live interface, embed each candidate in an `lf-sample window` inside
the preview, and keep comparison labels and design controls outside the samples.
Comments on which design to build go on the outer page and reach you. Comments and
decisions the user tries inside a candidate stay in that sample's own log, and Reset
returns it to its starting history. Start fictional threads or decisions inside the
samples, as `references/live-samples.md` describes, never in the outer page's log.

A candidate that restyles a whole page or uses a global stylesheet also needs a live
sample; a static sketch or snippet can go directly in the preview. Put each candidate's
CSS in a `<style>` inside its template, keyed on the child's root, such as
`:root[data-playground-format="status strip"]`: each sample's root carries the
playground's properties and attributes from its first paint, including after Reset.

The output is the task the agent receives after submission. Carry the user's purpose
through the change: name the object, where the change goes, and the result the user
needs to inspect afterward. When changing something already in use, ask for a
before-and-after comparison so the user can inspect the choice and its effects.

Unless the page draws the actions, the user reads it only on
request, from a button beside the playground's Reset and submit, so whatever the user
needs to see before submitting, such as the exact values the build will receive, belongs
on the page where they tune. Use
`<output for>` in it only where a selected value makes the task more precise; the
action sends every field in `detail.values` anyway. After submission, the button reads **Undo choice** while the
working values and instruction match the saved choice. Editing either restores the
submit action; Undo withdraws the choice and keeps the working values.

The page keeps the working values before the user submits them, as the playground's
`tune` actions, which ask nothing of you. A message in a thread on the playground
arrives with the `tune` the user was looking at as its `unsent`
(`references/event-batches.md`), or without one where the controls showed their
authored values. A value the fields of the message's `revision` can't hold, such as
a radius past a lowered `max`, showed as that field's authored value.

## After applying a configuration

A playground whose submitted configuration you have applied becomes a record too.
Author each field at the chosen value, so the preview, Reset and the page's account
of the choice agree, and keep it and its evidence open beside what came of the choice,
since the user reads the record against that evidence. The user can still explore from
it. Keep the recorded configuration identifiable when working values change; a
changing preview shows the working configuration and is labeled accordingly.
Reset brings the preview back to the record.

## Stateful previews

Write a preview's script as an inline `<script type="module">`, and put the candidates
in ordinary or custom elements (`references/page-behavior.md`, "A page script").

The playground owns working values. Its immutable `values` record can hold fields,
contributor slices, or both, and reads `undefined` until the playground has drawn.
Declare named structured slices by setting `slices`, as
`playground.slices = { filters: { default: DEFAULT_FILTERS, editor: "query-editor" } }`,
where `editor` is the id of the element holding the controls that edit the slice; the
record names every slice the script declares. After using that editor, pressing another playground control follows the browser's
native focus behavior. Keep visual candidates outside the editor: their focus stays in
place while a control changes the design, so the user can compare focus treatments,
including an input's. Read a slice from `values`, and set it by setting `values` to a
record of what it changes, as `playground.values = { filters: next }`; set it on
input, so a later control change or submission sees the edit. `values` holds what the
playground last drew, so code that reads it in the task that declared a slice or set
`values` gets the record from before, and the `change` that follows brings the new
one. Names are distinct from
field names, and the editor's own controls carry no `name`, which would make them fields
too. Keep no second configuration object. Reset restores the authored defaults, and
settings made in another tab load here. Undo withdraws a submitted decision while
keeping the current working values, including edits made since submission, so the user
can adjust and resubmit them.

The playground dispatches `change` on itself each time its configuration changes and
as it first draws; a field's own `change` bubbles to it too, and reading `values` serves
both. A script that writes the instruction sets `instruction` to the task's plain text
as it draws, so the instruction always states the configuration it drew.

A page script that draws what the values decide, such as each alert's firings at the
chosen threshold, and writes the instruction itself, is complete as below; adapt
`paint` and `instruction` and keep the rest. `whileInterfaceConnected` reaches the
playground once it has upgraded, and holds the page's first presentation until the view
has painted (`references/module-authoring.md`, "Startup and presentation"). `connect`
runs on each connection; it listens for `change` and draws what the playground already
holds, and a preview with slices declares them there, since a reconnected playground
starts from its authored markup and the log. A preview without its own instruction
keeps `lf-playground-output`'s markup and sets no `instruction`.

```html
<script type="module">
  import { whileInterfaceConnected } from "/runtime/widget-api.js";
  import { keepsText } from "/runtime/lib/keeps.js";

  const FIRED = { 0.5: 31, 1: 12, 2: 4 };
  const playground = document.getElementById("alert-playground");

  function paint(values) {
    const fired = FIRED[values["5xx-threshold"]];
    keepsText(
      document.getElementById("alert-5xx-outcome"),
      `Would have fired ${fired} times`,
    );
  }

  const instruction = (values) =>
    `Set payments-5xx-rate to over ${values["5xx-threshold"]}% and show me the config diff.`;

  whileInterfaceConnected(playground, (signal) => {
    const draw = () => {
      const { values } = playground;
      if (!values) return;
      paint(values);
      playground.instruction = instruction(values);
    };
    playground.addEventListener("change", draw, { signal });
    draw();
  });
</script>
```

A preview that declares its configuration as contributor slices needs no field. Where
the preview draws its own instrument, it can draw the submission and Reset too: write a
`<button type="submit">` and a `<button type="reset">` in the playground's markup,
where the page's script may move them. Leaf then draws no bar of actions, and the
page's CSS styles the buttons. The playground answers their presses and its keys,
writes the submission's words (the button's own, then **Undo choice**), and records the
choice. The instruction stays where `lf-playground-output` is written, so place or
style it as the page needs.

`lf-playground-preset` sets only fields. To offer presets for a
contributor slice, draw a button for each inside its editor that sets the preset's
whole value as the slice's; the playground records the press as one gesture, which Undo
takes back whole. Set `aria-pressed` on the button whose value matches the slice's. The
`shadow-scale` example draws three.

Keep native editors mounted and avoid writing their value when it already matches.
The playground owns recording the working values, presets, Reset, instruction copying
and submission; views draw the values they receive. For a structured configuration, set that
playground's `contract` attribute to a named `$data.contracts` entry in
`page/registry.json`. Its `schema` describes the complete `values` object: scalar
fields and contributor slices, required names and any bounds. Each instance can
select a different contract. Admission validates that schema before recording a
submission; an unbound playground uses the package's open values schema.
The `data-explorer` example shows a scalar limit beside structured filter rows.
The instruction a script sets is plain text describing the configuration as a task
that makes sense without the preview. Its line breaks and indentation appear in the
instruction and remain when copied or sent. An authored `lf-playground-output` keeps
rendered block boundaries and preformatted whitespace when copied or sent. Both forms
trim leading and trailing whitespace.

When candidates draw from data the user edits, such as a query's filter rows or a map's
nodes, the submitted configuration is what you will build from, so it holds that data,
as one contributor, in a form that means the same whatever the view: each item under a
stable key, each relation by its endpoints' keys rather than by position or colour, and
one decision per item, which the instruction reports as accepted, rejected or undecided
in an order that doesn't depend on the display. Filtering and ordering then change only
what is shown. Apply each add, remove, reorder or edit to that state once, and draw both
candidates, with their rows, counts and measurements, from it, so they can't disagree;
for the same reason a canvas or SVG instrument converts pointer input to model
coordinates once, and gives the same edits a keyboard route. Give each item a stable
element id, so the user can point at it in Design mode. Dispatch `lf-layout`
(`references/module-widgets.md`, "`lf-layout`") after a gesture changes
geometry.

Before handoff, exercise the user's comparison and submission journey through the states
that change its result. Check that the preview and measurements reflect the chosen
values, the copied or submitted instruction stands alone, and the controls remain
reachable where the layout changes. Check that focus lands where the user expects after
adding or removing a row, and that a decision survives filtering, reordering, Reset and
reload. Verify Reset, reload and export for state or behavior the page adds to them,
exporting with `leaf page export --runtime` so the file's reader can operate the
controls; live samples need a server. Capture any real fixture the playground needs when
you build the page, so reopening and exporting it need no network.
