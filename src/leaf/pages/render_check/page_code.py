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

A pass is narrower than `--render`: a request that fails without failing the page's code
passes, nothing here reads the rest of the layout, color schemes, print, or replay, and
code that throws only after a gesture or a timer is not reached. `package check --render`
presses each control in a package's worked examples and reads these same reports after
each press (`widget_quality`, `press-threw`); `page check --render` also toggles authored
preview controls (`preview-shift`), while plain `page check` presses nothing.
"""

import re
from collections.abc import Sequence

from leaf.base.findings import Finding
from leaf.pages.render_check.scheme import (
    served,
    stand_in_other_pages,
    unready_finding,
)
from leaf.source.render_probes import (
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
    error the runtime reports. A page opened for it alone (`run_page_code`) or the
    render check's page (`version._render_page`) takes it, so `page check --render` loads the page once for both, and so does a page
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

    def findings(self, page, unready: PageNotReady | None = None) -> list[Finding]:
        """The reports, each in the words the runtime gave it, then the stage the page
        never reached (`unready`); [] is a pass. Read once the page is ready, or has
        missed a stage."""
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
        return self.reports


def says_again(found: Finding, said: Sequence[Finding]) -> bool:
    """Whether a console line or a native exception (`scheme.collect_page_errors`), of
    the page `said` was read from (`PageCode.findings`) or of another load of it, says
    again what is said there: the runtime writes each report to the console and hears
    each uncaught error itself. An inline script runs from a `blob:` address made for
    each load, so reports are compared without it."""
    text = found.values.get("text", "")
    if found.code.startswith("console-") and not text.startswith(REPORTED):
        return False
    first = INLINE.sub("", text.removeprefix(REPORTED).partition("\n")[0])
    return any(
        first in INLINE.sub("", report.values["text"])
        for report in said
        if report.code == "page-report"
    )


def unserved(response) -> Finding | None:
    """The document a navigation was refused, or None where it was served. A refused one
    has no probe to run, and only some browsers also report the status on the console,
    where page code can print the same words. The preview server refuses a source whose
    markup leaves it nothing to serve, as one with no `<head>`."""
    if response is None or response.status < 400:
        return None
    error = f"the document request returned HTTP {response.status}"
    return Finding("browser-error", values={"error": error})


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
        return [*code.reports, browser_error]
    finally:
        page.close()
