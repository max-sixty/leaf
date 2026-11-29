"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.startup import _hold_startup
from browser.startup.test_keys import SLOW_REPLAY_PAGE, STORED_KEYS
from playwright.sync_api import expect
from render_harness import holding, watched

from leaf.source.render_checks import wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


def test_held_keys_still_to_run_go_when_the_user_steps_back(browser, serve):
    """Keys the user typed while the page started run one at a time once Leaf takes
    them. A step Back the user takes meanwhile leaves the entry they typed them at, so
    the keys still to run go, rather than run at the entry the step reached."""
    url = serve(SLOW_REPLAY_PAGE)
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    page.goto(url)
    wait_until_ready(page)
    page.wait_for_function("navigation.transition === null")
    page.evaluate("location.hash = '#said'")
    page.wait_for_url(re.compile("#said$"))
    page.wait_for_function("navigation.transition === null")
    held, release = _hold_startup(page, "module")
    with page.expect_navigation(wait_until="commit"):
        page.evaluate("setTimeout(() => location.reload())")
    holding(page, held, 1, "the runtime module")
    expect(page.locator("#said")).to_be_attached()
    for key in ["c", "h", "e", "l", "l", "o"]:
        page.keyboard.press(key)
    expect(page.locator(".lf-held-key")).to_have_count(6)
    release()
    page.wait_for_function("window.slowFrames === true")
    page.go_back(wait_until="commit")
    assert page.evaluate(STORED_KEYS) is None
    expect(page.locator(".lf-held-key")).to_have_count(0)
