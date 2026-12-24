"""Browser console/exception helpers and sibling stand-ins still shared by
`dev/leaf_dev/` and unmigrated Python browser tests until Stage 4."""

import base64
import re
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from leaf.agents.presence import live_pages
from leaf.base.files import version_num
from leaf.base.findings import Finding
from leaf.base.server import page_origin
from leaf.source.render_probes import SERVED_TIMEOUT_MS

# What a frame of another live Leaf page shows during a check (`stand_in_other_pages`).
OTHER_LEAF = "<!doctype html><p>Another Leaf page, checked on its own.</p>"


def stand_in_other_pages(page) -> None:
    """Answer a frame of each other live Leaf page on this machine with a stand-in."""
    origins = sorted(
        {
            page_origin(host, address.port)
            for _, listing in live_pages()
            for address in [urlsplit(listing["url"])]
            for host in (address.hostname, "127.0.0.1")
        }
    )
    if not origins:
        return
    if page.context.browser.browser_type.name == "chromium":
        cdp = page.context.new_cdp_session(page)
        main = cdp.send("Page.getFrameTree")["frameTree"]["frame"]["id"]

        def stand_in(paused) -> None:
            if paused["frameId"] == main:
                cdp.send("Fetch.continueRequest", {"requestId": paused["requestId"]})
                return
            cdp.send(
                "Fetch.fulfillRequest",
                {
                    "requestId": paused["requestId"],
                    "responseCode": 200,
                    "responseHeaders": [{"name": "Content-Type", "value": "text/html"}],
                    "body": base64.b64encode(OTHER_LEAF.encode()).decode(),
                },
            )

        cdp.on("Fetch.requestPaused", stand_in)
        patterns = [
            {"urlPattern": f"{o}/*", "resourceType": "Document"} for o in origins
        ]
        cdp.send("Fetch.enable", {"patterns": patterns})
        return

    def frame_or_fallback(route) -> None:
        request = route.request
        if request.is_navigation_request() and request.frame.parent_frame is not None:
            route.fulfill(content_type="text/html", body=OTHER_LEAF)
        else:
            route.fallback()

    page.route(
        re.compile(f"^(?:{'|'.join(map(re.escape, origins))})/"), frame_or_fallback
    )


def served(page, url: str, path: str, timeout_ms: int | None = None):
    """A document this page's own server holds, read through `page.request`."""
    timeout_ms = SERVED_TIMEOUT_MS if timeout_ms is None else timeout_ms
    return page.request.get(urljoin(url, path), timeout=timeout_ms)


def rendered_revision(url: str, state: dict) -> int:
    """Resolve the immutable revision shown at ``url`` from the public state."""
    path = urlsplit(url).path
    if path.endswith("/"):
        return state["active"]["revision"]
    version = version_num(Path(path).name)
    return next(
        stamped["revision"]
        for stamped in state["versions"]
        if stamped["version"] == version
    )


_FORCED_LAYOUT = (
    '[JavaScript Warning: "Layout was forced before the page was fully loaded'
)
_REORDERED_MICROTASKS = (
    '[JavaScript Warning: "The execution of microtasks on this page was reordered'
)
_UNRECOGNIZED_INTERACTIVE_WIDGET = (
    'Viewport argument key "interactive-widget" not recognized and ignored.'
)
_SAMPLE_PATH = re.compile(r"/api/samples/[0-9a-f]{32}")


def _in_frame(location: str) -> bool:
    return location == "about:srcdoc" or bool(
        _SAMPLE_PATH.search(urlsplit(location).path)
    )


def console_finding(message, *, warnings: bool = True) -> Finding | None:
    """Preserve console errors and optional warnings with their browser locations."""
    said = {"text": message.text, "url": message.location["url"]}
    if urlsplit(said["url"]).scheme == "chrome":
        return None
    if message.type == "warning" and message.text.startswith(_REORDERED_MICROTASKS):
        return None
    if (
        message.type == "warning"
        and message.text.startswith(_FORCED_LAYOUT)
        and _in_frame(said["url"])
    ):
        return None
    if message.type == "error" and message.text == _UNRECOGNIZED_INTERACTIVE_WIDGET:
        return None
    if message.type == "warning" and warnings:
        return Finding("console-warning", values=said)
    if message.type != "error":
        return None
    return Finding("console-error", values=said)


def window_finding(error: dict) -> Finding:
    """An error a window raised with no exception behind it (`install_window_errors`)."""
    code = "resize-loop" if error["resizeLoop"] else "page-exception"
    return Finding(code, values={"text": error["text"]})


def exception_finding(error) -> Finding:
    """A native page exception, retaining the browser's throw site."""
    message, stack = str(error), error.stack
    if stack:
        message = stack if message in stack else f"{message}\n{stack}"
    return Finding("page-exception", values={"text": message})


def collect_page_exceptions(page, errors: list[Finding]) -> None:
    """Collect native exceptions from every document, as findings."""
    page.on("pageerror", lambda error: errors.append(exception_finding(error)))


def collect_page_errors(page, errors: list[Finding], *, warnings: bool = False) -> None:
    """Collect console errors (and optional warnings) plus native exceptions."""

    def heard(message):
        if (error := console_finding(message, warnings=warnings)) is not None:
            errors.append(error)

    page.on("console", heard)
    collect_page_exceptions(page, errors)
