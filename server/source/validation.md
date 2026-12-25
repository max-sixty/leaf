# Validation contract

Each input is validated once, where it enters, and code past that point reads it
directly:

- **An event**, from a browser or a command, as admission appends it ([events.md,
  "Admission"](../records/events.md#admission)).
- **A page's source**, by `check_source` (`records/authored_checks/source.py`), which
  `page check`, activation, `page stamp` and `page init` all run ("Static validation").
- **The HTML in an agent's message**, by `authored_checks.admission.check_markup`, which
  holds it to the same vocabulary as the page. The user's words never draw HTML.
- **A layer**, by `page init` and by each Leaf process that serves, checks or exports
  with it, but not where a page is only read ([layer-registry.md](layer-registry.md)).
- **What only a browser can see**, by the browser runs below.

Every check reports `findings.Finding` records, and the words of each message are in
`findings.py` rather than in the check. A finding either refuses the input, or lets it
through and is printed as advice with the command's result.

## Static validation

The static check reads the saved `index.html` and the files it names, with no browser.
It is cheap and gives the same answer every time, so agents can run it on every save.
Keep a new check that way, and put anything that needs a browser under "Browser
validation". The rules are in `records/authored_checks/` and `records/markup_checks/`.
These are the decisions behind them:

- **Page code may be any script**, classic or module, inline or a file. Its local
  imports are under `/page/`, and anything on another server is named by its http(s) URL
  and loaded as written. Delivery holds the page's scripts back until the runtime has
  read the page and has started listening for errors
  (`revision_delivery.wrap_source_template`).
- **What belongs to delivery can't be authored**: the runtime, the theme, the page's
  identity, and declarations about the whole document (`<base>`, an http-equiv `<meta>`,
  an import map). A message can't hold a `<base>`, such a `<meta>` or an import map
  either, because it is drawn in every revision.
- **The browser cleans a message's HTML as it draws it**, through DOMPurify
  (`browser/runtime/records/thread/messages.ts`, `authoredFragment`), since Markdown
  draws the tags a message quotes. The checks here still refuse document declarations,
  styles, and Leaf elements and attributes the registry doesn't declare. Whatever else
  DOMPurify takes out goes without a finding.
- **`lf-` and `data-lf-` names are Leaf's**, for the names it uses now and any it adds
  later. The exception is the `lf-` classes that Leaf offers for pages to write in their
  own markup (`structure.AUTHORED_CLASSES`).
- **On a page, an element and an event can't share an id**, because a command that takes
  an id accepts either.
- **The past never vetoes a revision.** Wording, placement and vocabulary may all
  change. The check says which threads would move ([events.md,
  "Revisions"](../records/events.md#revisions)), and activation records the moves together with the
  revision.
- **Each problem has one owner**, so that one run reports everything once. The markup
  rules own the document's markup. The capture, which collects the document and every
  file it names into a revision, owns whatever delivery couldn't deliver: a file that
  doesn't exist, or CSS that delivery's own reader can't parse
  (`revision_artifact.capture_artifact`). A message has no capture, so its gate asks the
  same of `revision_artifact.uncaptured_errors`.
- **A live sample**, a working page inside another, **is checked as a page of its own**
  against the log it will start with, whether its template is in a page or a message
  (`authored_checks.documents.sample_errors`). A sample can ask to start with threads
  from its parent's log. If that log doesn't hold one yet, the check goes on without it,
  so the parent page may be written before its log. Only generating the shipped example
  corpus refuses that.

A button whose `commandfor` names no element is refused, as any other broken reference
is, since the browser wouldn't report it. A widget's `resolves` must name a thread the
log holds.

The code behind each kind of write decides whether the write also activates the saved
source. An agent's answer does. Progress and failure replies don't, and are made on the
revision already live (`agents/thread.py`).

## Browser validation

A browser run needs a browser on the host, and Leaf never downloads one. Where there is
none, every browser check is skipped with a note and changes no exit status, since the
page reports the same errors whenever a browser draws it.

**Page code, and the page's picture.** Plain `page check` also runs every page once in a
browser, at its reader's window, and fails on whatever the runtime would post as an
`error` event. The same run saves one picture, the window as the page opens
(`screens.save_opening`). Most faults a reader meets first, such as a chart with no line,
break no rule that a check states, and the author sees them there before serving the
page. A message that places a widget only its module can judge
(`source/browser_judged.py`) is run the same way, with no picture, before it posts and
before the command takes the page's lock.

A gate that fails leaves the later ones to run wherever the page can still be drawn, so
one check names every fault it can see. It stops at the markup only where the page can't
be captured or never gets ready.

**`page check --render`** draws the page at a sweep of window sizes and looks for faults
at each. It starts from the window and color scheme of the browser that last showed the
page, and draws in Firefox if that is what the reader uses and the host has it, and
otherwise in Chromium (`render_check/command.py`). An agent runs it before first handing
over a page's URL. The page's server runs it on each revision the agent hands over, and
sends the agent a `render` event with the findings that the reading before it didn't
have (`handover_pass.py`). `server/render/version.ts` (`renderRevision`) is its one
implementation, which the suite calls over the shipped examples.

- It fails a page only for a fault that the page's author can fix. A fault in Leaf's own
  chrome or theme belongs in the suite.
- It checks each output that a widget publishes against its data contract, and names the
  module that published a bad one (`data_contracts.output_findings`).
- A decision the user made earlier may be drawn in place of what the revision authors,
  and that alone doesn't refuse the revision. An agent that wants a fresh answer marks
  the element `restated`.
- It doesn't check another live Leaf page inside a frame, which has checks of its own,
  and draws a stand-in there.
- The probes and the runtime they read come from the Leaf running the command, so the
  two always match.
- It saves screens for the author to look at, except of a page that never got ready
  (`server/render/screens.ts`).

## Delivery policy

A page carries no content policy of its own: its code is its author's, and may load,
fetch and compile what it likes. Local or hosted shells may embed a served page in a
frame, at the page's address or by a link that carries the key.

No other website can reach a local page's server. Two things keep it out
(`http_security.check_key_authorization`):

- **The key's cookie** says whose browser asks. On framed loopback arrivals
  (`Sec-Fetch-Dest` of `iframe` or `frame` on `127.0.0.1` or `localhost`), the server
  sets a `Partitioned` `SameSite=None; Secure` key cookie so embedded frames keep their
  own partitioned cookie jar; all other arrivals receive a `SameSite=Lax` one, since iOS
  WebKit sends the request that restores a tab after a relaunch as another site's and
  would withhold a `Strict` one. Fetches, frames and form posts from another site carry
  no `Lax` cookie.
- **The page's address** says who sent the browser, which the `Lax` cookie can't: a
  browser sends it with a tab another site sends here, and what the user goes on typing
  or clicking there would land in the page as theirs. So each page is served under a
  path made from the key and the page (`server.page_root`), and at any other address a
  tab, window or frame opens the page only if its link carries the key, or if the
  address names no page, as the host and port alone do, and the request carries the
  key's `SameSite=Strict` cookie. A browser sends that cookie with an address the user
  types or has bookmarked, and withholds it from a tab another site sends, apart from
  the cases below. Where the browser says who opened the tab (`Sec-Fetch-Site`, which it
  sends over https and to loopback), it must also say that the user did, and the page
  opened this way shows in no frame. The cookie opens nothing at another page's address,
  since a port passes to another page's server while a tab of the first page stays open,
  and reloading that tab would replace its page with this one. A page's own script may
  spell an address from the server's root: a fetch is answered there, and a tab or
  frame, which names the page in `Referer`, is sent on to the page's address.

Another site can still open a page in two ways. It can send a tab Back to a page the
user left in that tab for it, since the browser keeps the page's address. A link that
leaves a page opens in a new tab, so the user gets there by typing or choosing another
address in the page's tab, or by a link whose author wrote `target="_self"`. And where
the user types that site's address and the site redirects to a page's server, Chromium
sends the `Strict` cookie there; Firefox and WebKit don't.

Cookies ignore ports, so another server on the page's host receives the key's cookies
and can do what the key's holder can. They also count every host under the page's
registrable domain as the same site. So over http on a hostname, where the browser
doesn't say who opened a tab, a site on one of those hosts, or a script on another Leaf
page at this one, can open the page in a tab.

A JSON route takes only a body declared `application/json`, which a browser
sends to another origin only once that origin allows it, as only a live sample's routes do.
Every response carries `X-Content-Type-Options: nosniff`, and the data and media
routes serve only JSON and admitted image, video and audio types, so neither can become
a script module.
An SVG in page media answers under a `sandbox` policy, so it opens as a picture.
Every answer under a live sample's address carries the sandbox its frame has
(`http_security.SAMPLE_POLICY`), so the sample keeps an origin of its own however it is
opened.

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
  files held its quote before and no longer do, and is detached when the element has
  gone too (`source_history.revision_moves`);
- tell the agent about a selection in data. A change to data makes no revision and moves
  no thread. An anchor with an `identity` follows its subject from one value to the next
  ([events.md, "Anchors"](../records/events.md#anchors)). When the new value no longer holds the
  words an open thread quotes, `page check` and each of the agent's answers list that
  thread (`source.dropped_quotes`).

The registry says which of a widget's words count as the page's. `verbatim` marks an
element that keeps the words its author wrote, and `retired-when` names the outcome that
takes an element off the page. A data widget's body doesn't count, except for the child
elements that `owners` lists with `content: markup`. Python and the browser both take
the rules for whitespace from `$passages` in the kernel registry.

A visual part that an agent names is checked twice: against what its widget declares
(`registry.contract.visual_parts`), and then against what the page drew
(`anchor_capture.drawn_part`), where Leaf has drawn the page as it stands.

## Parsed source

`SourceDocument` is the one reading of what markup declares and says, over TurboHTML's
tree, and tinycss2 reads the CSS. Put a new question about a page to one of those rather
than to a pattern over the file's text, because a pattern matches text that only
resembles what was asked about.

What can't change is read once for as long as the process keeps the page
(`page_memory`): a stored revision through `revision_artifact.read_revision`, and each
logged message's markup through `events.logged_fragment`. A revision adopts the reading
its check already made. Markup that a writer hands in is parsed at its gate and trusted
from there.
