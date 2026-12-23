"""Command boundary for browser-backed page validation.

The checks return findings (`findings.py`); this module and `validation/command.py`
are where they become the JSON document `page check` and `package check` print."""

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field, replace
from itertools import groupby
from pathlib import Path
from queue import SimpleQueue

from leaf.base.findings import Finding
from leaf.pages.page_snapshot import PageSnapshot
from leaf.pages.render_check.browser import browser_hint, end_browser, launch_browser
from leaf.pages.render_check.page_code import run_page_code
from leaf.pages.render_check.preview import preview_server
from leaf.pages.render_check.screens import (
    ScreenFailed,
    out_of_reach_on_a_phone,
    save_opening,
    save_screens,
)
from leaf.pages.render_check.version import RenderReading, render_revision
from leaf.serving.reader import read_reader
from leaf.source.layer import LayerComposition
from leaf.source.package import Package
from leaf.source.render_probes import RENDER_VIEWPORT

# Set to `fixed` by a caller whose verdicts must not depend on who viewed the page: the
# suite, CI, evals and leaf-dev's children (`leaf_dev.arms.environment`).
PIN_VARIABLE = "LEAF_RENDER_VIEWPORT"


@dataclass(frozen=True, slots=True)
class Desktop:
    """The desktop window the render check reads at, and why that one."""

    width: int
    height: int
    source: str

    @property
    def viewport(self) -> dict:
        return {"width": self.width, "height": self.height}

    def json(self) -> dict:
        return {"width": self.width, "height": self.height, "from": self.source}


def desktop_viewport(page_dir: Path) -> Desktop:
    """The window of the human browser that last showed the page, so the check
    reads the page as its reader sees it, or the fixed laptop window
    (`render_probes.RENDER_VIEWPORT`) when no browser has reported or the caller
    pins it with `LEAF_RENDER_VIEWPORT=fixed`.

    The window is the snapshot's layout viewport: the gate draws Leaf's own panel
    into that viewport, as the user's browser did, so the panel takes its own room
    again."""
    fixed = RENDER_VIEWPORT["width"], RENDER_VIEWPORT["height"]
    if _pinned():
        return Desktop(*fixed, f"fixed, pinned by {PIN_VARIABLE}")
    reader = read_reader(page_dir)
    if reader is None:
        # An author who knows the user's window but reads only "fixed" can go looking
        # for a way to set it, so the words say it follows the user once they open the
        # page.
        return Desktop(
            *fixed,
            "fixed, since no browser has shown the page yet; once the user"
            " opens it, the check reads their window",
        )
    window = reader["viewport"]
    return Desktop(round(window["width"]), round(window["height"]), "the user's window")


def user_engine(page_dir: Path) -> str:
    """`firefox` where the human browser that last showed the page is Firefox,
    so the check draws the page with the engine its reader does
    (`browser.launch_browser`), and `chromium` otherwise: for a reader in Chrome or
    Safari, for a page no browser has shown yet, and for a caller that pins the
    check (`PIN_VARIABLE`). A Firefox names itself `Firefox/` after a `Gecko/`
    token in its user agent; Firefox on iOS, a WebKit, names itself `FxiOS`."""
    if _pinned():
        return "chromium"
    reader = read_reader(page_dir)
    if reader is None:
        return "chromium"
    agent = reader["user_agent"]
    return "firefox" if "Gecko/" in agent and "Firefox/" in agent else "chromium"


def user_scheme(page_dir: Path) -> str:
    """The color scheme the human browser that last showed the page drew it in,
    so the check draws the page as its reader sees it, and `light` for a page no
    browser has shown yet and for a caller that pins the check (`PIN_VARIABLE`).
    A browser preferring the scheme a page was drawn in draws it in that scheme
    again, whichever schemes the page declares (`runtime/base/color-scheme.ts`)."""
    if _pinned():
        return "light"
    reader = read_reader(page_dir)
    return "light" if reader is None else reader["color_scheme"]


def _pinned() -> bool:
    """Whether the caller pins what the check reads to the fixed window in Chromium."""
    pin = os.environ.get(PIN_VARIABLE)
    if pin not in (None, "", "fixed"):
        raise ValueError(f"{PIN_VARIABLE} takes only 'fixed', not {pin!r}")
    return pin == "fixed"


class NoBrowser(Exception):
    """No browser ran: the message says why, in whole sentences."""


def run_in_browser(read, engine: str = "chromium"):
    """What `read` finds with the host's browser, launched for it (`starting_browser`)."""
    with starting_browser(engine) as run:
        return run(read)


