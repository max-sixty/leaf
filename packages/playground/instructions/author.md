Use `lf-playground` when the reader tunes settings against a live
preview, compares candidates through shared controls, approves editable
wording or a multi-field proposal as one submitted snapshot, or steps
through states without submitting a choice (`explore`). A fixed choice
the reader judges from each option's own pictures and words can use
`lf-options` instead.

## What the reader is deciding

Let the reader see the result while their hand is still on the control.
Someone tuning a line of type for a book cover needs to see the whole
cover. Which word wraps first on the smaller paperback? A single
control for scale can help them explore quickly if they can also see
the type sizes in points that will go to the printer.

For a change to an existing design, put today's version beside the
candidates. Put `class="lf-compare"` on the container holding side-by-side
preview cards or candidates (`.lf-compare` in the vocabulary) so matching
headers, captions, and previews stay level when text wraps. Use the real
component with its own assets and behaviour where possible. Hold the
starting content, scale and state constant so differences mean what they
appear to mean. Keep the controls and the parts being compared still as
settings change. Whole pages can run in `<lf-sample window>`
(`references/live-samples.md`), and `lf-motion` can play several
animations in sync.

## Arrange the comparison

Put a single-screen tuning or design tool's `lf-group` inside
`<main class="layout-workspace">` (`references/page-layout.md`) with a single
stage container so the preview and controls fill the window (especially with
`controls="rail"`). Use `data-width="available"` when embedding a playground
inside a longer document.
The surrounding `lf-group` asks the question. Put controls beside what they
change. Direct stage children stay unwrapped inside `<lf-playground>`:

- A direct `<aside>` puts shared submitted choices in a sticky top bar by
  default, with any `<lf-playground-preset>` buttons above it. Add
  `controls="rail"` for a sticky right rail alongside narrow or fluid stages
  (on a narrow page it moves above the stage; omit it for wide fixed-width
  comparisons). A preview that adapts to its width with `@container` gives
  itself a container.
- A direct `<form method="dialog">` puts local scene or inspection switches
  (such as state, theme, or viewport) in a neutral `Preview` bar below `Choice`
  (or at the top in `explore` mode).
- For a full-width surface of your own, write a declared page widget inside
  `<lf-playground>` that reports `actions: true` through `PlaygroundShare`
  (below) so Leaf omits its default action bar.
- Radio `<fieldset>`s inside `<aside>` and `<form method="dialog">` draw as
  capsules automatically; stage `<fieldset>`s keep native radios unless they
  opt in with `class="lf-radio-group"`.

Let the reader compare alternatives together and inspect one closely.
For tall candidates, let them switch between a scaled overview and
actual size. Give each alternative its own radio in its card, so the
reader picks it where they see it, and show the selection on the design
itself with `:has(:checked)`. Clicking the body of a card
with a single radio selects it. Other controls stay operable.
Keep a setting separate when the reader might want it with any design.
Give each `<fieldset>`, option `<label>` or candidate card, and
`<lf-playground-preset>` its own `id` (not just the inner `<input>`) so the
reader can comment directly on each control or option.
Name each option in a few words, and say what it means and costs in a
`<small>` after the name, as in `<label id="width-wide"><input type="radio"
name="width" value="wide"> Always wide <small>114 characters. Code: one
rule.</small></label>`. On pointer devices, an option in a `<fieldset>` inside
`<aside>` or `<form method="dialog">` keeps those words out of its capsule and
shows them in a tooltip on hover or keyboard focus; on touch screens and print
they stay visible inline. To explain
a setting, write its name in its legend as an `lf-gloss`: the reader points at
the name to read the explanation, or presses it to keep it open.

## What reaches the agent

Distinguish trying a case from choosing a setting. In a fare calculator,
the sample journey can change without changing the rates. Put those
local controls in a direct `<form method="dialog">`: Leaf leaves them
out of submission and Reset while writing their values to
`data-lf-playground-field-*`, `--lf-playground-field-*`, and descendant
`<lf-sample>` previews. Include the journey in the submitted settings when the
user is choosing a trip.

