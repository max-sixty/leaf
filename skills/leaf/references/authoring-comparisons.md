# Options to compare

Use this alongside `authoring-questions.md` whenever options are approaches, designs,
wordings, or behaviors.

## Pictures and wording

Show each option as the user will meet it: an operable interaction, a drawing in the same
frame as the others, a current-vs-proposed capture with the fault marked, or the exact
wording in place. Vary only what the choice changes, show visual downsides directly, and
keep explanatory captions outside the example's own frame, such as in `<figcaption>`, so
they never read as part of what is shown.

Build screen mockups in page HTML scoped with `@scope (#its-id)` so the user can select
words and comment on any part. Words inside an `<iframe>` or custom shadow root take no
comment in place, so frame only previews that genuinely need an isolated document. `c`
pressed in a frame comments on the whole of it, but only where the frame shows a file
under `page/` or a `srcdoc`, without `sandbox`: Leaf hears no key in any other, or in a
frame inside a frame. For a phone's width, put the mockup in a phone-width box with
`container-type: inline-size` and use container queries.

- **Take-or-keep change**: lead above the options with one before-and-after capture pair,
  or a current capture beside a sketch if unbuilt. Keep secondary variants, diagnostic
  captures, and deeper tradeoffs below (`authoring-evidence.md`, "Interactive and visual
  evidence").
- **Distinct designs**: put each option's example inside that option, showing the current
  design in the keep option or above the options if none keeps it. Give capture tables
  across options identical columns in the same order (`authoring-evidence.md`, "Source
  files and media").
- **Sizing**: put `data-width` on the wide block itself (`lf-options`, figure, or
  playground with `controls`) so prose keeps its column (`page-layout.md`, "Bounds and
  widths"). Crop captures to what differs and scale them so options fit the window
  together.

## Options the user tries

When the user tests options by operating them—stepping through states, replaying motion,
or dragging widths—let the control that tries an option also record the pick. Where a
form fits, ask with a playground (`leaf package list`) whose choice form records the
pick and whose view form holds local scene controls. A separate choice widget beside
preview controls makes the user select each option twice and lets the preview and
recorded pick diverge. When making an existing question interactive, move it into the
playground under the same `id`.

## Asked blind

Where a choice turns only on which version looks or reads better, ask blind so the user
judges by eye. Draw the same example each way, title the options “The first” and “The
second”, and say that one is current without saying which. Flip a coin for which comes
first, recommend nothing, state the new option's cost once above the options, and offer
“No real difference” to keep the current one. Keep identifying clues out of captions and
`alt` text, and reveal which was which once they pick.

## A page that compares approaches

Keep the title and headings neutral, develop each approach to equal depth on the same
example, list its open questions, label any recommendation as advice, and defer
implementation details until after the pick.
