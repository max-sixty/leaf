# Page authoring

How to write a page's HTML and CSS so that Leaf's parts work in it. `defaults.md`, "Write
the page" and "Choose the parts", covers what the page holds and which parts to use.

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

Write a complete HTML document with a `<title>`, a meta description for link
previews, an explicit `<head>` and an explicit `<body>`. Leaf supplies the viewport,
runtime and selected themes. Close custom tags explicitly. For interactive behaviour see
`page-behavior.md`.

Write CSS in `<style>`, or in `page/` linked from `<head>` as
`<link rel="stylesheet" href="/page/styles.css">`. Linked `page/` stylesheets are
captured with each revision, embedded in static and `--runtime` exports, and update
open pages in place without reloading. Past a short single-file draft, keep CSS and
scripts in `page/` (such as `page/styles.css` and `page/app.js`) so later edits touch
only the changed file.

A theme gives ordinary HTML a coordinated look that page styles can override. Without
one, start from browser defaults. Leaf’s widgets, classes and panel keep their styling
either way. Scope page CSS rules to your own classes or widget ids (`#triage button`).
Leaf’s panel and thread cards resist selectors up to one class (`button`, `.card`),
while heavier selectors (`button:hover`, `!important`) reach them unless scoped. Set
`--lf-paper`, `--lf-ink` and `--lf-accent` on `:root` to carry your palette
through to Leaf’s controls. Set `color-scheme` to `light` or `dark` for a
single-scheme palette so controls, status text and syntax colours match. The font tokens
are `--lf-serif`, `--lf-sans` and `--lf-mono`. The page reference lists the
available tokens under `$public-styling`.

For a Leaf Layout (`layout-column` or `layout-workspace` on `main`) or page-level tabs,
put `<main>` directly inside `<body>`. Leaf’s panel floats over the foot of
the window and reserves no space. See `page-layout.md` for geometry, and
`page-margins-and-layers.md` when adding cascade layers, a CSS reset or framework,
or rules targeting Leaf’s controls.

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
`$languages.names` or an alias such as `js`. For files and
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

A fragment link (`<a href="#decision">`) previews its target's name, first
lines, answer, and threads on hover or focus. Use `#<widget-id>:<key>` to link to a
widget's addressed part when its instructions define a key.
