# Page authoring

## Design

Start from what makes the page immediately useful to the person opening it. Keep titles,
introductions, callouts, and navigation compact so the opening desktop screen already
shows the main finding, visual, comparison, or decision controls. Signal hierarchy with
size, weight, and spacing rather than colored left borders on boxes, and choose type,
color, spacing, and tone that fit the subject.

## Show the subject

Show the real thing the user came to judge—an interactive prototype, a change on a concrete
example, or the exact words. A redesign of an existing screen keeps everything that screen
holds, at real size. A plan shows what it changes before asking anything (drawing the
current path with additions and removals marked when a request, record, or user flow
changes), followed by the worst failure it could cause, whether it is reversible, and how
you will prevent it.

Open with one concrete case right under the title: what a person does and sees now, what
changes in that same case, and only then the mechanism and measurements. (A page answering
“Why does the upload fail?” opens “You drop in a 3 GB video and the bar stops at 99%”.)
The reader does not yet know the internal names you have been working with.

Pick the right form for each kind of material:

- **Quantities compared by length, position, or slope** → a chart widget (draws scales,
  value tooltips, and commentable points; avoid hand-sized CSS bars).
- **Exact lookup values** → a table.
- **Networks or flows** → a diagram package, or an inline `svg.lf-drawing` when layout
  carries the meaning (follows the page theme).
- **File changes** → a diff package widget (`leaf package list`), using its prose diff for
  Markdown—never a `<pre>` or hand-written `<ins>`/`<del>`. Edits to user-owned words go
  up as suggestions (`authoring-revisions.md`, "Revisions and user-owned words").
- **Side-by-side comparisons** → wrap items in `.lf-compare` so matching rows (headers,
  captions, pictures) stay level when one side wraps (`leaf page reference`).

When page controls change a verdict or calculation, update every place that states it—
heading and opening included—and make clear which control actually sends you an answer
(`authoring-questions.md`). Purely exploratory controls can stay local.

## Show what a claim rests on

Let the reader verify every claim on the spot: place the decisive case or verbatim source
lines (in context, with conditions) beside it, and keep longer supporting material in a
`<details>` block (or explain how to reach it when size or privacy prevents inclusion).
Separate observations from illustrative examples, check math and units against inputs, and
call out conflicting evidence.

## Reading cost

Give someone arriving now everything needed to act, including caveats that could change
their decision, and write scannable headings that carry the takeaway. Weigh what a reader
would have to remember across a scroll or click against the clutter of keeping it in view.

Pages stay open for days or overnight, so never hardcode relative dates like “Today” or
“23 days to go”. Name the calendar date and use `<lf-age datetime="…">` (see the page
reference for formatting and static-export fallback).

Link every pull request, issue, commit, URL, and file or source line with a known
destination in every section, decision, and reply that names it, because the reader may
land there first and click through to verify. Links to page `#id`s preview on hover or
focus. For a saved local file you cite, copy it with `leaf page media <page> <file>` and
link the returned path with a text fragment (`#:~:text=` percent-encoded, or
`#page=N:~:text=` for PDFs), noting the page or section beside the link for browsers that
download or open at the start (for saved HTML files, pick fragment words without tags or
entities).

## Read the page reference

Before writing markup, read the selected packages' instructions, scan available elements
and unselected packages (`$available-packages`), and inspect the full entry for each
element you use (plus any Leaf elements inside its `example`):

```bash
leaf page reference <page> | jq -r '.["$instructions"] | to_entries[] | .key as $audience | .value | to_entries[] | "# \(.key) (\($audience))\n\n\(.value)"'
leaf page reference <page> | jq -r '(to_entries[] | select(.key | startswith("$") | not) | "\(.key): \(.value.description?)"), (.["$available-packages"][] | "--package \(.name)\(if .installed then " (installed)" else "" end): \(.description)\(if (.entries | length) > 0 then " [\(.entries | join(", "))]" else "" end)")'
leaf page reference <page> lf-options lf-option
```

Check `.["$data"].contracts["<id>"]` for any element whose `inputs` name a data contract.
If `$instructions` exceeds tool output limits, read one package at a time at
`.["$instructions"]["<audience>"]["<package>"]`.

