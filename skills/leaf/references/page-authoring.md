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
effect where they act, and make it clear which action sends you an answer.
For a decision you need to receive, see `authoring-questions.md`.
A control for exploring the page can stay local.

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
destination in every section, decision and reply that names it. The user reaches each
of those on its own, from the contents or Questions, and opens what it names from there to
check it. A fragment link (`<a href="#decision">`) previews its target's name, first
lines, answer, and threads on hover or focus. Use `#<widget-id>:<key>` to link to a
widget's addressed part when its instructions define a key.

## Read the page reference

Look through the selected packages before building a part. Read their
instructions, scan the available elements and classes, and read the
schema and instructions for each entry you use. This example looks up a
choice.

```bash
leaf page reference <page> | jq -r '.["$instructions"] | to_entries[] | .key as $audience | .value | to_entries[] | "# \(.key) (\($audience))\n\n\(.value)"'
leaf page reference <page> | jq -r 'keys_unsorted[] | select(startswith("$") | not)'
leaf page reference <page> | jq -c '.["lf-options"]'
```

When combined package instructions exceed your tool's output limit,
inspect `.["$instructions"] | map_values(map_values(length))` and read
one package's instructions with
`.["$instructions"]["<audience>"]["<package>"] // empty`. Check sizes
first when a page selects several packages. Select
`.["<name>"].description` for any unfamiliar entry name.

For each entry you use, also read the entries of the other Leaf
elements its `example` uses, and the data contract each of its
`inputs` and `outputs` names, at `.["$data"].contracts["<id>"]`. A
contract's `instructions.producer` says how to supply its data. Keys
beginning with `$` describe the layer as a whole.

## Style the page

Write a complete HTML document with a `<title>`, `<meta name="description" content="…">`
for link previews, an explicit `<head>` and an explicit `<body>`. Keep the `<title>` to
a few words, about 24 characters, so a browser tab shows it whole, and put the full
headline or question in `<h1>`. Leaf supplies the viewport, runtime and selected themes.
Close custom tags explicitly.

Write CSS in `<style>`, or in `page/` linked from `<head>` as
`<link rel="stylesheet" href="/page/styles.css">`. Linked `page/` stylesheets are
captured with each revision, embedded in static and `--runtime` exports, and update
open pages in place without reloading. Past a short single-file draft, keep CSS and
scripts in `page/` (such as `page/styles.css` and `page/app.js`) so later edits touch
only the changed file.

Where the page has no theme, choose the type, colours and spacing that suit this subject,
in the page's own CSS. Leaf adds none of its own there, so what you leave unstyled shows
in the browser's black Times, and a picture shows at its own size however narrow its box.
A theme gives ordinary HTML a look that page styles override. Leaf’s widgets, classes
and panel keep their styling either way: an unlayered page rule for a bare control,
disclosure or code block (`button`, `details`, `pre`) stops at Leaf’s panel and thread
cards, and in a widget at the elements that wear a class of Leaf’s, as its buttons,
disclosures and code blocks do. It still reaches a widget’s few plain links, labels and
inline `code`. A heavier selector (`button:hover`, `.card button`) or an `!important`
reaches them, so give your own controls a class and name it (`.card .action`), or name a
widget’s id to restyle that widget (`#triage button`). A rule for your drawings, such as
`svg` or `.story svg`, leaves Leaf’s own symbols in the page as they are. Set
`--lf-paper`, `--lf-ink` and `--lf-accent` on `:root` to carry your palette
through to Leaf’s controls. A page with light colours only opens white for someone who
keeps their browser dark. To follow the browser, set `color-scheme: light dark` on
`:root` and write each colour as `light-dark(<light>, <dark>)`. For a palette in one
scheme, set `color-scheme` to that scheme, so controls, status text and syntax colours
match. The font tokens are `--lf-serif`, `--lf-sans` and `--lf-mono`. The page reference
lists the available tokens under `$public-styling`.

For a Leaf Layout or page-level tabs, put `<main>` directly inside `<body>`.
On `main`, `layout-column` suits prose-led documents with a reading measure and
room for wide figures; `layout-workspace` suits dashboards and tools with
independently scrolling regions and a pinned header and footer. You can also
omit a Layout and write your own wider layout, or stay on `layout-column` and
give wide comparisons, charts, or diagrams `data-width="available"`
(`page-layout.md`, "Bounds and widths"). Leaf’s panel floats over the foot of
the window and reserves no space. See `page-margins-and-layers.md` when adding cascade
layers, a CSS reset or framework, or rules targeting Leaf’s controls.

## Markup

Widget attributes hold scalars and children hold prose. A widget whose body is data or
Markdown (such as `lf-code`) holds its text in an inline `<script type="text/plain">`,
unescaped, or in a `<pre>` with `&`, then `<` and `>`, escaped; use `<pre>` where the
text contains `</script>` or inside a thread reply. One newline right after either
opening tag is dropped. Put unbreakable technical identifiers — filenames, paths, symbol
or test names, commands, and flags — in `<code>` so they break cleanly inside narrow
prose, flex, and grid boxes (the `table` entry in the page reference covers cells).

For formulas use `<code class="language-math">`, inside `<pre id="…">` for
display math. For source use `<pre><code class="language-…">` with a name from
`$languages.names` or an alias such as `js`. Keep logs plain. For files and
figures see `authoring-evidence.md`.

Wrap wide fixed-width media or custom blocks (such as a wide SVG drawing, image, video,
or timeline) in `.lf-scroll` for keyboard-accessible horizontal scrolling. Native
`<table>` and `<pre>` blocks need no wrapper: in the column or a flow container
(`page-layout.md`, "Document flow"), they widen up to `wide` (`page-layout.md`, "Bounds
and widths"); past that, a themed page scrolls them sideways (`table` in the
page reference).

## Stable anchors

The reader can select words directly. To point at a whole element, the
reader needs it to have an `id`. Give sections, major blocks and Leaf
elements meaningful ids on the smallest unit a reader would comment on
or link to: one figure with its caption, or each entry (`<tr>`, `<li>`,
or an `<article>` card that opens with its heading) of a set the reader
would respond to one entry at a time. Each `id` adds a target to pick
among, so put a single `id` on the block when its entries are dense
reference data, such as a numeric lookup table.
A heading gets a link from its own id, its `hgroup`’s id, or the id of
the section or article it opens. Keep ids stable through revisions so
comments, reading position and comparisons follow the work.
