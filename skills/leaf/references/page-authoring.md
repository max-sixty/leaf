# Page authoring

## Design

What would make this page exceptionally useful to the person opening it?
Someone checking a service all day needs to spot the one thing that changed
without hunting for it each time.

Give that experience the best space on the page. Keep titles, introductions,
callouts, and navigation compact so the first screen on desktop shows the
main finding, visual, comparison, or decision controls. Let size, weight and
space say what matters most, not a coloured edge on a box. Choose type,
colour, spacing and tone that belong to the subject. A draft or screenshot can
tell you exactly what the page must hold while leaving its whole design open.

## Show the subject

Give people the thing they came to judge. Let them try a proposed interaction,
see a change on a real example, or read the exact words in question. A draft of
a screen that exists holds everything that screen holds, at its real size. A
plan shows what it changes before it asks anything. Where that is the path a request, a
record or a person takes, draw today's, with what the plan adds or removes marked on it.
Then it says the worst it could do, such as what someone would lose or be locked out of,
whether that can be undone, and what you will do to prevent it.

Explain through one case, from the first sentence under the title. Start with what a
person does and what they see today, then the same case after any change, and only then
how it works and what you measured. A page or section that answers “Why does the upload
fail?” opens “You drop in a 3 GB video and the bar stops at 99%”, and gives the cause
after that. The reader doesn't know the names you have been working with.

Arrange the page around the comparisons people make. What should they see
together? What should hold still as they change one thing? Put what they
compare side by side in a container with the class `lf-compare` (its entry in
the page reference says how), which keeps matching parts, such as captions and
pictures, level when one side’s text wraps to more lines. Let them see the
effect where they act, and make it clear which action sends you an answer
(`authoring-questions.md`). A control for exploring the page can stay local.

## Show what a claim rests on

Let the reader check a claim on the spot. Show the decisive case or source
lines beside it, in context. Keep the supporting material on the page, a
disclosure away when long. When size or privacy prevents that, say how to
reach the rest. Quote sources faithfully, distinguish illustrative material
from observations, and check calculations and units against the inputs.
Call out conflicts in the evidence.

## Reading cost

Give someone arriving now enough to act or understand the result, including
any caveat that could change their mind. Let someone scanning the headings
find the result they need. What would they have to remember across a
scroll or a click? Weigh that cost against the attention a detail takes
when it stays in view.

Link each pull request, issue, commit, URL, and file or source line with a known
destination in every section, decision and reply that names it, since the user may reach
that one first and opens what it names to check it. A link to an `id` on the page
previews its target on hover or focus.

## Read the page reference

Read the selected packages' instructions, scan the names, and read the entry of each
element you use, with those of the other Leaf elements its `example` uses:

```bash
leaf page reference <page> | jq -r '.["$instructions"] | to_entries[] | .key as $audience | .value | to_entries[] | "# \(.key) (\($audience))\n\n\(.value)"'
leaf page reference <page> | jq -r 'keys_unsorted[] | select(startswith("$") | not)'
leaf page reference <page> | jq -c '{ "lf-options", "lf-option" }'
```

Where an entry's `inputs` name a data contract, `.["$data"].contracts["<id>"]` says how to
supply it. Where the packages' instructions exceed your tool's output limit, read one at a
time, at `.["$instructions"]["<audience>"]["<package>"]`.

## Style the page

Write a complete HTML document with a `<title>` of about 24 characters, so that a browser
tab shows it whole, the full headline or question in `<h1>`, a
`<meta name="description" content="…">` for link previews, and an explicit `<head>` and
`<body>`. Close custom tags explicitly. Leaf supplies the viewport, the runtime and the
selected themes. Past a short draft, keep CSS and scripts in files under `page/`, linked
as `/page/styles.css`, so that a later edit touches only the file it changes.

Where the page has no theme, choose the type, colours and spacing that suit this subject,
in the page's own CSS. Leaf adds none of its own there, so what you leave unstyled shows
in the browser's black Times, and a picture shows at its own size however narrow its box.
Pad a table's outer cells on their outer sides too, by about 8px as Leaf's themes do: the
user can point at a whole row, and its highlight stands on the row's edge, where words
without padding would touch it.
Set `--lf-paper`, `--lf-ink` and `--lf-accent` on `:root` to carry your palette through to
Leaf’s controls. A page with light colours only opens white for someone who keeps their
browser dark: set `color-scheme: light dark` on `:root` and write each colour as
`light-dark(<light>, <dark>)`, or, for a palette in one scheme, set `color-scheme` to that
scheme, so controls, status text and syntax colours match. The font tokens are
`--lf-serif`, `--lf-sans` and `--lf-mono`, and `$public-styling` in the page reference
lists the rest.

Give your own controls a class and style that (`.card .action`). A bare rule for `button`,
`details` or `pre` leaves Leaf’s own as they are, but one for `a`, `label` or `code` reaches
a widget’s plain links, labels and inline code, and a heavier one (`button:hover`,
`.card button`) or an `!important` reaches all of them. To restyle one widget, name its id
(`#triage button`).

On `<main>`, directly inside `<body>`, `layout-column` gives a prose-led document a reading
measure, with `data-width="available"` for a chart, comparison or diagram that needs the
window, and `layout-workspace` gives a dashboard or tool regions that scroll by themselves
(`page-layout.md`). Or write a layout of your own. Leaf’s panel floats over the foot of
the window and reserves no space.

## Markup

Put filenames, paths, symbol or test names, commands and flags in `<code>`, so that they
break cleanly inside narrow boxes. Source, or a command to run, goes in
`<pre><code class="language-…">`, which Leaf gives a Copy button; a log or other output
goes in a plain `<pre>`. A formula goes in `<code class="language-math">`, which stands
on a line of its own inside `<pre id="…">`. A widget whose body is data or Markdown (such as `lf-code`)
holds it in an inline `<script type="text/plain">`, unescaped, or in a `<pre>` with `&`,
then `<` and `>`, escaped; use `<pre>` inside a thread reply or where the text contains
`</script>`. Wrap a wide drawing, picture, video or timeline in `.lf-scroll`, and on a page
with no theme a wide `<table>` too: a theme scrolls that by itself.

## Stable anchors

The reader can select any words, but can point at a whole element only if it has an `id`.
Give one to each section, figure and Leaf element, and to each entry (`<tr>`, `<li>`, or an
`<article>` that opens with its heading) of a set the reader would respond to one entry at
a time. A dense lookup table needs only one, on the whole. A heading gets a link from its
own id or that of the section it opens. Keep ids stable through revisions, so comments,
reading position and comparisons follow the work.
