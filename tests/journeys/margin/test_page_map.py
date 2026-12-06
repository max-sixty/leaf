"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.margin import ACTION_ON_OBLIGATION, COMMENT_ON_OBLIGATION
from playwright.sync_api import expect
from render_cases_interaction import OBLIGATION_PAGE
from render_harness import open_page, preview_parts, resized

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_margin_entry_says_where_it_stands_only_while_focus_is_on_it(browser, serve):
    """Which location of how many, and how far down, is how a user listening places the
    margin entry they land on. Painted, the same words read as progress toward
    something, which is not what they say, so they belong to the accessible name alone,
    and only to the name of the entry focus is on: they change for every entry whenever
    one joins or the page grows, and renaming every entry would cost each such change a
    read of every entry's target."""
    subject = (
        "Which jobs should we start before the first frost reaches the garden, "
        "while keeping the bird bath available and leaving enough time to replace "
        "the mounts before the next storm arrives?"
    )
    source = OBLIGATION_PAGE.replace("Which jobs are worth starting?", subject)
    page = open_page(
        browser, serve(source, events=[ACTION_ON_OBLIGATION, COMMENT_ON_OBLIGATION])
    )
    resized(page, 1440, 900)
    entries = page.locator(".lf-margin-entry")
    # What each entry the margin shows says when pointed at; one folded into another's
    # overflow shows nothing to point at.
    buttons = [
        {
            "name": entries.nth(index).get_attribute("aria-label"),
            "word": " ".join(preview_parts(entries.nth(index)))
            if entries.nth(index).is_visible()
            else "",
        }
        for index in range(entries.count())
    ]
    place = r"\d+ of \d+|percent down"
    for button in buttons:
        assert not re.search(place, button["name"] or ""), button
        assert not re.search(place, button["word"]), button
    markers = page.locator(".lf-margin-marker:visible")
    assert markers.count() > 1, "the margin has no pair of markers to walk"
    markers.first.focus()
    page.keyboard.press("Home")
    said = []
    for _ in range(markers.count()):
        said.append(page.locator(":focus").get_attribute("aria-label"))
        page.keyboard.press("ArrowDown")
    assert all(re.search(r"\d+ of \d+, \d+ percent down", name) for name in said), said
    named = next(name for name in said if "Which jobs" in name)
    assert named.index("percent down") < named.index("Which jobs"), named
    # Focus leaving the entry takes where it stands out of its name again.
    left = page.locator(":focus").evaluate(
        "node => node.closest('[data-lf-margin-for]').dataset.lfMarginFor"
    )
    page.locator("main h1").click()
    marker = page.locator(f'[data-lf-margin-for="{left}"] > .lf-margin-marker')
    expect(marker).not_to_be_focused()
    assert not re.search(place, marker.get_attribute("aria-label")), left
    # So does focus moving from the entry straight to another control.
    marker.focus()
    expect(marker).to_have_attribute("aria-label", re.compile(place))
    page.keyboard.press("Tab")
    expect(marker).not_to_be_focused()
    expect(page.locator(":focus")).not_to_have_count(0)
    expect(marker).not_to_have_attribute("aria-label", re.compile(place))
    page.locator("main h1").click()
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    expect(page.locator(".lf-page-map-group h3", has_text=subject)).to_have_count(1)