@contextmanager
def starting_browser(engine: str = "chromium"):
    """Launch the host's browser, for `engine` where the host has it
    (`browser.launch_browser`), beside the caller's block, and yield `run`, which the
    block calls at most once: `run(read)` returns what `read` finds with the browser,
    with the browser's name, or raises `NoBrowser`. The browser ends with that call, or
    with a block that made none. Leaf runs without a browser, and a page reports its
    errors to its author whenever one draws it, so a host without one loses the early
    reading and not the command.

    Playwright runs on a thread of its own. Its sync API refuses a thread that already
    drives another instance or runs an event loop, and a command runs this from
    whatever process called it, such as a test harness driving its own browser. It is
    imported here first, since two threads importing at once can deadlock."""
    import playwright.sync_api  # noqa: F401

    reads: SimpleQueue = SimpleQueue()
    with ThreadPoolExecutor(1) as pool:
        launched = pool.submit(_launch, reads.get, engine)

        def run(read):
            reads.put(read)
            found = launched.result()
            if isinstance(found, str):
                raise NoBrowser(found)
            return found

        try:
            yield run
        finally:
            reads.put(None)


def _launch(awaited, engine):
    """What the reading `awaited` waits for finds, with the browser's name, or why no
    browser ran it. `awaited` returns None where the caller has none after all."""
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright

    with ExitStack() as stack:
        try:
            p = stack.enter_context(sync_playwright())
        except Exception as error:
            # Playwright raises bare Exception on driver EOF, and what the driver said
            # went to this command's stderr: often a system library its Node needs and
            # the machine lacks, as many Linux servers and containers do libatomic.
            asked = subprocess.run(
                [sys.executable, "-m", "playwright", "--version"],
                capture_output=True,
                text=True,
                check=False,
            )
            said = asked.stderr.strip().splitlines() or [str(error)]
            return f"Playwright's driver did not start: {said[-1]}."
        try:
            browser, browser_name = launch_browser(p, engine)
        except PlaywrightError as error:
            return (
                f"no browser launched: {str(error).strip().splitlines()[0]}. "
                f"{browser_hint()}"
            )
        stack.callback(end_browser, browser)
        read = awaited()
        return read and read(browser), browser_name


@dataclass(frozen=True, slots=True)
class BrowserCheck:
    """What the browser gates read of the candidate: `gates` names those asked for,
    and `browser` the browser that ran them. Where none could, each gate's reading is
    the one finding that says why (`no-browser`), so a host with no browser reads as
    one whose browser crashed (`findings.Finding.unread`). `render` is None where it
    was not asked for, and where the page's code kept it from getting ready, so `ran`
    names only the gates that read the page. `screens` is the directory and each saved
    screen with what it shows, including where a gate found failures, and None where
    none was asked for or the page was not ready for them (`browser_check`). `desktop`
    is the reader's window, which the gates read the page at."""

    gates: list[str]
    desktop: Desktop
    browser: str | None = None
    page_code: list[Finding] = field(default_factory=list)
    render: RenderReading | None = None
    screens: tuple[Path, list[tuple[Path, str]]] | None = None

    @property
    def status(self) -> int:
        return 1 if any(f.refuses for f in self.findings()) else 0

    def findings(self) -> list[Finding]:
        # A browser none could launch is each gate's reading, and said once.
        return list(
            dict.fromkeys(
                [
                    *self.page_code,
                    *(self.render.findings if self.render else []),
                ]
            )
        )

    @property
    def ran(self) -> list[str]:
        """The gates that read the page: each that ran, less one whose browser could
        not read it (`findings.Finding.unread`), which is as unread as a gate no
        browser ran."""
        return [
            gate
            for gate, found in (
                ("page code", self.page_code),
                ("render check", self.render.findings if self.render else None),
            )
            if found is not None and not any(f.unread for f in found)
        ]

    def json(self) -> dict:
        reading = {
            "asked": self.gates,
            "ran": self.ran,
            "browser": self.browser,
            "desktop": self.desktop.json(),
        }
        if self.screens is not None:
            reading["screens"] = {
                **_screens_json(self.screens),
                "next": (
                    'before handover, follow page-checkpoints.md, "Pre-handover review"'
                    if "render check" in self.gates
                    else "look at it as the page's reader would before you serve the page"
                ),
            }
        return reading


def _screens_json(screens: tuple[Path, list[tuple[Path, str]]]) -> dict:
    """The saved screens as a check prints them: their directory, and each view's
    description with its files in capture order."""
    into, saved = screens
    return {
        "directory": str(into),
        "views": [
            {"shows": label, "files": [shot.name for shot, _ in group]}
            for label, group in groupby(saved, key=lambda item: item[1])
        ],
    }


