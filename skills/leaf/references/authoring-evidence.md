# Interactive and external evidence

Where the page's vocabulary lacks a widget for a form below, select the package that adds
it (`leaf package list`).

## Measured facts

Keep current numbers aligned with their latest measurement. For values you will remeasure
while the page is open, bind them through a widget taking the `measured-scalar` contract
so `page check` flags stale runs automatically.

## Interactive and visual evidence

Capture an existing interface with enough surrounding background to keep its shadow,
cropped or marked on the point without slicing text. Show a visual change between two
versions as a before-and-after capture pair taken at the same viewport (follow the pair
widget's instructions), inspecting both images before writing prose or `alt`. For small
changes, open the pair cropped to the subject; when captures vary across extra axes, label
each axis once in a table ("Source files and media").

Use an auto-layout diagram widget for flowcharts or sequence diagrams, following its
instructions for checking the drawing. Draw custom diagrams (layouts, wireframes, option
thumbnails) as `svg.lf-drawing` inside `<figure id="…">` (with `data-width="wide"` when
needed): size the `viewBox` near its display width so labels stay readable (`page check
--render` flags shrunk labels), draw only needed detail with the accent colour reserved
for the subject, render UI or wording under decision accurately, and put compared states
in one figure at one scale. Inline `svg.lf-drawing` follows light/dark theme tokens
(unlike an image via `leaf page media`); use `<figcaption>` for what the drawing omits.

Plot quantities in a chart widget rather than a diagram language, and keep a handful of
numbers in prose when a sentence is clearer. Show described event sequences between actors
as a timeline widget rather than a hand-positioned SVG; show recorded browser journeys as
Playwright traces (below).

To make parts of an inline `<svg>` commentable, give each shape+label `<g>` a meaningful
`id`. For moving parts whose marks must follow motion, use a widget declaring `visual`
parts (`extending-leaf.md`, "Threads, visual parts, and margin contributions").

## Source files and media

Show commentable text files or quoted passages in a text document widget (previewing
Markdown with its source a tab away). When you and the user are iterating on a local text
file, bind it with `leaf file bind <page> <id> <path>` and pass `<id>` as the widget's
`source` instead of copying its text into `index.html` or `leaf data set`. That keeps one
file on disk that updates the open page on every write and stays directly readable with
your file tools; for a standalone draft outside a repository, keep the file under
`<page>/files/` so its grant moves with the page. When the user should edit a bound file
directly, select a file-editor package (`leaf package list`) and pair its editor with a
text document bound to it by `for`. Page-owned drafts keep their own copy in the event log
rather than reading the file on disk, so writes to the file never update them. When a claim or decision turns on an
edit, show the exact patch beside its explanation (`wt step diff` often covers a branch;
follow the patch widget's instructions).

Choose whether bound evidence tracks live edits or stays frozen for review: a bound widget
always displays its source's current value across revisions and threads, so use embedded
markup or a dedicated unoverwritten source id for fixed review snapshots (such as a file
and patch at one commit), and reuse one source id only for live working views.

Import images, video, and audio with `leaf page media <page> <file>…` (one argument per
file, e.g. `shots/*.png`) and reference the printed `/media/…` paths rather than inlining
bytes. A reader opens a standalone `/media/…` image full size by clicking it or pressing
Enter on it; give a decorative image `alt=""`. The `reading` theme frames images with an
outline and shadow; remove it on badges or transparent logos with
`box-shadow: none; border-radius: 0`.

Keep each capture in its own image file rather than stitching captures together. For
captures varying across axes (time, case, width, colour scheme), default to a `<table>`
with one capture per cell, `<th scope="col">` and `<th scope="row">` headers, an `id` on
each `<img>` (`page-authoring.md`, "Stable anchors"), and compared captures in adjacent
cells so shifts show directly. Put option captures inside their option
(`authoring-on-me.md`).

Use a recording for a fixed demo and a live widget when the user should operate it. Import
Playwright browser journeys as traces rather than videos so the user can step and comment
per action; read the `playwright-trace` contract's producer instructions for the import
command:

```bash
leaf page instructions <page> --contract playwright-trace | jq -er '.producer'
```

Give `<video>` and `<audio>` `controls` and a label, plus `poster` on video; recordings
compared in sync share one transport per its package instructions. Leaf accepts MP4, WebM,
MP3, M4A, Ogg, and WAV; trim recordings since exports embed them whole (~33% larger).
