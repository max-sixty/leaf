"""Bring a fresh tab on each arm to a state: the loop `leaf-dev probe` and `leaf-dev
stills` both run.

For each arm, base first (`arms.choose_arms`), `visits` serves the page from the arm,
opens a fresh tab in the run's engine (`browser.launch`), loads the page, runs the
state's input (`states.State`) and the command's own steps, settles, and hands the tab
to the command's reading. Every arm's tab and server stay open until the command is
done with them, so stills can read both arms' tabs side by side. A stage that fails
ends that arm's visit with its error, and the next arm still runs, since a run is most
often made where one version is broken.

Each visit also records what probe reports: the startup reading, long frames through
startup and through the inputs, the layout shifts, and the console's errors and
warnings. Safari on the iOS simulator answers a reading as a Playwright page does
(`ios_safari.Tab`), but takes no input, so a state with an input is refused there
before its page is built; in place of a console, an arm there reports the errors the
runtime logged to the page. A state that holds its widgets (`State.upgraded`) is
refused there too, since WebDriver holds no request.
"""

from collections.abc import Callable, Generator, Iterator, Sequence
from contextlib import AbstractContextManager, ExitStack, contextmanager, nullcontext
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import click
from playwright.sync_api import Page
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.remote.webdriver import WebDriver

from leaf.log.event_log import read_events
from leaf.pages.render_check.scheme import collect_page_errors
from leaf_dev import ios_safari
from leaf_dev.arms import Arm, arm_source
from leaf_dev.browser import Window, load, settle, slow_cpu, tab
from leaf_dev.main_thread import SCRIPT as MAIN_THREAD_SCRIPT
from leaf_dev.main_thread import reading as main_thread_reading
from leaf_dev.serving import served_page, serving_source
from leaf_dev.startup import layout_shifts_reading, observe_startup, startup_reading
from leaf_dev.states import State


@dataclass
class Visit:
    """One arm's visit to a state: the arm's commit, the tab it reached (a Playwright
    page, or the simulator's Safari as one), what was read there, and the stage it
    reached, with the error that stopped it there if one did."""

    commit: str
    page: Any = None
    doing: str = "build"
    error: Exception | None = None
    reading: dict = field(default_factory=dict)


def said(error: Exception) -> str:
    """An error's own words: the last line a `leaf` command printed, a WebDriver error's
    message without the documentation link Selenium appends, or any other error's first
    line. Its traceback holds the rest."""
    if isinstance(error, click.ClickException):
        words = error.format_message().strip().rsplit("\n", 1)[-1].split("; ")[0]
    elif isinstance(error, WebDriverException):
        words = error.msg or ""
    else:
        words = str(error).split("\n", 1)[0]
    return words or type(error).__name__


