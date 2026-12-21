# Page checkpoints and ending

## Pre-handover review

This longer review is for a page that will be used beyond the conversation, such as a
record or one shared with others; `SKILL.md`, "Make a page", has the look every page
gets. Start with the browser check, which includes the markup check.

```bash
leaf page check <page> --render
```

Fix every `error` finding (markup errors refuse the revision; browser errors fail
the check). `advice` findings never fail the check; weigh unscoped `advice` on its
merits, and scope width-scoped `advice` (`widths` / `at …px wide`) and
`browser.screens` captures to the task:

- **Widths:** Cover every size the request names or its reader needs (such as a
  phone for mobile use or reading on the go), or all captured widths when sizes
  are left open. When the task restricts sizes (such as a desktop-only request),
  weigh only width-scoped `advice` overlapping those sizes and inspect only
  matching captures, skipping out-of-range `advice` and captures (such as `phone`,
  `widest`, and `*-arrangement`).
- **Colour scheme:** Inspect the alternate-scheme capture when present, unless the
  task excludes it.

Try the reader’s task from the first screen. What takes hunting, scrolling
back, or remembering? Can they tell what an action did and still see what
they need for their next move? Check the result against the original request
and evidence, including after changing a default.

Desktop and phone captures cover up to eight screens down, so check the end of
a longer page yourself. The widest window and alternate colour scheme take one
top screen, and arrangement breakpoints capture up to three widths. Follow
navigation by pointer and keyboard across the sizes the task covers. For On Me
items, review the first eight `m` stops against `authoring-on-me.md`,
"On the page". When iterating after review, edit only the affected lines or
file rather than rewriting a whole file unless redesigning it, and reopen only
the captures that edit could change.

Keep test actions out of the user’s log. For recorded actions, use `leaf
page init` with the same packages in a fresh directory, copy the authored
files there and [serve that copy without an agent claim](serving-pages.md#page-lifetime).
Leaf’s Python environment includes Playwright (`"$(leaf --root)/.venv/bin/python" -I`).
A visible served page holds a request open for its updates, so `networkidle`
waits time out; pass `wait_until="domcontentloaded"` or use the default load state,
then wait for the rendered element you are checking.

A fresh reader given just the request, captures and working page can spot
what your own knowledge fills in. Use one for durable records, shared pages
and arguments where a missing link could change a decision. Ask them to try
the task before reading source. Weigh the delay for a quick page someone is
waiting on mid-task.

If you cannot see the render or `browser.ran` omits a gate in `browser.asked`,
review the HTML and `leaf page state <page>` and report the gap.

## Page diagnostics

`leaf page inspect <page>` reports the saved source's CSS/JS inventory (separate from the
selected layer), page-owned widgets, and word counts: `shown` (prose visible on arrival),
`collapsed` (inside closed `<details>` or `hidden`), and `scanned` (short blocks like
headings, labels, and table cells; code counts zero). Pass `--revision N` to inspect a
stored revision and `--compare-to N` for file and metric deltas.

**About this page** in the Leaf menu shows page details, revision inventory, and live-tab
readings (**Copy diagnostics** copies the structured report; **Show on page** scrolls to
an element while current). Diagnostics are optional measurements with no scores, CSS
budgets, or handoff gates.

## Stamp checkpoints

Stamp a record at each checkpoint the user would name (an approved plan, a settled stage,
or completion) and whenever a reference requires one (such as settling a worker report;
routine thread replies and settled presses on page widgets don't need a stamp):

```bash
leaf page stamp <page> --text "<what changed>"
```

Stamping assigns the next version number. Browsers at the page root follow new
revisions; `/versions/vN.html` stays pinned to that version.

## Ending

Handle every delivered event and write each owed answer (`conversation-loop.md`,
"Delivered event batches"). End a finished record on a stamped version that honours open
questions, tasks and standing reports (an unstamped page can close directly), then run:

```bash
leaf page close <page>
```

`page close` drops this session's claim without deleting the page's files. It refuses
while unacknowledged updates, worker reports, page errors, owed answers, or open tasks
remain, and settles no question or task. A session-lifetime server stops once no session
holds its page; a persistent server keeps serving it with no session connected
(`serving-pages.md`, "Page lifetime").
