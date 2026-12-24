# Page checkpoints and ending

## Pre-handover review

`SKILL.md`, "Check and review", says when to review. Start with the browser check, which
includes the markup check:

```bash
leaf page check <page> --render
```

Fix every `error`. `advice` never fails the check, so weigh it for the page's reader.
Advice that names `widths` counts at the sizes the request names or the reader needs,
and at every captured width when it leaves sizes open.

`browser.screens` lists the captures. Those at desktop and phone width stop eight
screens down, so look at the end of a longer page yourself. The widest window, the
page's other colour scheme and up to three widths where the arrangement changes get one
screen each. Open the ones at the sizes that count, and the other colour scheme's. Then
try the reader's task from the first screen, by pointer and by keyboard. What takes
hunting, scrolling back or remembering? Can they tell what an action did, and still see
what they need for their next move? For what waits on the user, look at the first eight
`q` stops (`authoring-questions.md`, "On the page"). Check the page against the request and
its evidence. After a fix, reopen only the captures it could change.

What you press on the user's page is logged as theirs. To try a control that records,
run `leaf page init` with the same packages in a fresh directory, copy the authored
files there and [serve that copy with a persistent
lifetime](serving-pages.md#page-lifetime), so that your session doesn't claim it, and
stop its server afterwards. Leaf's Python environment includes Playwright (`"$(leaf
--root)/.venv/bin/python" -I`). A visible served page holds a request open for its
updates, so a `networkidle` wait times out; wait for the element you are checking
instead.

A fresh reader given just the request, the captures and the working page can spot what
your own knowledge fills in. Use one for a durable record, a shared page, or an argument
where a missing link could change a decision, and ask them to try the task before they
read the source.

If a gate in `browser.asked` is missing from `browser.ran`, or you can't see the
captures, review the HTML and `leaf page state <page>` and tell the user what went
unchecked.

## Page diagnostics

`leaf page inspect <page>` counts the page's CSS, scripts and words, and `--compare-to
N` sets them beside an earlier revision. In the user's browser, **About this page** in
the Leaf menu shows the same page as it is open there, and **Copy diagnostics** copies
the report.

## Stamp checkpoints

Stamp a record at each checkpoint the user would name, such as an approved plan, a settled
stage or completion, and where a reference or an update's `handling` asks for it. Thread
replies and settled presses don't need one:

```bash
leaf page stamp <page> --text "<what changed>"
```

A tab at the page's address follows new revisions; `versions/vN.html` below that address
stays on that version.

## Ending

Leave a page up for as long as the user may come back to it. To close one they are done
with, answer every update and finish your tasks. Stamp a record in a version that still
shows any question left open, then close the page:

```bash
leaf page close <page>
```

It keeps the page's files, and is refused, with what remains, while an update, a worker's
report, a page error or a task of yours is open. A session's server stops once no session
holds its page (`serving-pages.md`, "Page lifetime").
