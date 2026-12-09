# Page checkpoints and ending

## Pre-handover review

`SKILL.md`, "Publish and review", says when a page takes this review. Run the browser
render check alongside markup checks and fix every failure (a screenshot does not replace
it):

```bash
leaf page check <page> --render
```

The check reads desktop at the user's recent window size (or `1280x720` beforehand, named
in `browser.desktop`) and saves screenshots at desktop, widest-window, and phone widths
(up to eight down each width, plus before each layout breakpoint), in the color scheme
the user's browser drew the page in (or light beforehand), with one desktop screenshot in
the other scheme. Inspect the end of a longer page yourself, checking every capture for
illegible drawing labels, lone tiles, pins covering headings, and summaries arriving too
late on a phone. Test recorded actions in a disposable copy
[served without an agent claim](serving-pages.md#page-lifetime) so test gestures stay out
of the user's page.

Decide whether a fresh reader (such as a subagent given only the user's request, saved
screens, and served page — without your notes) should review before handoff: use one for
durable records, shared pages, or decision arguments where a missing link breaks the
chain, and skip it for a quick page the user is waiting on mid-task. Have the fresh reader
try the task from the initial view, judge how easy it is to find, compare, and act, and
report anything unclear or described only in words when a picture belongs — before reading
source.

In your own pass, check that headings state findings, claims carry evidence, decisions
have controls, and every line of prose is needed. On pages with navigation, jump
from the top at desktop and phone widths and follow links by pointer and keyboard. On
pages with On Me items, review the first eight `m` stops saved by the check against
`authoring-on-me.md`, "On the page" (`conversation-loop.md`, "The On lists"). If you
cannot view the rendered page or `browser.ran` omits a requested gate in `browser.asked`,
review the HTML and `leaf page state <page>` and report the omitted check as unfinished.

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
routine thread replies and page-action settlements don't need a stamp):

```bash
leaf page stamp <page> --text "<what changed>"
```

Stamping assigns the next public version number. Browsers at the page root follow new
revisions; `/versions/vN.html` stays pinned to that version.

## Ending

Handle every delivered event and write each owed answer (`conversation-loop.md`,
"Delivered event batches"). End a finished record on a stamped version that honours open
obligations and standing reports (an unstamped page can close directly), then run:

```bash
leaf page close <page>
```

`page close` ends the agent's side of the page (refusing while unread updates, worker
reports, page errors, owed answers, or open to-dos remain, and settling no obligations),
removes it from the watch, and stops the watcher when no watched pages remain — without
stopping the server or deleting the page (`serving-pages.md`, "Page lifetime"). Leave a
persistent page open when only one session's work on it finishes.
