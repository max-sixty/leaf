"""Browser probe waits, openers, and console/exception collectors for `leaf_dev`.

Pure Playwright/Python helpers sharing Leaf's browser probe driver
(`server/render/render-probes/driver.js`) with zero `src/leaf/` imports.
"""

from __future__ import annotations

import re
import time
from urllib.parse import urlsplit

from leaf_dev.page_io import PLUGIN_ROOT

# Bound on one probe, wait, or request (sized for an oversubscribed host).
SERVED_TIMEOUT_MS = 120_000
# Bound on a page handover making no progress (`HandoverProgress`).
HANDOVER_DEADLINE_MS = 240_000
# Poll interval for synchronous browser probe waits.
PROBE_POLL_MS = 4

PROBE_ROOT = PLUGIN_ROOT / "server" / "render" / "render-probes"
PROBE_ROUTE = "/probes/index.js"
DRIVER_SOURCE = PROBE_ROOT / "driver.js"

_DRIVER_PRESENT = "() => Boolean(globalThis.__leafRenderDriver)"
_LOAD_PROBES = "route => globalThis.__leafRenderDriver?.load(route) ?? null"
_PROBES_SETTLED = (
    f"route => {{ try {{ return ({_LOAD_PROBES})(route); }} catch {{ return true; }} }}"
)
_PROBE = "call => globalThis.__leafRenderDriver.call(call)"
_REQUEST_FRAME = "() => globalThis.__leafRenderDriver?.requestFrame() ?? null"
_FRAME_PRESENTED = "asked => globalThis.__leafRenderDriver.framePresented(asked)"
_RENDERING_SETTLED = """facts => {
  const state = globalThis.__leafRenderDriver.renderingState();
  return (facts ?? Object.keys(state)).every(fact => state[fact])
    && (!window.lfInputRenderingOpen || !window.lfInputRenderingOpen());
}"""
_FRAME_AND_SETTLED = (
    "({asked, facts}) => globalThis.__leafRenderDriver.framePresented(asked)"
    f" && ({_RENDERING_SETTLED})(facts)"
)


def open_render_context(browser, **options):
    """A new context from `browser` whose waits take `SERVED_TIMEOUT_MS`."""
    context = browser.new_context(**options)
    context.set_default_timeout(SERVED_TIMEOUT_MS)
    bound_expectations()
    return context


def open_render_page(opener, **options):
    """A new page from `opener` in a context whose waits take `SERVED_TIMEOUT_MS`."""
    page = opener.new_page(**options)
    page.context.set_default_timeout(SERVED_TIMEOUT_MS)
    bound_expectations()
    return page


def bound_expectations() -> None:
    """Give Playwright `expect` calls without an explicit timeout `SERVED_TIMEOUT_MS`."""
    from playwright.sync_api import expect

    expect.set_options(timeout=SERVED_TIMEOUT_MS)


def install_driver(page) -> None:
    """Install the guarded document-side probe driver before navigation."""
    page = getattr(page, "page", page)
    if getattr(page, "_leaf_render_driver_installed", False):
        return
    page.add_init_script(path=DRIVER_SOURCE)
    page._leaf_render_driver_installed = True


def _ensure_driver(page) -> None:
    """Make the driver available to callers that received an open page."""
    install_driver(page)
    if not page.evaluate(_DRIVER_PRESENT):
        page.evaluate(DRIVER_SOURCE.read_text(encoding="utf-8"))


def _load_probes(page) -> None:
    """Start the probe module load and observe its result from a bounded driver wait."""
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    loaded = page.evaluate(_LOAD_PROBES, PROBE_ROUTE)
    if loaded is None:
        _ensure_driver(page)
        loaded = page.evaluate(_LOAD_PROBES, PROBE_ROUTE)
    if not loaded:
        try:
            # Probe readiness is independent of animation frames. A complete child
            # document in a closed disclosure or inactive tab still needs inspection,
            # but browsers suspend its requestAnimationFrame callbacks.
            page.wait_for_function(
                _PROBES_SETTLED,
                arg=PROBE_ROUTE,
                timeout=SERVED_TIMEOUT_MS,
                polling=PROBE_POLL_MS,
            )
        except PlaywrightTimeout as error:
            raise PlaywrightError(
                f"Leaf browser probes did not load from {PROBE_ROUTE} "
                f"within {SERVED_TIMEOUT_MS}ms"
            ) from error
        page.evaluate(_LOAD_PROBES, PROBE_ROUTE)


