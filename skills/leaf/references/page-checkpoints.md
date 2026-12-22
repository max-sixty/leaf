# Page checkpoints and ending

## A longer review

For a page that will be used beyond the conversation, such as a record or one shared with
others. Every other page gets the one look in `SKILL.md`, "Make a page".

`leaf page check <page> --render` saves pictures of the page at other widths, on a phone
and in the other colour scheme (`browser.screens`), with the findings Leaf would otherwise
tell you after you hand the page over. Look at the sizes the request names or its reader
needs, and leave captures and `advice` for others alone (`widths` says where a finding
applies). Desktop and phone captures reach eight screens down, so check the end of a longer
page yourself.

Try the reader’s task from the first screen. What takes hunting, scrolling back, or
remembering? Can they tell what an action did and still see what they need for their next
move? Check the result against the original request and evidence, including after changing a
default. Follow navigation by pointer and keyboard. Review the first eight `m` stops against
`authoring-on-me.md`, "On the page".

Keep test actions out of the user’s log. An exported copy (`SKILL.md`, "Make a page") does
for anything but sending. To test a recorded action, `leaf page init` a fresh directory with
the same packages, copy the authored files there and [serve that copy without an agent
claim](serving-pages.md#page-lifetime). A visible served page holds a request open for its
updates, so `networkidle` waits time out; wait for the rendered element you are checking.

A fresh reader given just the request, captures and working page can spot what your own
knowledge fills in. Use one for durable records, shared pages and arguments where a missing
link could change a decision, and ask them to try the task before reading source.

If you cannot see the render or `browser.ran` omits a gate in `browser.asked`, review the
HTML and `leaf page state <page>` and report the gap.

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
