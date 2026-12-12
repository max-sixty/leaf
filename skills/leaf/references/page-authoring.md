# Page authoring

## Design

What the user came to see, decide or do settles what stands out first, what stays quiet,
what waits behind a press, and how the page is arranged. Leaf's checks find faults in a
page; whether it is good is your judgment on looking at it. Some things to weigh:

- Your skills for visual design, charts and writing apply here as they would to the same
  page in plain HTML.
- Leaf's widgets, Layouts and themes, and any the user installed, are worth looking
  through before you build a part yourself (`leaf package list`). Where none fits the
  design, your own HTML and CSS are better than one bent to it.
- A screenshot, an earlier version or an example shows what the page has to hold. Its
  arrangement and style may be what the user wants improved, so keep them where you would
  choose them again or the user asks for them.
- Every control costs the user attention. Remove one that gives them little before making
  it quieter.

## Show the subject

Before writing prose, decide what the view should show directly instead of asking the
reader to picture or piece it together:

- **Existing interfaces**: a screenshot cropped or marked so the eye lands on the point;
  for a visual change, a before-and-after pair (`authoring-evidence.md`, "Interactive and
  visual evidence").
- **Behavior or motion**: run it in a live sample (`live-samples.md`) or previews the
  reader plays and scrubs together. Show an order of events between actors as a stepped
  timeline, and discrete non-animated states as controls the reader switches directly,
  with no playback.
- **Unbuilt proposals or mechanisms**: draw them — placement, containment, data flow,
  state changes, today beside the proposal, and alternatives in one frame at one scale.
- **Numbers whose shape is the point** (trends, rankings, groups on one scale): a chart,
  labeling cited values, with exact values in a table below when readers need lookup.
- **Comparable items or lookup values** (settings, files, test results, mixed units): a
  table with one row per item, one column per fact, grouped or sorted by the primary scan
  dimension.
- **Wording being judged** (code, commands, messages): show the text itself. When the
  point is what code does, show its effect beside the code.

The page's vocabulary ("Read the registry") and other packages have widgets for many of
these forms, and the user can comment on the parts a widget draws. Draw your own where the
design needs something the widget can't show.

Add a drawing or chart only when geometry makes a relationship or pattern clearer than
words or a table: grouped boxes with no spatial meaning show less than a grouped table,
and cases with nothing visual to picture (such as a refactor's rationale and cost) belong
in prose. `authoring-evidence.md` covers evidence formats and custom drawings.

## Show what a claim rests on

Put the material behind each claim (the cases behind a count, records, code, or diff) on
the page with the claim, quoted rather than retold, so the user can check it without
leaving the page. Quote a rule or condition whole; excerpt logs or diffs to the lines
that establish the claim.

Put the key case or lines beside the claim and keep the rest on the page, collapsed behind
`<details>` when it is long ("Reading cost"). A collapsed source already stays out of
arrival reading, so keep it whole. Put links beside the quoted material rather than in its
place, except for facts the user already holds or routine status they take on trust (such
as a passing CI run). Where cases are too many, large, or private to include, show the
decisive ones and say how to reach the rest.

## Develop the work

Choose material from what the reader needs to understand or decide about the subject;
being asked to draft or revise a page does not make its wording the subject.

For a recommendation that changes behavior, show the before and after on a representative
case with real inputs, state, and output rather than a specification of what it should do:

<example>
<bad reason="Specifies the report instead of showing it.">

Bad: "Group failed imports by cause, keeping their source rows."

</bad>
<good reason="Shows a proposed report with illustrative content.">

Good: "Missing currency — 3 imports: rows 8, 19, 27."

</good>
</example>

Make an interaction operable when trying it reveals more than static states. Use real
material where available; where a proposal needs illustrative content, label it clearly as
illustrative so it stays distinct from real evidence ("Show what a claim rests on").
Explain conclusions, costs, and limits beside the result and cut descriptions the result
makes redundant.

## Reading cost

Lead with the main result, such as a verdict or status, and give it and its backing the
most prominent space, with detailed evidence below it or collapsed. Write headings that
tell a scanning reader what each part establishes, and skip background the user already
has.

Keep essential content visible; collapse optional detail behind `<details>` when it saves
enough arrival reading to justify opening it, leaving short caveats and judgment evidence
visible. Preserve units and meaning, verify derived numbers against their inputs, surface
contradictions with supplied facts explicitly, and define unfamiliar terms in an inline
gloss where they first appear.

Link each pull request, issue, commit, URL, and file or source line with a known
destination in every section, decision and reply that names it. The user reaches each
of those on its own, from the contents or On Me, and opens what it names from there to
check it. A fragment link (`<a href="#decision">`) previews its target's name, first
lines, answer, and threads on hover or focus.

## Composing a page

Arrange material so the reader works with little navigation or memory: alternatives at one
scale, controls beside what they change, explanations beside their evidence, and
experiment results arranged so each variant's effect against its baseline reads directly
beside what the variant changed. Use semantic HTML, widgets, and class idioms (such as
`.lf-metric`) for those roles.

Make what each control governs apparent without reading source. Give each group of
controls a visible label naming what it changes (such as a `<fieldset>` with a
`<legend>`; `aria-label` is invisible to sighted readers). Keep controls that only change
the preview apart from the choice the user sends, and style states, view switches, and
actions differently so they do not read as one set of options.

Choose the Layout after the content, as a class on `main`, by what should scroll.
`layout-column` (a document read as a sequence of views, including wide figures and
comparisons) scrolls as a page. `layout-workspace` fills the window and keeps its header
and footer in view while the regions between them scroll on their own. A page that
scrolls as a whole but isn't a document takes no Layout and lays out `main` with its own
CSS, as in plain HTML; comments, decisions, and the panel work as on any page
(`page-layout.md` owns geometry, widths, bounds, tabs, and parts).

A glanceable dashboard keeps its working state, evidence, and next action in the first
viewport with a brief title and premise, typically on `--package ui` with the working
surface first.

Comment markers appear in the margin or over their targets; the reader toggles them with
`g H` (or Leaf menu → Annotations → Hide annotations).

## Style the page

Leaf bundles two themes (see `SKILL.md`, "Author the page"): `ui` for operational pages
(neutral canvas, 14 px sans, compact spacing, ruled tables, themed controls, and
`.reading-prose` for opt-in editorial blocks) and `reading` for long-form writing (warm
paper, 17 px serif). A theme's type, colour and spacing already work together, and Leaf
styles its class idioms (such as `.lf-callout`) on every page, so a page of ordinary
content can look right with no CSS of its own. Write ordinary CSS wherever the design
wants something else, such as its own arrangement, emphasis or look. For a wholly custom
design, omit both themes so the page starts from browser defaults (Leaf's widgets, idioms,
threads, and panel keep their own styling); `leaf package list` lists other installed
themes. Page CSS overrides theme rules without `!important`, replacing only the properties
it sets on elements like `table`, `code`, or `blockquote`. Avoid wrapping already-styled
elements in decorative cards without a grouping or interaction role.

Restyle a themed page through `:root` tokens rather than rules on `body`, so Leaf's
widgets, threads, and panel follow the page: `--lf-paper` (ground), `--lf-ink` (text),
and `--lf-accent` (links), from which Leaf derives `--lf-card`, `--lf-field`,
`--lf-muted`, `--lf-rule`, and `--lf-border`. Set `--lf-serif`, `--lf-sans`, `--lf-mono`
for fonts, `--lf-r` for corners, `--lf-col` for column width, and `color-scheme: light` or
`dark` for single-scheme palettes. `ui` sets tighter spacing steps (`--lf-sp-1` to
`--lf-sp-5`).

Put page content (including the title) in one direct `<main>` under `body` carrying the
page's Layout, if it has one; site-wide headers, navigation, or footers can stand beside
`main` (`page-layout.md`, "Layouts"). Leaf pads `html` for the phone status bar, paints
the canvas from `--lf-paper`, and overlays its panel at the foot without taking layout
room. An unthemed page sets `--lf-paper` and `--lf-ink` on `:root` so both canvas and
Leaf's chrome match; only a custom scrolling shell that overrides `html` padding keeps
`padding-top: env(safe-area-inset-top)`. Opaque page chrome such as a sticky bar uses
`background: var(--lf-ground)` to match its surface (cards and playground previews set it
for their descendants). See `page-layout.md`, "Page CSS and Leaf's controls", and
`page-checkpoints.md`, "Page diagnostics".

## Read the registry

Inspect the page's vocabulary (`leaf page vocabulary <page>`) and read author instructions
before writing widget markup:

```bash
leaf page vocabulary <page> | jq -r '.["$instructions"].author // empty'
leaf page vocabulary <page> | jq 'with_entries(select(.key | startswith("$") | not))
    | map_values(.description)'
leaf page vocabulary <page> | jq '.["lf-options"], .[".lf-lede"], .["$series"]'
leaf page instructions <page> --use lf-options --use .lf-lede | jq -r '.author // empty'
```

Ordinary keys are element tags or CSS selectors; `$` keys hold shared layer facts;
`$instructions` maps audiences (`author`, `coordinator`, `producer`, etc.) to text.
`leaf page instructions` expands `--use` across examples and contracts; `--contract` reads
a data contract directly.

## Document scaffold

Write a complete HTML document with `<title>` and a standalone `<meta name="description">`
(used in tabs and link previews); Leaf injects encoding, theme, runtime, and viewport. Put
page CSS in `<style>` and scripts in `<script>` (`page-behavior.md`), and close every
`lf-*` element explicitly:

```html
<!doctype html>
<html lang="en">
  <head>
    <title>…</title>
    <meta name="description" content="…" />
  </head>
  <body>
    <main class="layout-column">…</main>
  </body>
</html>
```

## Markup

Widget attributes hold scalars and children hold prose. Compound-widget members carry
their name in `label` and show their visible title as a leading `<strong>`. A widget whose
body is data or Markdown (such as `lf-code`) holds its text in an inline
`<script type="text/plain">`, unescaped, or in a `<pre>` with `&`, then `<` and `>`,
escaped; use `<pre>` where the text contains `</script>` or inside a thread reply. One
newline right after either opening tag is dropped. Format filenames and paths in `<code>`.

Write LaTeX formulas in `<code class="language-math">` (escaping `&`, `<`, `>`): inline in
prose, or inside `<pre id="…">` for display math. `page check --render` flags unreadable
LaTeX, and comments quote formulas by their LaTeX.

Present quoted text in its own form: code and structured data (such as JSON tool output)
syntax-coloured in `<pre><code class="language-…">`, Markdown rendered in a previewing
text document (`authoring-evidence.md`, "Source files and media") — or coloured as
Markdown source when embedded tags like `<example>` carry meaning, or literal
`<pre><code>` when Markdown syntax itself is the subject — and plain logs uncoloured. Name
languages from `$languages.names` or bundled aliases (`language-js`, `language-sh`; `page
check` flags unknown names). Format example code idiomatically while keeping it working;
quote real source verbatim. Give wide code blocks (over ~80 characters) `data-width="wide"`
so wrapped lines don't break indentation (`page-layout.md`, "Bounds and widths").

For a horizontal scroll container, put `class="lf-scroll"` on the box: it scrolls sideways
(`overflow-x: auto; min-width: 0`), lets media that is its direct child keep its drawn width
(`max-width: none`), and adds containment, keyboard access, and scroll cues (page CSS
can still override `overflow-x` at breakpoints). For vertical bounds, see `page-layout.md`,
"Bounds and widths".

Leaf fits images and SVGs to their container on every page. Under `reading` or
`.reading-prose`, plain `<pre>` wraps lines inside `<span data-lf-pre-line>` (so
selectors like `pre span` match them; keep `white-space: pre` with horizontal scroll for
aligned ASCII art) and `<table>` uses
`display: block` scrolling; give flex or `auto` grid items holding a scrolling table or
code block `min-width: 0` so they scroll inside the column instead of widening it. On `ui`
outside `.reading-prose` or unthemed pages, wrap wide tables or `<pre>` blocks in an
`lf-scroll` container. Under editorial tables, wrap identifiers in `<code>` so they break
inside cells, and put each row's name in `<th scope="row">` so it stays whole (up to a
third of the column) and visible while columns scroll.

## Stable anchors

Give every section, major block, and Leaf element a stable, meaningful `id` on the
smallest element a reader would point at (Alt-click or `s` Select mode lands on the
nearest enclosing `id`). Put the `id` directly on a standalone image, drawing, code
block, table, or aside — or on a tight wrapper such as `<figure>` holding only it and its
caption — rather than on an inline wrapper like `<a>` or a shared parent of several
blocks (`page check` flags missing, inline-wrapped, and wide targets). Where a wrapper
holds only one child that fills it, put the id on the child.

Group a heading with its eyebrow or subtitle in `<hgroup id="…">`; when it opens a
`<section id="…">`, the section carries the address. Keep element ids stable across
revisions so threads, reading position, and diffs stay anchored; headings without an id
on themselves, their `<hgroup>`, or their `<section>` offer no anchor link.
