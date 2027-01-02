# Options to compare

For a question whose options are approaches, designs, wordings or behavior.
`authoring-questions.md` covers what every question holds.

## Pictures and wording

Show each option as the user would meet it: an operable interaction, a drawing of the
arrangement or mechanism in the same frame as the others, a capture of the current
interface beside the change with the fault marked, or the wording in place. Vary only
what the choice changes, and show a visual downside rather than describe it. Keep labels
and notes describing a shown example outside the example's own frame, such as in a
`<figcaption>` above it, so they do not read as part of what is shown.

Draw a mockup of a screen in the page's own HTML, with its CSS inside `@scope (#its-id)`,
so the user can select words in it and comment on any part. Words inside an `<iframe>` or
a shadow root you write take no comment in place, so frame only a preview that needs its
own document, such as a running app or code whose global styles or scripts can't share the
page. For a phone's width, put the mockup in a box that wide with
`container-type: inline-size`, and write container queries where the app has media queries.

For the comparison above the options of a question whether to take a change, use a
before-and-after capture pair when both are captured, or a capture of the current
interface beside a concrete sketch when the change is not built yet. Keep alternative
variants, diagnostic captures and deeper tradeoffs out of that primary view
(`authoring-evidence.md`, "Interactive and visual evidence").

For distinct designs or alternatives, put each option's own examples inside that option,
where the user picks it, showing the current design in the option that keeps it (or
above the options when none does). Give options that hold tables of captures the same
columns in the same order (`authoring-evidence.md`, "Source files and media").

When pictures or `across` cards need more than the column, put `data-width` on that block
(the `lf-options`, figure or playground with `controls`), so prose keeps the column's edge
(`page-layout.md`, "Bounds and widths"). Crop option pictures to the region that differs
and scale them so options fit the window together; the reader can open each image full
size.

## Options the user tries

When the user tries the options by operating them, such as stepping each through the same
states or dragging a width across a threshold, let the control that tries an option also
record the pick: ask with a playground (`leaf package list`), whose fields are the pick and
whose local controls change only the scene, such as a width or a color scheme. A separate
choice widget beside those controls makes the user select each option twice, and the
preview can then show one option while the record holds another. So when you make an
existing question's comparison interactive, move the question into the playground under
the same id.

## Asked blind

Where a choice turns only on which version looks or reads better, you can ask it blind, so
the user picks by eye rather than by what is new or what you would choose. Draw the same
example each way, title the options “The first” and “The second”, and say that one is
current without saying which. Flip a coin for which comes first, since a user who knows
that the current one usually does would see through it. Recommend nothing, give the new
one's cost above the options, and offer “No real difference”, which keeps the current
one. Nothing the user can read, such as a caption or a picture's `alt`, should tell them
apart. Once they pick, say which was which.

## A page that compares approaches

Ask the question in the title and headings without prejudging it: develop each alternative
to the same depth on the same example, list its open questions, mark any recommendation as
advice, and leave implementation details until after the pick.