## Style the page

Write a complete HTML document with explicit `<head>` and `<body>`, a `<title>` around 24
characters (fits a browser tab), the full headline or question in `<h1>`, and
`<meta name="description" content="…">` for link previews. Close custom tags explicitly.
Leaf supplies the viewport, runtime, and selected themes. Beyond a short draft, put CSS
and scripts in `page/` (linked as `/page/styles.css`) so later edits stay focused.

- **Unthemed pages**: Leaf adds no default styling, so set your own typography, colors,
  image bounds, and spacing (leave ~8px horizontal padding on table edge columns so row
  highlights align cleanly). Set `--lf-paper`, `--lf-ink`, and `--lf-accent` on `:root` so
  Leaf controls inherit your palette (`--lf-muted` and `--lf-rule` derive automatically;
  `--lf-serif`, `--lf-sans`, `--lf-mono`, and `$public-styling` hold the rest). Always
  declare `color-scheme: light dark` with `light-dark(<light>, <dark>)` colors—or pin one
  scheme explicitly—so pages do not flash white in dark browsers.
- **Themed pages**: Native buttons, inputs, selects, and labeled radios/checkboxes already
  match Leaf's controls (submit buttons get an accent outline). Leave them alone unless
  redesigning, and scope custom styles with a class (`.card .action`) or widget id
  (`#triage button`). Bare `button`/`details`/`pre` rules stay out of Leaf widgets, but
  bare `a`/`label`/`code`, higher-specificity selectors (`.card button`, `button:hover`),
  or `!important` reach inside them.
- **Layout**: Put `layout-column` on `<main>` for a reading column (using
  `data-width="available"` on wide blocks), `layout-workspace` for independently scrolling
  regions (`page-layout.md`), or write your own layout. Leaf's panel floats at the bottom
  and reserves no layout space.

## Markup

- Put filenames, paths, symbols, commands, and flags in `<code>` so they wrap cleanly.
- Put source code or runnable commands in `<pre><code class="language-…">` (adds a Copy
  button); put logs or command output in a plain `<pre>`.
- Put math formulas in `<code class="language-math">` (inside `<pre id="…">` for display
  formulas).
- Put a `data` or `markdown` widget body in `<script type="text/plain">` (unescaped) or
  `<pre>` (with `&`, `<`, `>` escaped; use `<pre>` in thread replies or if the text
  contains `</script>`).
- Put prose the user will send elsewhere (emails, team messages) in an editable draft on
  the page—even if asked in a thread—so there is one canonical copy to edit and link to.
- Wrap wide drawings, pictures, videos, or timelines in `.lf-scroll` (plus wide `<table>`s
  on unthemed pages; themed tables scroll automatically).

## Stable anchors

Readers can select any words, but can point at a whole element only when it has an `id`.
Give a stable `id` to every section, figure, Leaf element, and per-item entry (`<tr>`,
`<li>`, or headed `<article>`) the reader might respond to individually (a dense lookup
table needs only one `id` on the table). Keep `id`s stable across revisions so comments,
scroll position, and comparisons survive edits.

## Code reviews on a page

A code review has two jobs: finding faults and presenting the change. Do both yourself
only when you cannot launch a subagent or every check runs immediately from existing
setup; otherwise delegate fault-finding to a fresh background subagent (without this
session's history) in the same turn, deciding from reading the change without running
tests first so neither review nor page stalls.

Give the subagent only the user's request and the change location (nothing about Leaf),
and ask it to report each verified fault as it finds it, then its full review at the end.
Meanwhile build the page around the diff (most important parts first) and the author's
stated intent, reserving empty places for the verdict and findings so they fill in without
shifting the reader, and state clearly that no verdict is ready yet. Check, serve, hand
over the URL in one short line, and open a review task. Add each fault as the subagent
reports it—writing in your own voice without widening its claims or redoing the review—
then add the final verdict, minor faults in a collapsed list, what went unchecked, and any
user decisions. Route follow-up questions to the same subagent.
