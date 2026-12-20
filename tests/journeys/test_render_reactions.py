"""Reactions: one-press emoji on a passage, an item, or a reply."""

import re

import pytest
from browser.test_render_reactions import hint_code, painted, select_paragraph
from in_page import focus
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE
from render_cases_layout import MARK
from render_cases_navigation import (
    TARGETS_PAGE,
)
from render_harness import open_page, sending, told

from leaf.log import event_log as events_model

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_target_hint_opens_comment_and_a_reaction_leaves_only_its_thread_marker(
    browser, serve
):
    """Keyboard target choosing opens Comment. Choosing a reaction puts an
    element anchor in the log, which opens a thread whose marker stands in the
    element's margin. The returned focus rings the element until focus leaves; the
    reaction itself leaves only its thread's marker, with no wash or persistent
    contour."""
    page = open_page(browser, serve(TARGETS_PAGE))
    page.keyboard.type(hint_code(page, "#prose", 3))
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_be_visible()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(bar.locator(".lf-response-control")).to_be_focused()
    page.keyboard.press("Tab")
    reaction = bar.locator('.lf-react[data-lf-emoji="🎯"]')
    reaction.focus()
    expect(reaction).to_be_focused()
    with sending(page, "the 🎯 reaction"):
        page.keyboard.press("Space")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["emoji"] == "🎯" and sent["anchor"] == {"element": "prose"}
    shown = painted(page, ["prose"])
    assert shown["washed"] == "", shown
    expect(page.locator("#prose")).to_be_focused()
    prose = page.locator("#prose")
    expect(prose).to_have_attribute("data-lf-mark", re.compile(r"\bfocus\b"))
    ring = prose.evaluate(MARK)
    assert (
        ring
        and ring["style"] == "solid"
        and ring["width"] == 2
        and not ring["brackets"]
    ), ring
    assert shown["projected"] == 1, shown
    focus.release_focus(page)
    expect(page.locator("[data-lf-mark]")).to_have_count(0)
    assert painted(page, ["prose"])["washed"] == ""


def test_an_open_picker_shows_a_reaction_another_tab_puts_on(browser, serve):
    """The picker's chips say what a press does while it stays open. A reaction another
    tab puts on the same words shows pressed as it arrives, so a press here takes it
    back, as the chip says."""
    url = serve(PANEL_PAGE)
    here, there = open_page(browser, url), open_page(browser, url)
    thumbs = []
    for page in (here, there):
        select_paragraph(page, "#how-store")
        bar = page.locator(".lf-anchored-comment-box")
        expect(bar).to_be_visible()
        focus.release_focus(page)
        page.keyboard.press("e")
        thumb = bar.locator('.lf-react[data-lf-emoji="👍"]')
        expect(thumb).to_have_attribute("aria-pressed", "false")
        thumbs.append(thumb)
    with sending(there, "the other tab's reaction"):
        thumbs[1].click()
    sent = events_model.read_events(serve.page_dir)[-1]
    assert sent["kind"] == "comment" and sent["emoji"] == "👍", sent
    told(here)
    expect(thumbs[0]).to_have_attribute("aria-pressed", "true")