def wait_for_probe(page, name: str, *args) -> None:
    """Wait until one named browser probe returns a truthy value."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    _load_probes(page)
    try:
        page.wait_for_function(
            _PROBE,
            arg={"name": name, "args": list(args)},
            timeout=SERVED_TIMEOUT_MS,
            polling=PROBE_POLL_MS,
        )
    except PlaywrightTimeout as error:
        raise PlaywrightTimeout(
            f"Leaf wait probe {name} did not become true within {SERVED_TIMEOUT_MS}ms"
        ) from error


def _wait_for_driver(page, fact: str, arg, missing: str) -> None:
    """Poll one synchronous driver fact until it is true, naming `missing` on timeout."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    try:
        page.wait_for_function(
            fact, arg=arg, timeout=SERVED_TIMEOUT_MS, polling=PROBE_POLL_MS
        )
    except PlaywrightTimeout as error:
        raise PlaywrightTimeout(f"{missing} within {SERVED_TIMEOUT_MS}ms") from error


def _request_frame(page) -> int:
    requested = page.evaluate(_REQUEST_FRAME)
    if requested is None:
        _ensure_driver(page)
        requested = page.evaluate(_REQUEST_FRAME)
    return requested


def one_frame(page) -> None:
    """Wait until one whole rendering update has run since the call."""
    _wait_for_driver(
        page, _FRAME_PRESENTED, _request_frame(page), "no rendering update arrived"
    )


def rendered(page, *, facts: tuple[str, ...] | None = None) -> None:
    """Wait until the runtime has rendered what the input so far asked for."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    requested = _request_frame(page)
    try:
        _wait_for_driver(
            page,
            _FRAME_AND_SETTLED,
            {"asked": requested, "facts": facts},
            "the page's rendering never settled",
        )
    except PlaywrightTimeout as error:
        check = (
            "() => [Boolean(globalThis.__leafRenderDriver"
            f"?.framePresented({int(requested)}))]"
        )
        if _bounded_read(page, check) != [True]:
            raise PlaywrightTimeout(
                f"no rendering update arrived within {SERVED_TIMEOUT_MS}ms"
            ) from error.__cause__
        raise


STANDING = """({held, through}) => {
  const entry = document.querySelector('script[data-lf-entry]');
  if (!entry?.lfReadiness) return ['started', 0];
  const stage = entry.lfReadiness(held, through ?? undefined);
  return stage === null ? 'ready' : [stage, entry.lfArrivalsOutstanding()];
}"""
_REFUSED = """() => {
  const root = document.documentElement;
  return root.hasAttribute('data-lf-startup-error')
    && !root.hasAttribute('data-lf-interactive') ? root.dataset.lfStartupError : null;
}"""
STANDING_MOVED = f"""({{asked, refusable, last}}) => {{
  const now = refusable && ({_REFUSED})() !== null ? 'refused' : ({STANDING})(asked);
  return JSON.stringify(now) !== JSON.stringify(last) && now;
}}"""
OUTSTANDING = f"""asked => {{
  const standing = ({STANDING})(asked);
  return standing === 'ready' ? standing : standing[0];
}}"""
UNREADY = {
    "answering": "the page stopped answering",
    "started": "the runtime never started",
    "upgraded": "the widget layer never finished upgrading",
    "state": "the runtime never applied the state the server held (reading {reading})",
    "presented": "the runtime never presented the page after applying its current state",
    "arrived": "work the page deferred past presentation never landed",
    "rendering": "the page's rendering never settled",
}
_STAGE_READ_MS = 5_000
_PAINTS_ASKED = """() => {
  const asked = document.querySelector('script[data-lf-entry]')?.lfPaintsAsked?.();
  return (asked ?? []).map((el) => `<${el.localName}${el.id ? ' id=' + el.id : ''}>`);
}"""
_PRESENTATION_STANDING = """() => document.querySelector('script[data-lf-entry]')
  ?.lfPresentationStanding?.() ?? null"""
_DOCUMENT_REPLACED = "Execution context was destroyed"


class PageNotReady(TimeoutError):
    """A page that never stated one of its readiness facts; `stage` names which."""

    def __init__(self, stage: str, message: str):
        super().__init__(message)
        self.stage = stage


class HandoverProgress:
    """Tracks whether each readiness reading moves a page's handover forward."""

    def __init__(self):
        self._fewest: dict[str, int] = {}

    def moved(self, stage: str, left: int) -> bool:
        if stage in self._fewest and left >= self._fewest[stage]:
            return False
        self._fewest[stage] = left
        return True


def asked_again(url: str) -> str:
    """`url` marked with `_leaf-recovered` so a fixed-server check does not reload."""
    return f"{url}{'&' if '?' in url else '?'}_leaf-recovered"


