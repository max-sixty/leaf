# Validation contract

Each input is validated once, where it enters, and code past that point reads it
directly:

- **An event**, from a browser or a command, as admission appends it ([events.md,
  "Admission"](../records/events.md#admission)).
- **A page's source**, by `checkSource` (`records/source-checks.ts`), which
  `page check`, activation, `page publish` and `page init` all run ("Static validation").
- **The HTML in an agent's message**, by `messageMarkupFindings`, which holds it to the
  same vocabulary as the page. The user's words never draw HTML.
- **A layer**, by `page init` and by each Leaf process that serves, checks or exports
  with it. Where a page is only read, just its vocabulary is validated
  ([layer-registry.md](layer-registry.md)).
- **What only a browser can see**, by the browser runs below.

A check reports a finding's code and values, and one table per area holds the words,
such as `records/findings.ts`, `render/format-finding.ts`, and `source/registry.ts` for
a layer's findings. A finding either refuses the input, or lets it through and is
printed as advice with the command's result.

## Static validation

The static check reads the saved `index.html` and the files it names, with no browser.
It is cheap and gives the same answer every time, so agents can run it on every save.
Keep a new check that way, and put anything that needs a browser under "Browser
validation". These are the decisions behind its rules:

- **Page code may be any script**, classic or module, inline or a file. Its local
  imports are under `/page/` or `/widgets/` or in `$public-modules`, and anything on
  another server is named by its http(s) URL and loaded as written. Delivery holds the
  page's scripts back until the runtime has read the page and has started listening for
  errors.
- **What belongs to delivery can't be authored**: the runtime, the theme, the page's
  identity, and declarations about the whole document (`<base>`, an http-equiv `<meta>`,
  an import map). A message can't hold those declarations either, because it is drawn in
  every revision.
- **The browser cleans a message's HTML as it draws it**, through DOMPurify
  (`authoredFragment` in `browser/runtime/records/thread/messages.ts`), since Markdown
  draws the tags a message quotes. The checks here still refuse document declarations,
  styles, media the page doesn't have, and Leaf elements and attributes the registry
  doesn't declare. Whatever else DOMPurify takes out goes without a finding.
- **`lf-` and `data-lf-` names are Leaf's**, for the names it uses now and any it adds
  later. The exception is the `lf-` classes that Leaf offers for pages to write in their
  own markup (`AUTHORED_CLASSES`).
- **On a page, an element and an event can't share an id**, because a command that takes
  an id accepts either.
- **The past never vetoes a revision.** Wording, placement and vocabulary may all
  change. The check says which threads would move ([events.md,
  "Revisions"](../records/events.md#revisions)), and activation records the moves
  together with the revision.
- **Each problem has one owner**, so that one run reports everything once. The markup
  rules own the document's markup. The capture, which collects the document and every
  file it names into a revision, owns whatever delivery couldn't deliver: a file that
  doesn't exist, or CSS that delivery's own reader can't parse. A message has no
  capture, so its gate (`uncapturedErrors` in `revisions.ts`) checks its CSS and that
  its `/media/` files exist, but not a `/page/` file it names.
- **A live sample**, a working page inside another, **is checked as a page of its own**
  against the log it will start with, whether its template is in a page or a message. A
  sample can ask to start with threads from its parent's log. If that log doesn't hold
  one yet, the check goes on without it, so the parent page may be written before its
  log.

A button whose `commandfor` names no element is refused, as any other broken reference
is, since the browser wouldn't report it. A widget's `resolves` must name a thread the
log holds.

An agent's answer also activates the saved source. Progress and failure replies don't,
and are made on the revision already live.

## Browser validation

A browser run needs a browser on the host. Where there is none, every browser check is
skipped with a note and changes no exit status, since the page reports the same errors
whenever a browser draws it.

**Page code, and the page's pictures.** Plain `page check` also runs every page once in
a browser, at its reader's window, and fails on whatever the runtime would post as an
`error` event. The same run saves pictures of the page as it opens, at that width and a
phone's. Most faults a reader meets first, such as a chart with no line, break no rule
that a check states, and the author sees them there before serving the page. A message
that places a widget only its module can judge (`pages/drawing.ts`) is run the same way,
with no picture, before it posts and before the command takes the page's lock.

A gate that fails leaves the later ones to run wherever the page can still be drawn, so
one check names every fault it can see. It stops at the markup only where the page can't
be captured or never gets ready.

**`page check --render`** draws the page at a sweep of window sizes and looks for faults
at each. It starts from the window and color scheme of the browser that last showed the
page, and draws in Firefox if that is what the reader uses and the host has it, and
otherwise in Chromium. An agent runs it before first handing over a page's URL. The
page's server runs it on each revision the agent hands over, and sends the agent a
`render` event with the findings that the reading before it didn't have
(`serving/handoff.ts`). `renderRevision` (`render/version.ts`) is its one
implementation.

- It fails a page only for a fault that the page's author can fix. A fault in Leaf's own
  chrome or theme belongs in the suite.
- It checks each output that a widget publishes against its data contract, and names the
  module that published a bad one.
- A decision the user made earlier may be drawn in place of what the revision authors,
  and that alone doesn't refuse the revision.
- It doesn't check another live Leaf page inside a frame, which has checks of its own,
  and draws a stand-in there.
- It saves screens for the author to look at, except of a page that never got ready.

## Delivery policy

A page carries no content policy of its own: its code is its author's, and may load,
fetch and compile what it likes. Local or hosted shells may embed a served page in a
frame, at the page's address or by a link that carries the key.

No other website can reach a local page's server. Two things keep it out
(`makePageHttpApp` in `serving/page-server.ts`):

- **The key's cookie** says whose browser asks. A browser keeps no `Lax` or `Strict`
  cookie for a frame inside another site's page, so in a frame that another site opened
  (`Sec-Fetch-Site` of `cross-site`), and in every frame on `127.0.0.1` or `localhost`,
  the server sets a `Partitioned` `SameSite=None; Secure` one (`keyCookieSpecs` in
  `serving/security.ts`). The browser sends it back only inside that site's pages. All
  other arrivals receive a `SameSite=Lax` one, since iOS WebKit sends the request that
  restores a tab after a relaunch as another site's and would withhold a `Strict` one.
  Fetches, frames and form posts from another site carry no `Lax` cookie.
- **The page's address** says who sent the browser, which the `Lax` cookie can't: a
  browser sends it with a tab another site sends here, and what the user goes on typing
  or clicking there would land in the page as theirs. So each page is served under a
  path made from the key and the page (`pageRoot`), and at any other address a tab,
  window or frame opens the page only if its link carries the key, or if the address
  names no page, as the host and port alone do, and the request carries the key's
  `SameSite=Strict` cookie. A browser sends that cookie with an address the user types
  or has bookmarked, and withholds it from a tab another site sends, apart from the
  cases below. Where the browser says who opened the tab (`Sec-Fetch-Site`, which it
  sends over https and to loopback), it must also say that the user did, and the page
  opened this way shows in no frame. A browser that sends only the `Lax` cookie there
  has the key, but may have been sent by another site, or may be a phone restoring a
  tab. It gets a link to the page's own address, for the user to follow, and the tab that
  they open that way is restored without asking. The cookie opens nothing at another
  page's address, since a port passes to another page's server while a tab of the first
  page stays open, and reloading that tab would replace its page with this one; a browser
  that has the key is told so. "Key required" is only for a browser without it. A page's
  own script may spell an address from the server's root: a fetch is answered there, and
  a tab or frame, which names the page in `Referer`, is sent on to the page's address.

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

A JSON route takes only a body declared `application/json`, which a browser sends to
another origin only once that origin allows it, as only a live sample's routes do. Every
response carries `X-Content-Type-Options: nosniff`, and the data and media routes serve
only JSON and admitted image, video and audio types, so neither can become a script
module. An SVG in page media answers under a `sandbox` policy, so it opens as a picture.
Every answer under a live sample's address carries the sandbox its frame has
(`SAMPLE_POLICY`), so the sample keeps an origin of its own however it is opened.

## Passages

A quote is found by the browser, in the page it draws (`resolveAnchor` in
`browser/runtime/readings/anchor-resolution.ts`). Where the words appear once, the
thread stands on them. Where they appear several times, the words stored on either side
pick the copy. Where that settles nothing, the thread stands on its element, or in
Threads if it has none.

Leaf also reads the page's words from its files (`passages.ts`), and that reading is
only evidence, since it can differ from what a widget draws. It is used to:

- fill in an agent's anchor. `leaf thread create` checks that the element it names
  exists, and takes the quote as given. If the files hold the quote once, the anchor
  stores the words beside it, and the element around it where the agent named none. If
  they hold it several times or not at all, the agent gets a note (`anchor-capture.ts`);
- move a thread as a revision activates. An open thread goes to its element when the
  files held its quote before and no longer do, and is detached when the element has
  gone too (`revisionMoves` in `records/source-checks.ts`);
- tell the agent about a selection in data. A change to data makes no revision and moves
  no thread. An anchor with an `identity` follows its subject from one value to the next
  ([events.md, "Anchors"](../records/events.md#anchors)). When the new value no longer
  holds the words an open thread quotes, `page check` and each of the agent's answers
  list that thread.

The registry says which of a widget's words count as the page's. `verbatim` marks an
element that keeps the words its author wrote. A decided suggestion loses one of its
slots (`browser/runtime/shared/suggestion.ts`). A data widget's body doesn't count, except for the child
elements that `owners` lists with `content: markup`. The server and the browser both
take the rules for whitespace from `$passages` in the kernel registry.

A visual part that an agent names is checked twice: against what its widget declares,
and then against what the page drew, where Leaf has drawn the page as it stands. An item
of a widget's data is known only from that drawing, which gives the thread its anchor.

## Parsed source

`SourceDocument` (`html.ts`) is the one reading of what markup declares and says, and
`css.ts` reads the CSS. Put a new question about a page to one of those rather than to a
pattern over the file's text, because a pattern matches text that only resembles what
was asked about.

What can't change is read once for as long as the process keeps the page: a stored
revision, and each logged message's markup. Markup that a writer hands in is parsed at
its gate and trusted from there.
