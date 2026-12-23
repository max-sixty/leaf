"""The one browser run every `page check` gives a page.

The check runs the exact candidate once: through upgrade, authoritative presentation,
and one rendering frame after it, in the reader's color scheme (`command.user_scheme`)
at the reader's window (`command.desktop_viewport`), and photographs the window as the
page opens (`screens.save_opening`). It then narrows that window to a phone's and
advises on what the page cuts off there or sets past the window
(`screens.out_of_reach_on_a_phone`). A page with no code of its own is run for these,
which cost the run whatever the page holds. With `--render` the render check's page
takes this reading (`PageCode`), its screens include the picture, and it reads the page
at a phone's width among many.

A thread message takes the same run before it posts, where
`browser_judged.places_judged_widget` selects its markup (`messages.py`).

What fails it is what the runtime would report to the agent. `runtime/transport/server-client.js`
posts every uncaught error and unhandled rejection, every widget that fails soft, and
every fault the runtime reports about the page itself, as an `error` event; that is
the event `leaf wait` delivers. It first writes the same words to the console after
`leaf: `, and the run reads them there rather than the browser's own error channels,
so the check and the watcher fail on the same reports, spelled the same way and naming
the same source location; past the twenty a load the runtime posts, the check reads
on. The console line, not the post, because Firefox, which the check draws in for a
reader who uses it (`browser.launch_browser`), hands the run no post's body. The
preview server answers the posts and records none (`http_routes.capture_gate`).

A failed browser run also reports failed network requests. Those readings explain a
failure; they do not decide one: optional assets and other requests that fail without a
page-code failure remain nonfatal. A pass is narrower than `--render`: nothing here
reads the rest of the layout, color schemes, print, or replay, and code that throws
only after a gesture or a timer is not reached. `package check --render` presses each
control in a package's worked examples and reads these same reports after each press
(`widget_quality`, `press-threw`); `page check --render` also toggles authored preview
controls (`preview-shift`), while plain `page check` presses nothing.
"""

import re
from collections.abc import Sequence
from urllib.parse import parse_qsl, quote_plus, urlsplit, urlunsplit

from leaf.base.findings import Finding
from leaf.pages.render_check.scheme import (
    served,
    stand_in_other_pages,
    unready_finding,
)
from leaf.source.render_probes import (
    ADDRESS_MARKS,
    RENDER_VIEWPORT,
    PageNotReady,
    asked_again,
    open_render_page,
    rendered,
    start_near_work,
    wait_for_probe,
    wait_until_ready,
)

# How `runtime/transport/server-client.js` `reportPageError` opens the console line it writes for
# each report, ahead of the words it posts.
REPORTED = "leaf: "
# The address of an inline script, which each load makes anew.
INLINE = re.compile(r"blob:\S+/[0-9a-f-]{36}")


class PageCode:
    """The page-code reading of one browser page, from before its navigation: every
    error the runtime reports, and the requests that failed while it ran. A page opened
    for it alone (`run_page_code`) or the render check's page (`version._render_page`)
    takes it, so `page check --render` loads the page once for both, and so does a page
    of worked examples, whose presses it hears (`widget_quality`)."""

    def __init__(self, page):
        self.reports = []
        heard = set()

        def console(message):
            # Every report, as `reportPageError` writes it before posting it; the
            # runtime posts each words once a load, so they are read once here too.
            if message.type == "error" and message.text.startswith(REPORTED):
                text = message.text.removeprefix(REPORTED)
                if text not in heard:
                    heard.add(text)
                    self.reports.append(Finding("page-report", values={"text": text}))

        page.on("console", console)
        self.network_errors = _failed_requests(page)

    def findings(self, page, unready: PageNotReady | None = None) -> list[Finding]:
        """The reports, each in the words the runtime gave it, then the stage the page
        never reached (`unready`), and where any of those failed it, the requests that
        failed; [] is a pass. Read once the page is ready, or has missed a stage."""
        # A page that refused to start still answers, and posts why; one that missed a
        # stage may not answer at all. The report is posted asynchronously, and the
        # route answers it, and the console line reaches this process, only while it
        # is waiting on the page, so the stage joins the reports once that wait ends.
        try:
            if unready is None or unready.stage == "refused":
                wait_for_probe(page, "sendsAcked")
        finally:
            if unready is not None:
                self.reports.append(unready_finding(unready))
        if not self.reports:
            return []
        return [*self.reports, *self.network_errors]


def says_again(found: Finding, said: Sequence[Finding]) -> bool:
    """Whether a console line or a native exception (`scheme.collect_page_errors`), of
    the page `said` was read from (`PageCode.findings`) or of another load of it, says
    again what is said there: the runtime writes each report to the console and hears
    each uncaught error itself, and the browser writes a line for each request that
    failed. Firefox files a module's line under the script that imports it and names
    the module only in the text. An inline script runs from a `blob:` address made for
    each load, so reports are compared without it."""
    text = found.values.get("text", "")
    if found.code.startswith("console-") and not text.startswith(REPORTED):
        requests = {error.values["url"] for error in said if "url" in error.values}
        return found.values["url"] in requests or any(url in text for url in requests)
    first = INLINE.sub("", text.removeprefix(REPORTED).partition("\n")[0])
    return any(
        first in INLINE.sub("", report.values["text"])
        for report in said
        if report.code == "page-report"
    )