def wait_until_ready(
    page,
    state: dict | None = None,
    *,
    through: str | None = None,
    timeout_ms: int | None = None,
) -> None:
    """Wait until the page states it is ready, or raise `PageNotReady`."""
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    asked = {
        "held": (
            None
            if state is None
            else {"reading": state["reading"], "taken": state["taken"]}
        ),
        "through": through,
    }
    timeout_ms = timeout_ms or HANDOVER_DEADLINE_MS
    progress = HandoverProgress()
    standing = None
    stalls = time.monotonic() + timeout_ms / 1000
    left = timeout_ms
    # Playwright reads a zero timeout as none, so the wait ends before one. The reading
    # is polled on a timer, as the probes are (`_load_probes`): a framed page out of
    # sight runs no animation frames.
    while left > 0:
        try:
            standing = page.wait_for_function(
                STANDING_MOVED,
                arg={"asked": asked, "refusable": False, "last": standing},
                timeout=left,
                polling=PROBE_POLL_MS,
            ).json_value()
        except PlaywrightTimeout:
            break
        except PlaywrightError as error:
            if _DOCUMENT_REPLACED not in str(error):
                raise
            standing = None
            left = round((stalls - time.monotonic()) * 1000)
            continue
        if standing == "ready":
            return
        if progress.moved(*standing):
            stalls = time.monotonic() + timeout_ms / 1000
            left = timeout_ms
        else:
            left = round((stalls - time.monotonic()) * 1000)
    try:
        stage = page.wait_for_function(
            OUTSTANDING, arg=asked, timeout=_STAGE_READ_MS
        ).json_value()
    except PlaywrightTimeout:
        stage = "answering"
    if stage == "ready":
        return
    words = UNREADY[stage].format_map(asked["held"] or {})
    message = f"{words}: no progress in {timeout_ms}ms"
    if stage == "rendering" and (painting := _paints_asked(page)):
        were = "was" if len(painting) == 1 else "were"
        message += f", and {', '.join(painting)} {were} still asking for a paint"
    if stage in ("upgraded", "presented") and (
        presenting := _bounded_read(page, _PRESENTATION_STANDING)
    ):
        if waiting := presenting["pending"]:
            message += f", and its presentation still waited on {', '.join(waiting)}"
        else:
            message += ", with its presentation complete"
    raise PageNotReady(stage, message)


def _paints_asked(page) -> list[str]:
    return _bounded_read(page, _PAINTS_ASKED) or []


def _bounded_read(page, script):
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    try:
        return page.wait_for_function(script, timeout=_STAGE_READ_MS).json_value()
    except PlaywrightTimeout:
        return None


def refuse_unstarted(page) -> None:
    """Raise `PageNotReady` as stage `refused` where the page declared it cannot start."""
    if (reason := page.evaluate(_REFUSED)) is not None:
        raise PageNotReady("refused", f"the runtime could not start: {reason}")


_FORCED_LAYOUT = (
    '[JavaScript Warning: "Layout was forced before the page was fully loaded'
)
_REORDERED_MICROTASKS = (
    '[JavaScript Warning: "The execution of microtasks on this page was reordered'
)
_SAMPLE_PATH = re.compile(r"/api/samples/[0-9a-f]{32}")


def _in_frame(location: str) -> bool:
    return location == "about:srcdoc" or bool(
        _SAMPLE_PATH.search(urlsplit(location).path)
    )


def console_finding(message, *, warnings: bool = True) -> str | None:
    """Preserve console errors and optional warnings with their browser locations."""
    url = message.location["url"]
    if urlsplit(url).scheme == "chrome":
        return None
    if message.type == "warning" and message.text.startswith(_REORDERED_MICROTASKS):
        return None
    if (
        message.type == "warning"
        and message.text.startswith(_FORCED_LAYOUT)
        and _in_frame(url)
    ):
        return None
    if message.type == "warning" and warnings:
        return f"warning: {message.text}"
    if message.type != "error":
        return None
    return f"{message.text} — {url}" if url else message.text


def exception_finding(error) -> str:
    """A native page exception, retaining the browser's throw site."""
    message, stack = str(error), error.stack
    if stack:
        return stack if message in stack else f"{message}\n{stack}"
    return message


def collect_page_exceptions(page, errors: list[str]) -> None:
    """Collect native exceptions from every document as text."""
    page.on("pageerror", lambda error: errors.append(exception_finding(error)))


def collect_page_errors(page, errors: list[str], *, warnings: bool = False) -> None:
    """Collect console errors (and optional warnings) plus native exceptions."""

    def heard(message):
        if (error := console_finding(message, warnings=warnings)) is not None:
            errors.append(error)

    page.on("console", heard)
    collect_page_exceptions(page, errors)
