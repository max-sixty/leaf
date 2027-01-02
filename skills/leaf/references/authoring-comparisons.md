# Options to compare

Use this alongside `authoring-questions.md` whenever options are approaches, designs,
wordings, or behaviors.

## Pictures and wording

Show each option as the user will actually experience it—an operable interaction, a
drawing in the same frame, a current-vs-proposed capture with the fault marked, or the
exact wording in place. Vary only what the choice changes, show visual downsides directly,
and keep explanatory captions outside the example's own frame (e.g. in `<figcaption>`) so
they never read as part of the UI being judged.

Build screen mockups in page HTML scoped with `@scope (#its-id)` so the user can select
words and comment on any part (words inside an `<iframe>` or custom shadow root cannot be
commented on; frame only previews that genuinely require an isolated document). For phone
widths, wrap the mockup in a phone-width box with `container-type: inline-size` and use
container queries.

- **Take-or-keep change**: lead above the options with one before-and-after capture pair
  (or current capture beside a sketch if unbuilt). Keep secondary variants, diagnostic
  captures, and deeper tradeoffs below (`authoring-evidence.md`, "Interactive and visual
  evidence").
- **Distinct designs**: put each option's example inside that option (putting the current
  design in the keep option, or above the options if none keeps it). Give capture tables
  across options identical columns in the same order (`authoring-evidence.md`, "Source
  files and media").
- **Sizing**: put `data-width` on the wide block itself (`lf-options`, figure, or
  playground) so prose keeps its column (`page-layout.md`, "Bounds and widths"). Crop
  captures to what differs and scale so options fit the window together.

## Options the user tries

When the user tests options interactively (stepping states, replaying motion, dragging
widths), let the control that previews an option also record the pick—use a playground
(`leaf package list`) whose choice form records the pick and whose view form holds local
scene controls. Never pair standalone preview or playback buttons with static options or
a second `lf-options`, which separates trying from picking and lets preview and recorded
choice diverge. When upgrading an existing question into a playground, reuse its `id`.

## Asked blind

For purely visual or editorial picks, ask blind so the user judges by eye: draw the same
example each way, title options “The first” and “The second” (plus “No real difference” to
keep current), randomize which is current, omit any recommendation or identifying label
(`alt` text included), and state the new option's cost once above the options. Reveal
which was which after they pick.

## A page that compares approaches

Keep the title and headings neutral, develop each approach to equal depth on the same
example, list open questions for each, label any recommendation clearly as advice, and
defer implementation detail until after the pick.
