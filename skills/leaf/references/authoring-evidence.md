# Interactive and external evidence

`defaults.md`, "Show evidence", says which evidence to show and how to capture it.

## Measured facts

Keep current numbers aligned with their latest measurement. For values you will remeasure
while the page is open, bind them through a widget taking the `measured-scalar` contract
so `page check` flags stale runs automatically.

## Drawings

`svg.lf-drawing` follows the page’s theme. Size the `viewBox` near the display width so
labels stay legible.

To make parts of an inline `<svg>` commentable, give each shape+label `<g>` a meaningful
`id`. For moving parts whose marks must follow motion, use a widget declaring `visual`
parts (`extending-leaf.md`, "Threads, visual parts, and margin contributions").

## Source files and media

A text document widget shows a text file or a quoted passage the user can comment on.
When you and the user are iterating on a local text file, bind it with `leaf file bind
<page> <id> <path>` and pass `<id>` as the widget's `source` instead of copying its text
into `index.html` or `leaf data set`. That keeps one file on disk that updates the open
page on every write and stays directly readable with your file tools; for a standalone
draft outside a repository, keep the file under `<page>/files/` so its grant moves with
the page. To let the user edit a bound file directly, pair a file-editor package's
editor (`leaf package list`) with a text document bound to it by `for`. Page-owned
drafts keep their own copy in the event log rather than reading the file on disk, so
writes to the file never update them.

Choose whether bound evidence tracks live edits or stays frozen for review: a bound widget
always displays its source's current value across revisions and threads, so use embedded
markup or a dedicated unoverwritten source id for fixed review snapshots (such as a file
and patch at one commit), and reuse one source id only for live working views.

Import images, video, and audio with `leaf page media <page> <file>…` (one argument per
file, e.g. `shots/*.png`) and reference the printed `/media/…` paths rather than inlining
bytes. A reader opens a standalone `/media/…` image full size by clicking it or pressing
Enter on it; give a decorative image `alt=""`. Editorial prose (the `reading` theme and
`.reading-prose`) frames `figure > img` with an outline and shadow while leaving bare
inline images unframed; remove the frame on transparent diagrams or logos placed directly
inside `<figure>` with `box-shadow: none; border-radius: 0`.

To import a Playwright trace, read the `playwright-trace` contract's producer instructions
for the command:

```bash
leaf page reference <page> | jq -er '.["$data"].contracts["playwright-trace"].instructions.producer'
```

Give `<video>` and `<audio>` `controls` and a label, plus `poster` on video; recordings
compared in sync share one transport per its package instructions. Leaf accepts MP4, WebM,
MP3, M4A, Ogg, and WAV; trim recordings since exports embed them whole (~33% larger).
