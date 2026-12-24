"""Everyday browser contracts for shared chrome."""

import time
from types import SimpleNamespace

import pytest
from render_harness import (
    _until,
    clean_browser,
    consume_browser_errors,
    watched,
)

from leaf.base.findings import Finding
from leaf.pages.render_check.scheme import console_finding
from leaf.source.render_probes import SERVED_TIMEOUT_MS


class _ProblemPage:
    url = "https://leaf.test/example"
    context = SimpleNamespace(
        browser=SimpleNamespace(browser_type=SimpleNamespace(name="chromium"))
    )

    def add_init_script(self, **_):
        pass

    def expose_binding(self, *_):
        pass

    def on(self, *_):
        pass


def said(text):
    """A console error saying `text`, as the browser fixture records one."""
    return Finding("console-error", values={"text": text, "url": ""})


def test_browser_health_rejects_an_unconsumed_problem():
    """A forgotten per-test assertion cannot turn a browser fault green."""

    with (
        pytest.raises(
            AssertionError,
            match=r"https://leaf\.test/example: unexpected browser fault",
        ),
        clean_browser(),
    ):
        watched(_ProblemPage()).append(said("unexpected browser fault"))


def test_consuming_browser_problems_accounts_for_every_entry():
    """Naming one expected fault cannot consume an unrelated one."""

    with clean_browser():
        page = _ProblemPage()
        watched(page).extend([said("expected fault"), said("unrelated fault")])
        with pytest.raises(AssertionError, match="unrelated fault"):
            consume_browser_errors(page, "expected fault")


def test_console_finding_drops_pre_27_3_webkit_interactive_widget_error():
    """Pre-27.3 WebKit's error for Leaf's default interactive-widget key is ignored,
    while other unrecognized viewport keys still report as console errors."""
    location = {"url": ""}
    known = SimpleNamespace(
        type="error",
        text='Viewport argument key "interactive-widget" not recognized and ignored.',
        location=location,
    )
    other = SimpleNamespace(
        type="error",
        text='Viewport argument key "bogus" not recognized and ignored.',
        location=location,
    )
    assert console_finding(known) is None
    assert console_finding(other) == said(other.text)


def test_console_finding_leaves_firefox_s_own_code_to_the_browser():
    """A warning Firefox files under its own code, as Playwright's driver forcing layout
    early, is no finding of the page's; the same warning filed under the page is."""
    text = '[JavaScript Warning: "Layout was forced before the page was fully loaded.'
    browser_s = SimpleNamespace(
        type="warning",
        text=text,
        location={"url": "chrome://juggler/content/content/main.js"},
    )
    page_s = SimpleNamespace(
        type="warning", text=text, location={"url": "http://127.0.0.1:1/"}
    )
    assert console_finding(browser_s) is None
    assert console_finding(page_s) == Finding(
        "console-warning", values={"text": text, "url": "http://127.0.0.1:1/"}
    )


def test_a_traffic_wait_stops_when_repaints_outlive_its_deadline(monkeypatch):
    """A page that repaints its ledger forever cannot keep a false fact alive forever."""

    class BusyPage:
        reads = 0

        def evaluate(self, _script):
            self.reads += 1
            return {"painted": f"paint {self.reads}", "words": f"sends={self.reads}"}

        def wait_for_function(self, *_args, **_kwargs):
            raise AssertionError("the expired wait listened for another paint")

    page = BusyPage()
    expired = SERVED_TIMEOUT_MS / 1000 + 1
    times = iter((0, expired, expired, expired))
    monkeypatch.setattr(time, "monotonic", lambda: next(times))

    with pytest.raises(AssertionError, match="never reached a false fact"):
        _until(page, lambda _traffic: False, "reached a false fact")
