# Validation contract

Each input is validated once, where it enters, and code past that point reads it
directly:

- an event, whether a browser posted it or a command wrote it, at the append door
  ([events.md, "Admission"](events.md#admission));
- a page's authored source at `check_source` (`records/authored_checks/source.py`), which
  `page check`, activation, `page stamp` and `page init` all run ("Static
  validation");
- the HTML in an agent's message at `authored_checks.admission.check_markup`, which
  applies the same structure and vocabulary checks to the markup the message draws
  (`passages.message_markup`) and notes its advice beside the command's result;
- a layer at `registry.validation.incoming_registry`, wherever a Leaf composes its
  files: `page init`, `page check`, serving and export, but not reading the page
  ([layer-registry.md](layer-registry.md));
- the page's code, and its picture, at `page check` ("Page code"), and what else only a
  browser can see at `page check --render` ("Browser validation").

## Static validation

The static check reads the exact `index.html` with no browser. It is deterministic and
near-free, which is what makes running it on every save affordable, so keep a new
check that way and put anything needing a browser in the browser half. The rules live
in `records/authored_checks/source.py`, which reads the source and its capture,
`records/authored_checks/documents.py`, the gate the page's document and each sample's
child pass, and `records/markup_checks/`, the markup rules either applies; these are
the decisions behind them:

- Page code may be any script, classic or module, inline or a file, with its literal
  local import graph under `/page/`. Delivery holds scripts inside `<head>` and `<body>`
  in `<template id="lf-source">` until the runtime has read the page and listens for
  errors (`wrap_source_template`, `runHeadScripts`). Anything on another server is named
  by its http(s) URL and loaded as written.
- The runtime, theme, page identity and declarations about the whole document (a
  `<base>`, an http-equiv `<meta>`, an import map) belong to delivery, which inserts
  them at the start of `<head>`, so source may not author them. Message markup may not
  author the last three either, since it renders in every revision.
- The runtime's `lf-` and `data-lf-` namespaces are reserved, for names it uses now
  and later, but for the classes the kernel's idioms name
  (`structure.AUTHORED_CLASSES`), which a page writes to take what the idiom offers.
  No id is one the log already gives an event (`event_log.logged_ids`), since
  a command's ID names a widget or a message in one address space.
- Historical references never veto a revision: wording, placement, subjects and
  vocabulary may all change. The check reports the threads that move (events.md,
  "Revisions"), and activation records them in the same page transaction as the
  revision.
- The check captures the revision (`revision_artifact.capture_artifact`) whenever
  the page's vocabulary reads, whatever the markup holds, so one run reports both.
  Each problem has one owner. The document's markup is the markup rules'. The
  capture owns what delivery can't deliver: each reference, a `/media/` file the
  page won't answer, whether markup or a stylesheet names it, and CSS that
  delivery's own reader (`styles._read_css`) can't read, in a file or
  any sheet delivery rewrites in the document, which the capture finds by
  delivery's own walk (`structure.delivered_tree`), templates and declared shadow
  roots included. What that reader reads whole but a browser drops, such as `broken;`
  in a rule, the source check reports as `css-dropped` advice
  (`styles.dropped_css`). A message, which no capture
  reads, asks what the capture would refuse at its own gate
  (`revision_artifact.uncaptured_errors`).

The effective registry is validated only where it differs from the active revision's
captured copy. A layer's sheets and modules are validated wherever a Leaf composes
its files (`layer-registry.md` says where).

An authored `commandfor` is checked as a reference is, and its `command` for one the
browser delivers (`markup_checks.instances.invoker_errors`), since the browser reports
nothing for a button that reaches no element.

A reference to a thread, such as a widget's `resolves`, is checked against the thread
ids the log holds (`thread_context.thread_ids`), including a thread whose opening
comment the log lost. A live sample template's child is checked as a page against its
initial history wherever the template is declared, in the page or in a message's
markup (`authored_checks.documents.sample_errors`, which builds that history with
`initial_sample_events`). A `data-sample-threads` thread the parent's log does not
hold yet leaves the child without it, so a first revision may name threads whose seed
log is unwritten. Corpus generation composes from the shipped log, so there a missing
thread is a mistake in the declaration and is refused.

Which writes check and activate the saved source is the writer's: progress and
failure replies use the active revision, a detach still checks the saved source, and a
successful reply activates the source it checked (`thread._compose_and_append`, and
`revision_activation.py`'s header for how an activation and its anchor moves land
together).

### Page code and the page's picture

Plain `page check` runs one browser reading as well. Every page is run once at its
reader's window, and fails on each `error` event its runtime posts, the same events
`leaf wait` delivers (`pages/render_check/page_code.py`). The same run saves one screen,
the window as the page opens (`screens.save_opening`). Most faults a reader meets
first, such as a chart with no line or a decision pushed off the window, break no rule a
check states, and the author sees them in the picture before serving the page. A thread
command runs message markup placing a widget only a browser can judge
(`source/browser_judged.py`) the same way before it posts, with no screen, apart from the
page lease, and refuses it on the same reports
(`pages/render_check/messages.message_check`); markup without one waits on no browser.

A gate that fails leaves the later ones to run wherever the page can still be drawn, so
one check names every fault it can see. Markup the check refuses is drawn from its
capture. It stops at the markup only with no capture, such as a source naming a file the
page lacks, or where the page never gets ready, such as one whose own `<base>` sends
Leaf's files elsewhere. Page code that fails is followed by the render check, unless it
kept the page from getting ready.

Leaf runs without a browser. Where the host has none, every browser gate (this run,
`--render` and `package check --render`) is skipped with a note and leaves the status
alone, since the page posts the same `error` events whenever a browser draws it
(`pages/render_check/command.run_in_browser`).

## Delivery policy

A page carries no content policy or `frame-ancestors` restriction of its own: its code
is its author's, and may load, fetch and compile what it likes, and local or hosted
shells may embed served pages in frames. Cookies ignore ports, so the key's cookie
reaches every server on the page's host, and any of them can frame a live page with the
user's authority; nothing yet keeps such a frame from covering the page's controls with
its own. On framed loopback arrivals (`Sec-Fetch-Dest`
of `iframe` or `frame` on `127.0.0.1` or `localhost`), the server sets a `Partitioned`
`SameSite=None; Secure` key cookie so embedded frames keep their own partitioned cookie
jar; all other arrivals receive `SameSite=Lax`, since iOS WebKit sends the request that
restores a tab after a relaunch as another site's and would withhold a `Strict` one. So
another site can open a live page in a window or its own tab, and the page then does
what any visit does: it marks the messages and revision it shows as read and seen, and
records that window's size as the reader's. The other site can't read the page or post
to it itself, since fetches, frames and form posts from another site carry no `Lax`
cookie. A JSON route takes only a body declared `application/json`, which a browser
sends to another origin only once that origin allows it, as only a live sample's routes do.
Every response carries `X-Content-Type-Options: nosniff`, and the data and media
routes serve only JSON and admitted image types, so neither can become a script module.
An SVG in page media answers under a `sandbox` policy, so it opens as a picture.
An agent's message is refused where it holds markup turbohtml's sanitizer removes under
every policy (`message-markup`).

## Browser validation

`page check --render` loads the exact saved source in the host's browser once
before a page's URL is first handed over (`pages/render_check/browser.py` says which browser
and why). It fails a page only for a fault its author can fix by editing the
page; a fault in Leaf's own chrome or theme belongs in the suite
(`pages/render_check/readings.py`, header). Another live Leaf page the page frames is checked
on its own, so the gate shows a stand-in in its frame
(`pages/render_check/scheme.stand_in_other_pages`). `pages/render_check/version.render_revision` is
the one implementation the command and the `tests/*/test_render_*.py` modules call
over the shipped examples, and `_render_revision_attempt`'s docstring lists what it
reads. Its desktop is the window of the browser that last reported viewing the page, or a fixed
laptop window (`render_check.command.desktop_viewport`); the sweep and desktop screens
use that window's height, and the widest-window screen is at least
`screens.WIDEST_MIN_HEIGHT` (1080px) tall. It draws in that browser's engine where the
host has it, Firefox, and in Chromium otherwise (`render_check.command.user_engine`), and
prefers the color scheme that browser drew the page in, or light
(`render_check.command.user_scheme`).
The suite uses Chromium's headless shell, and for the Firefox launch, Playwright's own
Firefox driven as an installed one; the end-to-end render-check tests cover the launches
the command uses.

The page's server runs the same check on a revision the agent hands over, and tells the
agent what is new in a `render` event (`handover_pass.py`).

Every widget output published during the check, including one subsequently withdrawn
or published by a disposed sample, is validated against its data contract. A failure
identifies the producer and the owners of its module, output declaration and contract
in the vocabulary the check ran (`data_contracts.output_findings`).

A decision in force may paint over a changed authored baseline. That is the state
fold's behavior, not a reason to refuse the revision; `restated` retracts a decision
when the agent needs a fresh answer.

Every check behind `page check` reports a record (`findings.py` owns its fields and
words), and the browser probes return those records rather than sentences.

A render reading gets screens for its author to read, including when it reports
findings, and `package check --render` gets screens of the widgets its worked examples
draw (`pages/render_check/screens.py`). `browser.screens` groups saved filenames by view
description (`pages/render_check/command.py`). A screen is taken of a ready page. A reading that
stopped early, as at a page that cannot start, or that found the page never got ready,
gets none, because the page would be no readier for a screen. A page that is not ready
when the check opens it for a screen, as one whose module fails only on a phone, fails
the check with a `not-ready` finding, and the check saves no screens. Screens are the
command's, so the suite takes none.

The gate serves its probe modules and the runtime they import from the Leaf running
the command (`runtime_selection.py`), so the probes always meet the runtime they were
written for.

## Passages

The browser is the one reader of a stored quote's words: it finds them in the page it
draws (`readings/anchor-resolution.js`, `resolveAnchor`), and stands a quote it can't
place once on its element, or nowhere without one. A selection's anchor carries the
context that tells its copy apart, as an agent's does where Leaf's reading of the files
finds the words once. Without context, only a sole copy answers a quote (`findQuote`).

`leaf thread create` checks what the files settle, the `--element` it names, and
stores the quote as given. It also reads the active revision's file the way the anchor
pass reads the DOM, as evidence: where that reading finds the words once, the anchor
stores the words beside them and, when the agent named none, their enclosing element,
and where it finds them zero or several times, the command notes where the page shows
the thread if it doesn't show them once either (`anchor_capture.capture_anchor`,
`unplaced-quote`). Words an element draws from a source's value, as a bound file's
preview does, are read from the value (`anchor_capture.value_copies`). A revision
moves an open thread to its element where that reading finds its quote in the
predecessor and not in the candidate (`source_history.revision_reanchors`). A change to
data makes no revision and moves nothing, so `page check` and each reply advise of each
open thread on a user's selection in data that the changed data no longer holds
(`source.dropped_quotes`).
`passages.py`'s header comment owns the reading: what the registry's `verbatim` and
`retired-when` contribute, and where a fence stops a quote. Both runtimes take whitespace collapse from the kernel's
`$passages`. Direct members declared by `owners` with `content: markup` retain their own
prose reading inside a data widget; the rest of its source body remains withheld. A
widget preserves those authored member nodes independently of its source rendering.
Runtime anchors were resolved against rendered words, so admission does not recapture
them.

A visual part an agent names (`thread create --part` or `thread reply --part`) passes
where its visual's declaration admits the id (`registry.contract.visual_parts`), and is
then checked against what the page drew of that visual: the page's render reading or
on-demand visual cache (`render_reading.py`, `drawn-visuals`), or else a drawing the
command makes itself (`pages/render_check/drawn_anchor.py`). `anchor_capture.drawn_part`
says which parts each drawing admits.

## Parsed source

TurboHTML's WHATWG tree drives the one `SourceDocument` reading of what markup declares
and says, with exact source spans, and tinycss2 reads the CSS a `<style>` block holds.
A new question about a page becomes a field on one of those readings rather than a
pattern over the file's text, because a pattern answers something adjacent to the
question asked.

Immutable inputs are read once for as long as the process keeps the page's memory
(`page_memory`): a stored revision through `revision_artifact.read_revision`, a
candidate through the one `SourceReading` its check takes, which the revision it
activates adopts, and each logged wording's markup through
`events.logged_fragment`. Markup a writer hands in is parsed afresh at its
gate.
