Use `lf-playground` when the user compares candidates, tunes a configuration, or does
both. A playground can have just one choice: the candidate to build. Write each
candidate in the preview with its own radio, so the user selects the actual example
rather than a second selector elsewhere. Use `lf-options` for a fixed choice needing no
playground controls or composed preview, Leaf comments/suggestions/`lf-diff` to critique
a document or source, and before-and-after captures with a question beside each for a
static visible change.

Put the playground in the `lf-group` whose label asks its question
(`references/authoring-on-me.md`, "On the page"). Keep single-page behavior in that
page's module; reusable behavior belongs in a package (`references/extending-leaf.md`,
"Layout and commands").

## What the user is doing

In a playground the user settles something they will live with — a shadow scale, an
alert threshold, or an animation — by changing it and watching what changes. Build it as
a design tool's inspector or tuning instrument rather than as a form collecting values:

- **The subject leads.** The thing being decided, at the size and in the surroundings
  where the user will meet it, takes most of the space; premise, controls, and actions
  take what they need to be read and reached. A type scale judged on one heading reads
  differently from one set in a full page of the product.
- **Controls speak in what ships.** Set controls in the values the build will receive
  (offset, blur, opacity, threshold in ms) so the user reads the decision off the
  control. A relative control (such as a percentage of today's value) hides what will
  ship unless the resulting value shows beside it.
- **A parameter with a shape can have an instrument.** A curve, stack of layers,
  position, or range over data often reads better drawn and dragged than as sliders; keep
  its value as a contributor slice ("Stateful previews").
- **Consequences move with the setting.** Draw outcomes the user weighs (such as how
  often an alert would have fired or how many pages exceed a budget) beside the setting,
  updating with every change.

## Placement and space

Keep each control within sight of what it changes so the user watches the effect while
moving it. Fields written in `<aside>` and in the preview are both submitted, and presets
and Reset set both.

When tuning against supplied measurements, start with one comparison row per
independently tuned item — keeping its prior and working settings, outcomes, and
supplied alternatives' outcomes together beside its controls, and grouping coupled
settings in the same row. Preserve that comparison when the interaction becomes a final
record. For a visual design, give each candidate room to be judged; when controls crowd
candidates, use an inspector to edit the selected item while candidates remain visible
for comparison.

Give the playground room with `data-width="available"` inside its `lf-group` or place the
group as a workspace body (`references/page-layout.md`). Keep the premise focused on what
the user is setting and why; leave visible preview facts in the preview, and move
supporting qualifications into a disclosure or `lf-gloss`.

For an A/B comparison, mount both candidates with the same configuration and starting
content. When candidates sit side by side, align their names, notes, and drawings in rows
so names start level regardless of wrapping, while each drawing keeps its own height.

Keep controls still as the user operates them. When one shared preview resizes as the
user switches candidates or cases, place controls in `<aside>` or above the preview
rather than below it, hold the preview's frame to a fixed height for its tallest state,
and keep any status line above it to one non-wrapping line (or below the frame).

## Decision fidelity

Start from the real artifact: wrap the existing component, document, or generated output
rather than redrawing it in page markup. Load companion assets from `vendor/` or
`leaf page media` (`references/authoring-evidence.md`), served from the page's own
origin.

Show each candidate as the interface being decided: its content, controls where proposed,
surrounding context, and the states that tell candidates apart. A rough sketch or
wireframe is fine if it shows those things; naming a control in prose does not show it.
Wire an interaction where trying it tells more than static states side by side (such as a
menu opening or a card rising on hover). Use product copy for visible and accessible
text, and put prototype commentary in the surrounding playground only where needed.

When changing an existing interface, include its current state as a labeled baseline,
derive each candidate from it, and change only what is under review. Copy everything else
from the product's files (controls, words, icons, logos, theme tokens, interaction
state). The user reads any difference as part of the proposal, so never substitute an
emoji, Unicode symbol, or dot for an icon or logo — leave a plain blank of its size where
a part cannot be copied.

When comparing a component's own behavior (focus handling, internal state), mount it
through its production entry point or build and serve each candidate's source revision; a
DOM copy loses listeners, state, and lifecycle. Wiring a copy is fine only to bring a
candidate into a visual state under review (such as hovering a card).

## Controls, samples, and output

Field value types and naming: range/number inputs submit a number, checkboxes submit
boolean `true`/`false`, `<select multiple>` submits a list of selected option values,
other fields submit strings, and an unchecked radio group submits `null`. Use lowercase
letters, digits, and hyphens for field `name`s. Controls without a `name`, or belonging to
a `<form>` of their own, are not fields. In the `reading` theme, plain controls wear
Leaf's faces (`references/page-layout.md`, "Page CSS and Leaf's controls"); `<aside>`
stacks fields with labels above and fieldset radios one per line, while preview controls
use your own layout.

Radios keep every option's label visible; `select` saves space across many items at the
cost of hiding unselected labels. When an `<aside>` option or fieldset needs more
explanation than its label (diagram, animation, trade-off), put `<div popover>` directly
inside its `<label>` or `<legend>`: Leaf opens it beside the rail on hover and adds a
quiet info button to pin it open.

Keep the configuration the user is choosing apart from preview cases and inspection
settings: place inspection controls in a `<form method="dialog">` of their own so their
page-local state stays outside submitted values. Changing the case keeps the
configuration, applying a preset keeps the case, and every candidate shows the same case.
Include data in the configuration only when editing that data is itself the task.

Factor the decision to keep cardinality low: put mutually exclusive whole designs in
candidate radios with coherent defaults, and put a parameter in `<aside>` only when it is
an independent axis the user needs to decide alongside the candidate, applies to every
candidate, and visibly changes the preview. Offer presets only for useful multi-parameter
starting points (never mirroring candidate names), setting every field the preset's look
depends on; inspect every preset in both themes and name it for its outcome (`Compact`,
not `Preset 2`).

