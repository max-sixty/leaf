# Validation contract

Each input is validated once, where it enters, and code past that point reads it
directly:

- **An event**, from a browser or a command, as admission appends it ([events.md,
  "Admission"](events.md#admission)).
- **A page's source**, by `check_source` (`records/authored_checks/source.py`), which
  `page check`, activation, `page stamp` and `page init` all run ("Static validation").
- **The HTML in an agent's message**, by `authored_checks.admission.check_markup`, which
  holds it to the same vocabulary as the page. The user's words never draw HTML.
- **A layer**, wherever a Leaf uses the whole of it
  ([layer-registry.md](layer-registry.md)).
- **What only a browser can see**, by the browser runs below.

Every check reports `findings.Finding` records, which own their words. A finding either
refuses the input or advises beside the result.

## Static validation

The static check reads the saved `index.html` and the files it names, with no browser.
It is cheap and gives the same answer every time, so agents can run it on every save.
Keep a new check that way, and put anything that needs a browser under "Browser
validation". The rules are in `records/authored_checks/` and `records/markup_checks/`.
These are the decisions behind them:

- **Page code may be any script**, classic or module, inline or a file. Its local
  imports are under `/page/`, and anything on another server is named by its http(s) URL
  and loaded as written. Delivery holds the page's scripts back until the runtime has
  read the page and listens for errors (`revision_delivery.wrap_source_template`).
- **What belongs to delivery can't be authored**: the runtime, the theme, the page's
  identity, and declarations about the whole document (`<base>`, an http-equiv `<meta>`,
  an import map). A message can't author the last three either, because it is drawn in
  every revision.
- **`lf-` and `data-lf-` names are Leaf's**, for the names it uses now and any it adds
  later. The exception is the classes that the kernel's idioms publish for pages to
  write (`structure.AUTHORED_CLASSES`).
- **An element and an event can't share an id**, because a command's ID may name either.
- **The past never vetoes a revision.** Wording, placement and vocabulary may all
  change. The check says which threads would move ([events.md,
  "Revisions"](events.md#revisions)), and activation records the moves together with the
  revision.
- **Each problem has one owner**, so that one run reports everything once. The markup
  rules own the document's markup. The capture owns whatever delivery couldn't deliver:
  a file that doesn't exist, or CSS that its own reader can't parse
  (`revision_artifact.capture_artifact`). A message has no capture, so its gate asks the
  same of `revision_artifact.uncaptured_errors`.
- **A live sample is checked as a page of its own**, against the history it will start
  with, wherever its template is written (`authored_checks.documents.sample_errors`). A
  thread it names that the log doesn't hold yet is left out, so a first revision may
  come before its log. Generating the corpus refuses that, since the shipped log is
  complete.

A button whose `commandfor` reaches nothing is refused like any other reference, since
the browser would say nothing.

Which writes activate the saved source is the writer's choice. An answer does. Progress
and failure replies don't, and use the live revision (`agents/thread.py`).

## Browser validation

A browser run needs a browser on the host, and Leaf never downloads one. Where there is
none, every browser check is skipped with a note and changes no exit status, since the
page reports the same errors whenever a browser draws it.

**Page code.** Plain `page check` also runs the page once in a browser if it carries
code of its own, or a widget whose module reads something no static check can, such as a
chart's body (`source/browser_judged.py`). It fails on whatever the runtime would post
as an `error` event. A message whose markup places such a widget is run the same way
before it posts.

**`page check --render`** draws the page in the windows, engine and color scheme that
its reader is likely to have, taken from the browser that last showed it
(`render_check/command.py`), and reads what each draws. An agent runs it before first
handing over a page's URL. The page's server runs it on each revision the agent hands
over, and tells the agent what is new in a `render` event (`handover_pass.py`).
`render_check.version.render_revision` is its one implementation, which the suite calls
over the shipped examples.

- It fails a page only for a fault that the page's author can fix. A fault in Leaf's own
  chrome or theme belongs in the suite.
- It checks each output that a widget publishes against its data contract, and names the
  module that published a bad one (`data_contracts.output_findings`).
- A user's decision may cover what a revision now authors. That is how the log works and
  no fault. Marking the element `restated` asks again.
- Another live Leaf page inside a frame is checked on its own, so a stand-in is drawn in
  its place.
- The probes and the runtime they read come from the Leaf running the command, so the
  two always match.
- It saves screens for the author to look at, except of a page that never got ready
  (`render_check/screens.py`).

## Delivery policy

A page has no content security policy. Its code is its author's, and may load, fetch and compile what it likes. Nor does it say who may frame it, so a local or hosted shell can embed it.

Access rests on the key in a cookie (`serving/http_security.py`):

- Cookies ignore ports, so the key's cookie reaches every server on the page's host, and a page on any of them can frame a live Leaf page with the user's authority. Nothing yet stops that page from laying controls of its own over the framed ones.
- The cookie is `SameSite=Lax`. A `Strict` one would be withheld when iOS restores a tab
  after a relaunch, which it sends as another site's request. On a loopback page inside
  a frame it is `SameSite=None; Secure; Partitioned`, so that each embedding site has a
  cookie jar of its own.
- So another site can open a live page in a window or tab, and the page then does what
  any visit does: it marks what it shows as read and seen, and records the window's size
  as the reader's. The other site can't read the page or post to it, since its fetches,
  frames and form posts carry no `Lax` cookie.

Every response carries `X-Content-Type-Options: nosniff`, and the data and media routes
serve only JSON and known image types, so neither can become a script.

## Passages

A quote is found by the browser, in the page it draws (`readings/anchor-resolution.js`,
`resolveAnchor`). Where the words appear once, the thread stands on them. Where they
appear several times, the words stored on either side pick the copy. Where that settles
nothing, the thread stands on its element, or in Threads if it has none.

Leaf also reads the page's words from its files (`source/passages.py`), and that reading
is only evidence, since it can differ from what a widget draws. It is used to:

- fill in an agent's anchor. `leaf thread create` checks that the element it names
  exists, and takes the quote as given. If the files hold the quote once, the anchor
  stores the words beside it, and the element around it where the agent named none. If
  they hold it several times or not at all, the agent gets a note
  (`anchor_capture.capture_anchor`);
- move a thread as a revision activates. An open thread goes to its element when the
  files held its quote before and no longer do (`source_history.revision_reanchors`);
- tell the agent about a selection in data. A change to data moves no thread, so
  `page check` and each reply name an open thread whose anchor has an `identity` and
  whose words the new data lacks (`source.dropped_quotes`).

The registry says which of a widget's words are the page's: `verbatim` marks an element
that keeps the words its author wrote, `retired-when` the outcome that takes an element
off the page, and `owners` with `content: markup` the members that stay readable inside
a data widget, whose own body is not. Both runtimes take the rules for whitespace from
the kernel's `$passages`.

A visual part that an agent names is checked twice: against what its widget declares
(`registry.contract.visual_parts`), and then against what the page drew
(`anchor_capture.drawn_part`).

## Parsed source

`SourceDocument` is the one reading of what markup declares and says, over TurboHTML's
tree, and tinycss2 reads the CSS. Put a new question about a page to one of those rather
than to a pattern over the file's text, because a pattern answers something next to the
question asked.

What can't change is read once for as long as the process keeps the page
(`page_memory`): a stored revision through `revision_artifact.read_revision`, and each
logged message's markup through `events.logged_fragment`. A revision adopts the reading
its check already made. Markup that a writer hands in is parsed at its gate and trusted
from there.