Add `explore` on `<lf-playground>` when the reader is inspecting appearance
across options rather than recording a choice. With `explore`, Leaf omits
Submit, Reset, and `lf-playground-output`, posts no `tune` or `choose` events,
and places no obligation on On Me.

Name submitted fields with lowercase letters, digits and hyphens,
starting with a letter or digit. Range and number inputs send numbers,
checkboxes send booleans, multiple selects send arrays, and other fields
send strings. A radio group with no selection sends `null`. Place
`<output for="NAME">` beside the label. For a working CSS preview see
the `lf-playground` example in `leaf page vocabulary <page>`.

Write the task to carry out in `lf-playground-output`, unless a child
widget sets the instruction. Say where the result belongs and how to
check it. After applying the choice, set the fields' authored defaults
to the chosen settings. That keeps the design visible and gives Reset a known
point to return to.

## Stateful previews

Stage CSS can transition smoothly between field values using `var(--lf-motion-mark)`
and `var(--lf-motion-ease)`, disabled under `prefers-reduced-motion: reduce`.

A preview that computes its results from the fields needs only a page script
(`references/page-behavior.md`). The script reads each field from its
`data-lf-playground-field-NAME` attribute, and a `MutationObserver` on the playground hears every
change to them, including a preset, Reset and another tab:

```html
<p id="fired"></p>
<script type="module">
  const FIRED = { 0.5: 31, 1: 12, 2: 4 };
  const playground = () => document.getElementById("alert-playground");

  function draw() {
    const threshold = playground().getAttribute(
      "data-lf-playground-field-5xx-threshold",
    );
    document.getElementById("fired").textContent =
      `Would have fired ${FIRED[threshold]} times`;
  }

  const fields = new MutationObserver(draw);
  document.addEventListener("lf-page-interface", () => {
    fields.observe(playground(), { attributes: true });
    draw();
  });
</script>
```

Where the user edits something a field can't hold, such as filter rows or a graph, write a
declared page widget (`page/registry.json` + `page/widgets/<tag>.js`,
`references/extending-leaf.md`) inside `<lf-playground>`. It submits that data as a
structured slice through `PlaygroundShare` and `PlaygroundMessage`, imported from
`/widgets/lf-playground.js`:

- Read `{ values, instruction, chosen, choosable }` reactively through
  `reads: { playground: { provider: PlaygroundShare, optional: true } }`; the widget can
  mount before its playground does, so a required read fails the widget there.
- Declare structured slices in that read, with
  `report: () => ({ slices: { filters: { default: DEFAULT_FILTERS } } })`. Add
  `editor: "query-editor"` when a slice has an interactive editor whose focus should stay
  independent of visual candidates, keep slice names distinct from field names, and leave
  `name` off slice editor controls. Add `actions: true` in `report` when the widget draws
  its own Submit/Undo and Reset controls (omitting Leaf's footer bar and leaving
  `<lf-playground-output>` inline), and mark its submit button with
  `data-lf-playground-choose` so Leaf anchors its `[1]` shortcut badge there.
- Update slices with `$.send(PlaygroundShare, PlaygroundMessage.SetValues({ values: { filters: next } }))`,
  set the submitted instruction with
  `$.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text: instruction }))`,
  and submit, withdraw, or reset with `PlaygroundMessage.Choose()` and
  `PlaygroundMessage.Reset()`.

For structured values, point `contract` on `lf-playground` at a `$data.contracts`
entry in `page/registry.json`.

Store user-edited data (filter rows, graph nodes) as one view-independent slice with
stable item keys, endpoint-keyed relations, and display-independent item decisions
(`accepted`, `rejected`, or `undecided`). Convert canvas or SVG pointer input to model
coordinates with a matching keyboard route, and dispatch `lf-layout` after geometry
changes.

Before handoff, verify that previews and measurements match values, the standalone
instruction reads on its own, fixtures are local, and decisions survive Reset and reload.
