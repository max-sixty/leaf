"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.drafts import (
    choose_comment_target,
)
from browser.drafts.test_comment_targets import _draft_attachment_boxes
from in_page import keyboard
from playwright.sync_api import expect
from render_harness import (
    LONG_PAGE,
    before_landing_frame,
    open_page,
    resized,
    scroll_settled,
    write,
)

from leaf.source.render_probes import rendered
from leaf_dev.browser import slow_cpu


@pytest.mark.shifts_unsurveyed
@pytest.mark.parametrize(
    ("existing_reply", "resume_before_scroll"),
    [("", True), ("", False), ("This thread already holds a reply.", False)],
)
def test_comment_follows_a_thread_current_location_instead_of_an_earlier_draft(
    browser, serve, existing_reply, resume_before_scroll
):
    """A chrome thread is a destination; an earlier draft stays with its own passage.

    Resume returns its words and caret before Comment answers the current thread, and
    Comment there opens the thread's own reply draft.
    """
    page = open_page(browser, serve(LONG_PAGE, anchored=[("p41", "Paragraph 41.")]))
    # A window too narrow for the box beside the column, so it stands under its
    # passage and rides with it through every scroll (comment-placement.js).
    resized(page, 880, 900)
    if not resume_before_scroll:
        # Slow the browser to expose Resume interrupting the trip under way.
        slow_cpu(page, 6)
    thread = page.locator(".lf-margin-preview .lf-page-thread")
    if existing_reply:
        page.keyboard.press("t")
        page.keyboard.press("c")
        write(thread.locator("leaf-text"), existing_reply)
        page.keyboard.press("Escape")
    words = "These words belong to my earlier unfinished comment."
    choose_comment_target(page, "#p3")
    expect(page.locator(".lf-response-control")).to_have_attribute(
        "aria-label", re.compile("Paragraph 3")
    )
    write(page.locator(".lf-response-control"), words)
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    rendered(page)
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "data-lf-placement", re.compile("^bottom")
    )
    earlier = page.locator(".lf-response-control")
    earlier.evaluate("node => {window.earlierEditor = node;}")
    before_field, before_target = _draft_attachment_boxes(earlier, "#p3")
    page.keyboard.press("Shift+Tab")
    if resume_before_scroll:
        # Resume runs before the trip's first frame, while both destinations still
        # look readable. The real landing runs, so a Resume that does not cancel it
        # loses them.
        keyboard.lend_to_window(page)
        before_landing_frame(
            page,
            """() => {
              window.earlyResumeBoxes = ['#p3', '.lf-response-control'].map(selector =>
                document.querySelector(selector).getBoundingClientRect().toJSON());
              queueMicrotask(() => window.__lfAsk('writing.resume'));
            }""",
        )
    # The thread walk's first stop is the comment kept at Paragraph 3, so walking back
    # from it wraps to the thread in one trip.
    page.keyboard.press("Shift+t")
    if resume_before_scroll:
        page.wait_for_function("window.earlyResumeBoxes !== undefined")
        boxes = page.evaluate("earlyResumeBoxes")
        height = page.viewport_size["height"]
        assert all(0 <= box["top"] < box["bottom"] <= height for box in boxes)
    else:
        expect(thread).to_be_focused()
        expect(page.locator("#p3")).not_to_be_in_viewport()
        expect(earlier).not_to_be_in_viewport()
    expect(earlier).to_have_js_property("value", words)
    expect(earlier).to_have_attribute("aria-label", re.compile("Paragraph 3"))
    if not resume_before_scroll:
        after_field, after_target = _draft_attachment_boxes(earlier, "#p3")
        for axis in ("x", "y"):
            assert after_field[axis] - before_field[axis] == pytest.approx(
                after_target[axis] - before_target[axis], abs=2
            )
        page.keyboard.press("g")
        page.keyboard.press("i")
    expect(earlier).to_be_focused()
    scroll_settled(page)
    expect(earlier).to_be_in_viewport()
    expect(page.locator("#p3")).to_be_in_viewport()
    expect(earlier).to_have_js_property("value", words)
    expect(earlier).to_have_js_property("selectionStart", 1)
    expect(earlier).to_have_js_property("selectionEnd", 1)
    assert earlier.evaluate("node => node === window.earlierEditor")
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Shift+t")
    expect(thread).to_be_focused()
    expect(page.locator("#p3")).not_to_be_in_viewport()
    expect(earlier).not_to_be_in_viewport()
    # Comment in the thread opens the thread's own reply draft, and the earlier words
    # stay with Paragraph 3, where Resume writing still leads.
    page.keyboard.press("c")
    reply = thread.locator("leaf-text")
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", existing_reply)
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(earlier).to_be_focused()
    expect(earlier).to_have_js_property("value", words)
    expect(earlier).to_have_attribute("aria-label", re.compile("Paragraph 3"))
