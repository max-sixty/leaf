Use `lf-playground` to let someone try changes on a live preview and send
the settings they want. A fixed choice can use `lf-options` instead.

## What the reader is deciding

Let the reader see the result while their hand is still on the control.
Someone tuning a line of type for a book cover needs to see the whole
cover. Which word wraps first on the smaller paperback? A single
control for scale can help them explore quickly if they can also see
the type sizes in points that will go to the printer.

For a change to an existing design, put today's version beside the
candidates. Use the real component with its own assets and behaviour
where possible. Hold the starting content, scale and state constant so
differences mean what they appear to mean. Keep the controls and the
parts being compared still as settings change. Whole pages can run in
`<lf-sample window>` (`references/live-samples.md`), and `lf-motion` can
play several animations in sync.

## Arrange the comparison

Give the playground room to work (`data-width="available"` or a workspace).
The surrounding `lf-group` asks the question. Put controls beside what
they change. Shared controls in a direct `<aside>` stay in view with the
actions, on the right by default or above a full-width comparison with
`controls="toolbar"`. For a full-width surface of your own, put controls,
preview and a submit button together in the body of the playground.

Let the reader compare alternatives together and inspect one closely.
For tall candidates, let them switch between a scaled overview and
actual size. Give each alternative its own radio and show the selection
on the design itself with `:has(:checked)`. Clicking the body of a card
with a single radio selects it. Other controls stay operable.
Keep a setting separate when the reader might want it with any design.
A preset can name a combination worth trying. For a subtle distinction,
a `<div popover>` inside a label or legend holds a detail the reader can
open there.

## What reaches the agent

Distinguish trying a case from choosing a setting. In a fare calculator,
the sample journey can change without changing the rates. Put those
local controls in a direct `<form method="dialog">`. Leaf leaves them
out of submission and Reset. Include the journey in the submitted
settings when the user is choosing a trip.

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

Write stateful preview logic as a declared page widget (`page/registry.json` +
`page/widgets/<tag>.js`, `references/page-behavior.md`) placed inside `<lf-playground>`.
Import `PlaygroundShare` and `PlaygroundMessage` from `/widgets/lf-playground.js`:

- Read `{ values, instruction }` reactively through
  `reads: { playground: { provider: PlaygroundShare, optional: true } }`; the widget can
  mount before its playground does, so a required read fails the widget there.
- Declare structured slices by reporting `{ slices: { filters: { default: DEFAULT_FILTERS } } }`
  (add `editor: "query-editor"` when a slice has an interactive editor whose focus should
  stay independent of visual candidates, keep slice names distinct from field names, and
  leave `name` off slice editor controls).
- Update slices with `$.send(PlaygroundShare, PlaygroundMessage.SetValues({ values: { filters: next } }))`
  and set the submitted instruction with
  `$.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ instruction }))`.

```js
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const FIRED = { 0.5: 31, 1: 12, 2: 4 };

const AlertOutcome = Html.component({
  name: "page/AlertOutcome",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: { playground: { provider: PlaygroundShare, optional: true } },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const threshold = h.reads.playground?.values?.["5xx-threshold"] ?? 1;
    const count = FIRED[threshold] ?? 0;
    return h.p.text(`Would have fired ${count} times`);
  },
});

export default defineWidget("lf-alert-outcome", AlertOutcome);
```

`<lf-playground-preset>` targets declared slices alongside form fields. For structured
values, point `contract` on `lf-playground` at a `$data.contracts` entry in
`page/registry.json`.

Store user-edited data (filter rows, graph nodes) as one view-independent slice with
stable item keys, endpoint-keyed relations, and display-independent item decisions
(`accepted`, `rejected`, or `undecided`). Convert canvas or SVG pointer input to model
coordinates with a matching keyboard route, and dispatch `lf-layout` after geometry
changes.

Before handoff, verify that previews and measurements match values, the standalone
instruction reads on its own, fixtures are local, and decisions survive Reset and reload.
