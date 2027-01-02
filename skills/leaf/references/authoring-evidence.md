# Interactive and external evidence

## Interactive and visual evidence

Capture an existing interface with enough surrounding background to keep its shadow,
cropped or marked on the point without slicing text. Show a visual change between two
versions as a before-and-after capture pair taken at the same viewport (follow the pair
widget's instructions), inspecting both images before writing prose or `alt`. For small
changes, open the pair cropped to the subject. When a change also has secondary variants,
edge cases, or diagnostic captures at another viewport, keep the primary pair
unobstructed and place extra comparisons or captures in a clearly titled `<details>`
disclosure or companion tab rather than flattening every capture into one grid or table.

A picture of an app's whole screen shows what the user would see on opening it at that
width. Where it is scrolled down, its caption says so.

Keep the script that took a page's pictures of an app in `<page>/files/`, and run it
whole before each later handoff, so that the pictures of the app as it now stands take
in the user's own changes as well as yours.

Size an inline `<svg>`'s `viewBox` near its display width so labels stay legible. For
parts whose marks must follow motion, and for a canvas or a photo, see `picture-parts.md`.

## Source files and media

Show commentable text files or quoted passages in a text document widget (previewing
Markdown with its source a tab away). When you and the user are iterating on a local text
file, bind it with `leaf file bind <page> <id> <path>` and pass `<id>` as the widget's
`source` instead of copying its text into `index.html` or `leaf data set`. That keeps one
file on disk that updates the open page on every write and stays directly readable with
your file tools; for a standalone draft outside a repository, keep the file under
`<page>/files/` so its grant moves with the page. A log shows without its terminal
colors. Each write sends the whole file to the page again, so for a log that grows past
a few megabytes, bind a short file that a loop keeps with `tail -n`. Any other file, such
as a Word document, the page can only link for download (`authoring-files.md`). When the user should
edit a bound file directly, select a file-editor package (`leaf package list`) and pair
its editor with a text document bound to it by `for`. Page-owned drafts keep their own copy in the event log
rather than reading the file on disk, so writes to the file never update them.

Choose whether bound evidence tracks live edits or stays frozen for review: a bound widget
always displays its source's current value across revisions and threads, so use embedded
markup or a dedicated unoverwritten source id for fixed review snapshots (such as a file
and patch at one commit), and reuse one source id only for live working views.

Import images, video, and audio with `leaf page media <page> <file>…` (one argument per
file, e.g. `shots/*.png`) and reference the printed `/media/…` paths rather than inlining
bytes. A reader opens an image full size by clicking it or pressing Enter on it, unless
it sits in a link or button; give a logo, avatar or other decorative image `alt=""`.
Editorial prose (the `reading` theme, and `.reading-prose` under `ui`) frames
`figure > img` with an outline and shadow while leaving bare inline images unframed;
remove the frame on transparent diagrams or logos placed directly inside `<figure>` with
`box-shadow: none; border-radius: 0`.

Keep each capture in its own image file rather than stitching captures together. For a
uniform matrix of captures that isn't a version-to-version diff (such as moments of a
journey, or one state across widths and color schemes), default to a `<table>` with one
capture per cell, `<th scope="col">` and `<th scope="row">` headers, an `id` on each
`<img>` (`page-authoring.md`, "Stable anchors"), and compared captures in adjacent cells
so shifts show directly. For where option captures and current-vs-proposed pairs sit in a
decision, see `authoring-comparisons.md`.

Use a recording for a fixed demo and a live widget when the user should operate it. Import
Playwright browser journeys as traces rather than videos so the user can step and comment
per action; read the `playwright-trace` contract's producer instructions for the import
command:

```bash
leaf page reference <page> | jq -er '.["$data"].contracts["playwright-trace"].instructions.producer'
```

Give `<video>` and `<audio>` `controls` and a label, plus `poster` on video; recordings
compared in sync share one transport per its package instructions. Leaf accepts MP4, WebM,
MP3, M4A, Ogg, and WAV; trim recordings since exports embed them whole (~33% larger). An
iPhone draws nothing of a WebM that Playwright recorded, and reports no error, so convert
it first: `ffmpeg -i film.webm -pix_fmt yuv420p film.mp4`.

When the user works through a recording, show its whole transcript, each line beside its
time, where they can correct it and quote it. Draw the quotes on the page, and any file
you write, from that one copy, so that a correction holds in all of them.