Pressing the noninteractive body of a candidate box holding a single radio of its group
selects that radio (buttons, editors, and media inside remain operable). Do not duplicate
the candidate selector in `<aside>`. Style candidates and the chosen state in page CSS
(such as `:has(:checked)` with `--lf-accent`), and give every field label, fieldset,
radio label, candidate box, and preset an `id` so user comments anchor to it. Because a
`<label>` names only its first control, place `<output for="NAME">` beside the `<label>`
rather than inside it; `<output for>` joins `<select multiple>` values with commas.

For animation comparisons, compose `lf-motion` inside the playground's preview as
`motion`'s author instructions describe, keeping duration or easing controls only when
the user is choosing those parameters.

Apply shared parameters with page CSS: from first paint, Leaf sets each field's value on
`lf-playground` as `--playground-NAME` and `data-playground-NAME`. Numbers arrive bare
(add units in CSS), text fields arrive quoted for `content`, and `<select multiple>`
values arrive space-separated for `[data-playground-NAME~="VALUE"]`:

```css
.notification-candidate {
  border-radius: calc(var(--playground-radius) * 1px);
}
#notification-playground[data-playground-compact="true"] .notification-candidate {
  padding: var(--lf-sp-2);
}
```

Embed whole-page or Leaf-interface candidates in `<lf-sample window>` inside the preview
(`references/live-samples.md`), keeping comparison labels and controls outside the
samples and keying each candidate's template `<style>` on `:root[data-playground-NAME=…]`
(Leaf mirrors the playground's properties and attributes onto each sample's root from
first paint and after Reset).

`lf-playground-output` is the task sent to the agent on submission: name the object,
where the change goes, and the verification the user should inspect afterward (such as a
before-and-after comparison). Unless the page draws custom submit/reset actions, the user
opens the output text only on request via a button beside Reset and Submit, so keep every
value they need before submitting visible on the page; `detail.values` sends every field
anyway. After submission, the button reads **Undo choice** while working values and
instruction match the saved choice; editing either restores submit, and Undo withdraws
the choice while keeping working values. Unsubmitted `tune` changes reach thread messages
as `unsent` (`references/conversation-loop.md#delivered-event-batches`); any value out of
range for the message's revision shows as that field's authored value.

## After applying a configuration

A playground whose submitted configuration you have applied becomes a record: author each
field at the chosen value so the preview, Reset, and the page's account agree, and keep
it open beside what came of the choice. Keep the recorded configuration identifiable when
the user explores further; label a changed preview as the working configuration, and let
Reset return to the record.

## Stateful previews

Write a preview's script as an inline `<script type="module">`
(`references/page-behavior.md`, "A page script").

The playground owns working values: its immutable `values` record holds fields,
contributor slices, or both, and reads `undefined` until the playground has drawn.
Declare structured slices by setting `slices`, e.g.
`playground.slices = { filters: { default: DEFAULT_FILTERS, editor: "query-editor" } }`,
where `editor` is the id of the element holding the slice's controls (keep visual
candidates outside `editor` so their focus stays in place while controls change the
design). Read a slice from `values` and write it via `playground.values = { filters: next }`
on input. `values` holds what the playground last drew, so synchronous reads right after
declaring a slice or assigning `values` return the prior record until the following
`change` event. Keep slice names distinct from field names, leave `name` off the slice
editor's controls, and keep no second configuration object. Reset restores authored
defaults, edits from another tab sync in, and Undo withdraws a submission while keeping
working values.

`lf-playground` dispatches `change` on itself whenever configuration changes and on first
draw (field `change` events also bubble to it). A script that writes the task sets
`playground.instruction` to plain text as it draws (line breaks and indentation stay when
copied or sent; leading/trailing whitespace is trimmed; keep `lf-playground-output`
markup instead when not setting `instruction`). Use `whileInterfaceConnected` so the page
holds first presentation until painted (`references/extending-leaf.md`, "Connection and Effect lifetimes") and re-declares slices on reconnect:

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

A slice-only preview needs no form field. To draw custom submit/reset buttons instead of
Leaf's action bar, write `<button type="submit">` and `<button type="reset">` inside the
playground (the script may move them; Leaf handles presses, keys, and **Undo choice**
wording, while `lf-playground-output` stays where written). Because `lf-playground-preset`
sets only form fields, offer slice presets as buttons inside the slice editor that write
the preset's whole value in one gesture (single Undo step) with `aria-pressed` on the
matching button.

Keep native editors mounted and skip writing their value when it already matches. For a
structured configuration, set `contract` on `lf-playground` to a `$data.contracts` entry
in `page/registry.json` whose schema validates the complete `values` object (fields and
slices) at admission.

When candidates draw from user-edited data (filter rows, graph nodes), store that data as
one contributor slice in a view-independent form: stable item keys, relations by endpoint
keys rather than position or color, and one decision per item reported as accepted,
rejected, or undecided in display-independent order. Apply mutations once and render
candidates, counts, and measurements from that single state; convert canvas/SVG pointer
input to model coordinates once with a matching keyboard route; give each item a stable
element id for Design mode; and dispatch `lf-layout` (`references/extending-leaf.md`,
"Connection and Effect lifetimes") after geometry-changing gestures.

Before handoff, exercise comparison, submission, Reset, reload, and `leaf page export
--runtime` (capturing any fixtures locally so reopening and exporting need no network):
verify previews and measurements reflect chosen values, the standalone instruction makes
sense without the preview, focus lands cleanly after adding/removing rows, and decisions
survive filtering, reordering, Reset, and reload.
