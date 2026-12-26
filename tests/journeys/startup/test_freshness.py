"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from interact_support import append_carried_log_record
from leaf_support import claim_page
from playwright.sync_api import expect
from render_harness import (
    LONG_PAGE,
    TICK_MS,
    expect_preview_words,
    open_page,
    open_threads,
    panel_field,
    ran_its_clock,
    refuse,
    told,
)

pytestmark = pytest.mark.shifts_unsurveyed

OFFLINE = re.compile(r"^(Not up to date|Page offline)")

COUNT_ASKS = """
window.__lfAsked = {state: 0};
const nativeFetch = window.fetch.bind(window);
window.fetch = (...args) => {
  const url = String(args[0] instanceof Request ? args[0].url : args[0]);
  if (url.includes("api/state")) window.__lfAsked.state += 1;
  return nativeFetch(...args);
};
"""


def test_a_page_whose_read_failed_asks_again_on_its_own(browser, serve):
    """A wake-up the page could not act on is not lost. The news says when the
    page has moved, waking state once per changed reading, so a read that failed — refused here, a
    dropped request in the world — is asked again on the page's own tick, the
    spacing a failed exchange has. Without that a page would sit under
    an offline status until something else happened to it."""
    url = serve(LONG_PAGE)
    claim_page(serve.page_dir)
    page = open_page(browser, url, init_script=COUNT_ASKS)
    open_threads(page)
    page.route("**/api/state*", refuse)
    with page.expect_event(
        "requestfailed", predicate=lambda request: "/api/state" in request.url
    ):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Missed."},
        )
    expect(panel_field(page)).to_have_attribute("placeholder", OFFLINE)
    # A failed answer does not turn into a stream of expensive state reads: over two
    # rounds of its clock the page asks at most once for each round, by the page's own
    # time, and once more for a round under way.
    asked, began = page.evaluate("[window.__lfAsked.state, performance.now()]")
    for _ in range(2):
        ran_its_clock(page)
    reads, ended = page.evaluate("[window.__lfAsked.state, performance.now()]")
    assert reads - asked <= (ended - began) // TICK_MS + 1
    page.unroute("**/api/state*")
    told(page)
    notice = page.locator(".lf-fp-joined .lf-thread-news")
    expect_preview_words(notice, "1 new thread")
    notice.click()
    expect(page.locator(".lf-fp-thread", has_text="Missed.")).to_have_count(1)
    expect(panel_field(page)).not_to_have_attribute("placeholder", OFFLINE)
