"""Tests scheduled by the measured cost of their boundary."""

import re
from datetime import datetime, timedelta

import pytest
from browser.threads import open_panel_thread
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE
from render_harness import open_page

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_thread_in_the_panel_says_how_long_ago_as_time_passes(browser, serve):
    """A message the panel's view draws says how long ago it was said within the hour,
    and says it again as the clock moves on, as a card's does: each message's time reads
    its own moment's words (records/thread/transcript.js, `SaidTime`)."""
    url = serve(PANEL_PAGE)
    # Said half a minute ago, so its words change within the minute. The page reads the
    # server's clock, so only real time moves them.
    at = datetime.now().astimezone() - timedelta(seconds=30)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Is the retry bounded?",
            "ts": at.isoformat(),
            "anchor": {"section": "lede"},
        },
    )["id"]
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    said = view.locator(".lf-msg-head > .lf-msg-meta > time").first
    expect(said).to_have_text(re.compile(r"^(just now|\d+m ago)$"))
    # Once the moment is a minute old, the clock's next tick says so, with nothing else
    # moving. The time draws its new words as its own component renders, after the tick.
    page.wait_for_function(
        "(minute) => Date.now() > minute", arg=(at.timestamp() + 46) * 1000
    )
    page.evaluate(
        """async () => {
          const { onClockTick } = await window.__lfCheckApi();
          await new Promise((heard) => {
            const stop = onClockTick(() => {
              stop();
              heard();
            });
          });
        }"""
    )
    expect(said).to_have_text(re.compile(r"^\d+m ago$"))