def _failed_requests(page) -> list[Finding]:
    """The requests of `page` that fail or answer an error status from now on, filled
    in as they do, each with its resource type and the address of the frame that made
    it (`frame_address`). A request the page itself abandons, as a navigation does, is
    not a failure: Chromium names it `net::ERR_ABORTED`, Firefox `NS_BINDING_ABORTED`."""
    from playwright.sync_api import Error as PlaywrightError

    network_errors = []

    def frame_of(request) -> str:
        # Read as the failure arrives: a `Frame` follows its navigations, so read
        # later it would name the document the frame went on to, not the one that
        # made the request.
        try:
            return frame_address(request.frame.url)
        except PlaywrightError:
            # A service worker's request belongs to no frame.
            return "<no-frame>"

    def failed(request):
        failure = request.failure or "request failed"
        if "ERR_ABORTED" in failure or "NS_BINDING_ABORTED" in failure:
            return
        network_errors.append(
            Finding(
                "request-failed",
                values={
                    "kind": request.resource_type,
                    "error": failure,
                    "frame": frame_of(request),
                    "url": request.url,
                },
            )
        )

    def answered(response):
        if response.status < 400:
            return
        request = response.request
        network_errors.append(
            Finding(
                "request-status",
                values={
                    "status": response.status,
                    "kind": request.resource_type,
                    "frame": frame_of(request),
                    "url": request.url,
                },
            )
        )

    page.on("requestfailed", failed)
    page.on("response", answered)
    return network_errors


def unserved(response) -> Finding | None:
    """The document a navigation was refused, or None where it was served. A refused one
    has no probe to run, and only some browsers also report the status on the console,
    where page code can print the same words. The preview server refuses a source whose
    markup leaves it nothing to serve, as one with no `<head>`."""
    if response is None or response.status < 400:
        return None
    error = f"the document request returned HTTP {response.status}"
    return Finding("browser-error", values={"error": error})


def frame_address(url: str) -> str:
    """A document's address as the user sees it: without the marks the bootstrap takes
    off the address bar as the document starts (`ADDRESS_MARKS`). A request can fail
    before that rewrite reaches this process, and the same document stays named the
    same whichever comes first, so the query left is spelled as the bootstrap's
    `URLSearchParams` spells it."""
    # `urlsplit` drops an empty fragment's `#`, which the browser keeps.
    document, hash_mark, fragment = url.partition("#")
    parts = urlsplit(document)
    pairs = parse_qsl(parts.query, keep_blank_values=True)
    if not any(name in ADDRESS_MARKS for name, _ in pairs):
        return url
    query = "&".join(
        f"{_form_encoded(name)}={_form_encoded(value)}"
        for name, value in pairs
        if name not in ADDRESS_MARKS
    )
    return urlunsplit(parts._replace(query=query)) + hash_mark + fragment


def _form_encoded(text: str) -> str:
    """`text` as the WHATWG form serializer writes it, which keeps only ASCII
    alphanumerics and `*-._`, where Python's quoting also keeps `~` and drops `*`."""
    return quote_plus(text, safe="*").replace("~", "%7E")


def run_page_code(
    browser,
    url: str,
    scheme: str = "light",
    window: dict = RENDER_VIEWPORT,
    then=None,
) -> list[Finding]:
    """Every error the served page reports while it upgrades and first presents, in a
    page of its own at `window`, drawn in `scheme`. `then`, where given, is handed the
    page once it is ready, whatever its code reported.

    Returns the reports, each in the words the runtime gave it, then any stage the page
    never reached; [] is a pass."""
    from playwright.sync_api import Error as PlaywrightError

    page = open_render_page(browser, viewport=window, color_scheme=scheme)
    stand_in_other_pages(page)
    code = PageCode(page)
    try:
        if refused := unserved(page.goto(asked_again(url))):
            return [refused]
        unready = None
        try:
            state = served(page, url, "/api/state").json()
            wait_until_ready(page, state, fixed_server=True)
            start_near_work(page, state, fixed_server=True)
            # A widget that paints from a rendering callback throws there, not in its
            # upgrade; once the rendering has settled, every callback it queued has run.
            rendered(page)
        except PageNotReady as error:
            unready = error
        found = code.findings(page, unready)
        if then is not None and unready is None:
            then(page)
        return found
    except PlaywrightError as error:
        # A wait that timed out names what never arrived; any other browser error
        # is as much a failed run, and the reports already taken still stand.
        browser_error = Finding("browser-error", values={"error": str(error).strip()})
        return [*code.reports, browser_error, *code.network_errors]
    finally:
        page.close()