@contextmanager
def visits(
    browser,
    arms: dict[str, Arm],
    state: State,
    source: Path | str,
    scratch: Path,
    *,
    window: Window,
    scheme: str,
    read: Callable[[str, Visit], None],
    motion: str = "reduce",
    scale: int = 1,
    log: Path | None = None,
    authored: bool = False,
    steps: Sequence[tuple[str, Callable[[Page], object]]] = (),
    run: Callable[[Page], object] | None = None,
    record: Callable[[Page, str], AbstractContextManager] | None = None,
    throttle: float | None = None,
) -> Generator[Iterator[tuple[str, Visit]]]:
    """Yield an iterator of each arm's visit to `state`, which visits the arm as the
    caller reaches it, so a caller reads every arm only by draining it. Every tab stays
    open until the block ends.

    `source` is an authored page, served from the arm (the base's own copy when
    `authored`, `arm_source`, with `log`'s events admitted), or a URL, opened as it
    is, whose messages the visit leaves unread, since a user may be reading there. The tab opens in `window` and `scheme`, at `scale` device pixels to a CSS
    pixel and with `motion`, unless `browser` is the simulator's Safari. After the
    state's input, each of `steps` runs, then `run`, whose return is the reading's
    `result`, and once the page has settled, `read(arm, visit)`. `record(page, arm)`
    wraps the interaction once the page is ready when the visit runs inputs or `run`,
    or wraps from before navigation when neither is given so startup itself is recorded;
    `throttle` slows Chromium's CPU from before the page loads."""
    ios = isinstance(browser, WebDriver)
    leaf = not isinstance(source, str)
    inputs = [*([(state.name, state.drive)] if state.drive else []), *steps]
    refusal = None
    if ios and (inputs or run):
        refusal = (
            "Safari on the iOS simulator takes no input: its taps never reach "
            "pointerup or click"
        )
    elif ios and not state.upgraded:
        refusal = (
            "Safari on the iOS simulator can't show a page before its widgets "
            "upgrade: WebDriver can't hold their modules' requests"
        )

    def visit_arm(held: ExitStack, arm: str, version: Arm) -> Visit:
        visit = Visit(version.commit)
        reading = visit.reading
        if refusal:
            visit.doing, visit.error = "open", click.ClickException(refusal)
            return visit
        served = None
        try:
            if isinstance(source, str):
                address = source
            else:
                page_source = arm_source(arms, arm, source, authored=authored)
                address = held.enter_context(
                    serving_source(version.directory, page_source, scratch / arm, log)
                )
            visit.doing = "open"
            if ios:
                served = served_page.get() if leaf else None
                visit.page = ios_safari.Tab(browser)
                visit.doing = "load"
                ios_safari.load(browser, address, leaf=leaf)
                read(arm, visit)
                return visit
            visit.page = page = held.enter_context(
                tab(
                    browser, window, scheme, motion=motion, scale=scale, person=leaf
                )
            )
            record_interaction = bool(record and (inputs or run))
            with (
                record(page, arm)
                if record and not record_interaction
                else nullcontext()
            ):
                # Warnings carry the browser's own diagnostics, such as Firefox's
                # note that a `document.write` forced a reparse.
                reading["console"] = []
                collect_page_errors(page, reading["console"], warnings=True)
                page.add_init_script(path=MAIN_THREAD_SCRIPT)
                observe_startup(page)
                if throttle:
                    slow_cpu(page, throttle)
                visit.doing = "load"
                if not leaf:
                    page.goto(address)
                elif state.upgraded:
                    load(page, address)
                    reading["startup"] = startup_reading(page)
                else:
                    held.callback(hold_widgets(page, address))
                reading["main_thread"] = {"startup": main_thread_reading(page)}
                try:
                    with record(page, arm) if record_interaction else nullcontext():
                        for label, act in inputs:
                            visit.doing = label
                            act(page)
                        if run:
                            visit.doing = "journey"
                            returned = run(page)
                        visit.doing = "settle"
                        if leaf and state.upgraded:
                            settle(page)
                        if run:
                            reading["result"] = returned
                finally:
                    if not page.is_closed():
                        if inputs or run:
                            reading["main_thread"]["interaction"] = main_thread_reading(
                                page
                            )
                        reading["layout_shifts"] = layout_shifts_reading(page)
            read(arm, visit)
        except Exception as error:
            visit.error = error
        finally:
            if ios and served:
                reading["errors"] = logged_errors(served.directory)
        return visit

    with ExitStack() as held:
        yield ((arm, visit_arm(held, arm, version)) for arm, version in arms.items())


def hold_widgets(page: Page, address: str) -> Callable[[], None]:
    """Open `address` with its widgets' modules (`/widgets/<tag>.js`) held in flight,
    once the page the runtime draws has painted in its fonts, and return what releases
    the held requests. The runtime draws the whole body: delivery sends it inside a
    template, which paints nothing (`revision_delivery.wrap_source_template`)."""
    held = []
    # Playwright marks its handler with an attribute, which a bound builtin can't take.
    page.route("**/widgets/*.js*", lambda route: held.append(route))
    page.goto(address, wait_until="commit")
    # A visible node can precede the render-blocking stylesheet.
    page.wait_for_function("""() => performance.getEntriesByType('paint')
        .some(entry => entry.name === 'first-contentful-paint')""")
    page.evaluate("() => document.fonts.ready")

    def release() -> None:
        for route in held:
            route.abort()

    return release


def logged_errors(directory: Path) -> list[str]:
    """The errors the runtime logged to the page served from `directory`
    (`reportPageError`), which an arm reports where its browser's console is out of
    reach."""
    return [
        event["text"] for event in read_events(directory) if event["kind"] == "error"
    ]