def browser_check(
    page_dir: Path,
    snapshot: PageSnapshot,
    run,
    *,
    render: bool,
    screens: bool = True,
) -> BrowserCheck:
    """Serve the candidate source once and, in the browser that `run` reads in
    (`starting_browser`), the one `user_engine` chooses, drawing in the scheme
    `user_scheme` chooses at the window `desktop_viewport` chooses, run the page's own
    code (`page_code` says which errors fail it), then, with `render`, the render
    invariants, saving the screens the author reads where `screens` asks, including when
    there are findings. Each gate reads what it can of a page an earlier one failed, so
    one check names every fault it can see.

    A screen is taken of a ready page. A page that never got ready, for its code or for
    the render reading (`RenderReading.complete`, `not-ready`), ends the check before
    the screens, since it would be no readier for them and the check would only wait for
    it again. A page that is not ready, or reports an error it hadn't at the desktop
    window, when opened for a screen, as one with a widget whose module fails only on a
    phone, fails the check: the reading gains findings that say which screens, and no
    screens are saved."""
    artifact = snapshot.artifact(snapshot.active_revision())
    gates = ["page code", "render check"] if render else ["page code"]
    desktop = desktop_viewport(page_dir)
    scheme = user_scheme(page_dir)

    def read(browser, url: str):
        saved = None
        if not render:
            on_a_phone: list[Finding] = []

            def look(page):
                nonlocal saved
                saved = save_opening(page, page_dir)
                on_a_phone.extend(out_of_reach_on_a_phone(page))

            then = look if screens else None
            code = run_page_code(browser, url, scheme, desktop.viewport, then)
            return [*code, *on_a_phone], None, saved
        # The render's page takes the page-code reading, so the page loads once for
        # both.
        errors: list[Finding] = []
        reading = render_revision(
            browser,
            url,
            desktop=desktop.viewport,
            scheme=scheme,
            page_declarations=artifact.page_declarations,
            page_code=errors,
        )
        if errors and not reading.complete:
            return errors, None, None
        ready = reading.complete and not any(
            found.code == "not-ready" for found in reading.findings
        )
        if screens and ready:
            try:
                saved = save_screens(
                    browser,
                    url,
                    reading,
                    page_dir,
                    desktop.viewport,
                    scheme,
                    [*errors, *reading.findings],
                )
            except ScreenFailed as failed:
                reading = replace(
                    reading, findings=[*reading.findings, *failed.findings]
                )
        return errors, reading, saved

    with preview_server(page_dir, snapshot) as url:
        try:
            (errors, reading, saved), browser_name = run(
                lambda browser: read(browser, url)
            )
        except NoBrowser as error:
            missed = [Finding("no-browser", values={"error": str(error)})]
            return BrowserCheck(
                gates,
                desktop,
                page_code=missed,
                render=RenderReading(missed, [], complete=False) if render else None,
            )
    return BrowserCheck(gates, desktop, browser_name, errors, reading, saved)


@dataclass(frozen=True, slots=True)
class WidgetQuality:
    """What `package check --render` read of the package's `widgets`: its findings,
    the browser that drew the worked examples, and the screens of them
    (`screens.save_example_screens`), None where there are none, the examples could
    not be drawn, or a page of them failed when opened for a screen. A finding is
    advice for the widgets' author, apart from invalid output contracts and examples
    the page could not draw (`unreadable-examples`) or that failed when opened for a
    screen, which fail the check, and a browser that couldn't read them
    (`findings.Finding.unread`), which leaves the gate unrun."""

    widgets: int
    browser: str | None = None
    findings: tuple[Finding, ...] = ()
    screens: tuple[Path, list[tuple[Path, str]]] | None = None

    @property
    def status(self) -> int:
        return 1 if any(f.refuses for f in self.findings) else 0

    def json(self) -> dict:
        """The browser reading, in the shape `BrowserCheck.json` gives it."""
        unread = any(f.unread for f in self.findings)
        ran = [] if unread else ["widget quality"]
        reading = {"asked": ["widget quality"], "ran": ran, "browser": self.browser}
        if self.screens is not None:
            reading["screens"] = _screens_json(self.screens)
        return reading


def widget_quality(package: Package, composition: LayerComposition) -> WidgetQuality:
    """Read the widget quality checks (`widget_quality`) of the package's own
    widgets in the host's browser, then save the screens of them its author reads."""
    from playwright.sync_api import Error as PlaywrightError

    from leaf.pages.render_check.screens import save_example_screens
    from leaf.pages.render_check.widget_quality import (
        UnreadablePage,
        own_tags,
        widget_findings,
    )

    def read(browser):
        try:
            findings = widget_findings(browser, package, composition)
            try:
                return findings, save_example_screens(browser, package, composition)
            except ScreenFailed as failed:
                return [*findings, *failed.findings], None
        except UnreadablePage as error:
            return [Finding("unreadable-examples", values={"error": str(error)})], None
        except PlaywrightError as error:
            return [
                Finding("browser-error", values={"error": str(error).strip()})
            ], None

    widgets = len(own_tags(package))
    try:
        (findings, saved), browser_name = run_in_browser(read)
    except NoBrowser as error:
        return WidgetQuality(
            widgets, findings=(Finding("no-browser", values={"error": str(error)}),)
        )
    return WidgetQuality(widgets, browser_name, tuple(findings), saved)
