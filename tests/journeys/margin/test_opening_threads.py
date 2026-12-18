"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.margin import (
    ACTION_ON_QUESTION,
    COMMENT_ON_QUESTION,
    WORDS_RIGHT,
    leave_card,
)
from in_page import walk_words
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE
from render_harness import open_page, resized, sending, told, write

from leaf_dev.browser import text_field

pytestmark = pytest.mark.shifts_unsurveyed


def test_the_margin_groups_meanings_at_one_destination_without_moving_the_page(
    browser, serve
):
    """One location groups its thread and engaged handoff without moving the page. Only
    a press opens its card: walking the Page Map never inserts an unrequested thread into
    the Tab order.

    The location is the bracket's group, where its single question's receipt stands
    (records/questions/place.js). The group opens without its heading, since a group
    opening with one carries its comments on its own Comment button rather than a
    margin row."""
    source = QUESTION_PAGE.replace(
        '<h2 id="bracket-decision-h">Which bracket should we use?</h2>', ""
    )
    comment = {**COMMENT_ON_QUESTION, "anchor": {"element": "bracket-decision"}}
    page = open_page(
        browser,
        serve(source, events=[ACTION_ON_QUESTION, comment]),
    )
    resized(page, 1440, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    expect(marker).to_have_count(1)
    expect(marker.locator(".lf-badge-count")).to_have_count(0)
    expect(marker).to_have_attribute("aria-label", re.compile(r"^Thread, "))
    expect(marker).to_have_attribute("title", re.compile(r"^Thread, "))
    more = marker.locator("xpath=..").locator(":scope > .lf-margin-more")
    expect(more).to_be_hidden()
    claim = marker.locator("xpath=..").evaluate(
        """item => {
          const needed = item.getBoundingClientRect().width;
          const probe = document.createElement('i');
          probe.style.cssText =
            'position:fixed;visibility:hidden;height:0;padding:0;border:0;width:var(--lf-rail)';
          document.querySelector('main').append(probe);
          const rail = probe.getBoundingClientRect().width;
          probe.remove();
          return {needed, rail};
        }"""
    )
    assert claim["rail"] >= claim["needed"] - 0.5, claim

    before = page.evaluate("() => document.scrollingElement.scrollTop")
    preview = page.locator(".lf-margin-preview")
    marker.focus()
    expect(preview).to_be_hidden()
    toggle = page.locator(".lf-fp-leaf")
    toggle.focus()
    expect(toggle).to_be_focused()
    expect(preview).to_be_hidden()
    expect(page.locator("#bracket-decision")).not_to_have_attribute(
        "data-lf-traced", ""
    )

    marker.hover()
    expect(preview).to_be_hidden()
    marker.focus()
    expect(preview).to_be_hidden()

    marker.click()
    expect(marker).to_have_attribute("aria-expanded", "true")
    expect(preview).to_be_visible()
    # The thread the user now stands in marks its element; no trace doubles it.
    expect(page.locator('[data-lf-mark~="here"]')).to_have_id("bracket-decision")
    expect(page.locator("#bracket-decision")).not_to_have_attribute(
        "data-lf-traced", ""
    )
    preview_box = preview.bounding_box()
    assert preview_box["x"] >= page.evaluate(WORDS_RIGHT) + 7.5
    assert preview_box["x"] >= 0
    assert preview_box["x"] + preview_box["width"] <= page.evaluate("innerWidth")
    assert page.evaluate("() => document.scrollingElement.scrollTop") == before
    expect(page.locator(".lf-margin-thread")).to_have_count(1)
    expect(preview).not_to_contain_text("options · choose")
    close = preview.get_by_role("button", name="Close thread card", exact=True)
    resolve = preview.get_by_role("button", name="Resolve thread", exact=True)
    expect(close.locator('svg[data-lf-icon="cross"]')).to_have_count(1)
    expect(resolve.locator('svg[data-lf-icon="check"]')).to_have_count(1)
    expect(close).to_have_text("")
    expect(resolve).to_have_text("")
    reply = text_field(preview, name="Reply", exact=True)
    expect(reply).to_be_visible()
    geometry = preview.evaluate(
        """preview => {
          const thread = preview.querySelector('.lf-page-thread');
          // The controls stand on the head line, above the transcript.
          const metaRow = thread.querySelector(':scope > .lf-thread-view > .lf-thread-line > .lf-margin-thread-controls');
          const close = preview.querySelector('.lf-margin-preview-close');
          const resolve = thread.querySelector('.lf-resolve');
          const mr = metaRow.getBoundingClientRect();
          const cr = close.getBoundingClientRect();
          const rr = resolve.getBoundingClientRect();
          return {
            metaRow: {top: mr.top, bottom: mr.bottom},
            close: {top: cr.top, left: cr.left, bottom: cr.bottom},
            closeBorderColor: getComputedStyle(close).borderTopColor,
            resolveBorder: getComputedStyle(resolve, '::before').borderTopWidth,
            resolve: {top: rr.top, right: rr.right, bottom: rr.bottom},
          };
        }"""
    )
    assert geometry["closeBorderColor"] == "rgba(0, 0, 0, 0)"
    assert float(geometry["resolveBorder"][:-2]) == 0
    assert geometry["resolve"]["top"] == pytest.approx(geometry["close"]["top"], abs=1)
    assert geometry["resolve"]["bottom"] == pytest.approx(
        geometry["close"]["bottom"], abs=1
    )
    assert geometry["resolve"]["right"] <= geometry["close"]["left"] - 3, geometry
    # The card opens on the row containing Dismiss and Resolve.
    assert geometry["metaRow"]["top"] <= geometry["close"]["top"]
    assert geometry["metaRow"]["bottom"] >= geometry["close"]["bottom"]
    reply.click()
    expect(reply).to_be_focused()
    page.locator("h1").click()
    expect(preview).to_be_hidden()
    # A click opens the thread in its reply (records/thread/focus.js).
    marker.click()
    expect(reply).to_be_visible()
    expect(reply).to_be_focused()
    write(reply, "Keep this draft visible.")
    page.locator(".lf-margin-preview-close").click()
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    expect(marker).to_be_focused()
    page.keyboard.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    expect(preview.locator("leaf-text")).to_be_visible()
    expect(preview.locator("leaf-text")).to_have_js_property(
        "value", "Keep this draft visible."
    )
    for activation in ("keyboard", "pointer"):
        write(reply, "Keep this draft visible.")
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "resolve",
                "author": "agent",
                "agent": "Codex",
                "thread": preview.locator(".lf-page-thread").get_attribute(
                    "data-lf-thread"
                ),
            },
        )
        told(page)
        # Editing keeps the reply drawn, so only the control changes, with no
        # changed room to hold behind a news notice. Both routes return to the draft.
        # The check drawn done names who resolved it before Reopen.
        reopen = preview.get_by_role("button", name=re.compile(r"· Reopen$"))
        if activation == "keyboard":
            reopen.focus()
        with sending(page, "reopen the thread beside its kept draft"):
            if activation == "keyboard":
                page.keyboard.press("Enter")
            else:
                reopen.click()
        expect(reply).to_be_focused()
        expect(reply).to_have_js_property("value", "Keep this draft visible.")
    write(preview.locator("leaf-text"), "")
    page.locator(".lf-margin-preview-close").click()
    page.keyboard.press("Enter")
    expect(preview.locator("leaf-text")).to_be_visible()
    # The card is anchored to a target and hoisted into the chrome, so it lets the
    # user go beside that target rather than onto the marker it hung from, which a `t`
    # from the page would never have stood them on.
    leave_card(page)
    # The walk is over the markers the viewport holds and never scrolls to reach one,
    # which is what this case is named for. So it starts at the first of them and steps
    # down, against the count the walk itself publishes, rather than pressing from
    # wherever the card left the user: from the last marker on screen the press
    # clamps, and a case pressing from there would read that clamp as a walk that had
    # failed to move.
    # Home is the margin's own key, so the user has to be in the margin to press it —
    # the card handed them back to the page, which is not.
    marker.focus()
    # Opening the card and walking its markers are separate scroll guarantees.
    # Editing the reply between them can move the document to reveal its caret.
    before_walk = page.evaluate("() => document.scrollingElement.scrollTop")
    page.keyboard.press("Home")
    assert page.evaluate("() => document.scrollingElement.scrollTop") == before_walk
    first = page.locator(":focus").get_attribute("aria-label")
    page.keyboard.press("ArrowDown")
    expect(page.locator(":focus")).not_to_have_attribute("aria-label", first)
    # The walk is over the markers in view, so it declares no walk for the panel to say.
    assert walk_words.position(page) is None
    assert page.evaluate("() => document.scrollingElement.scrollTop") == before_walk
    assert page.evaluate("() => document.activeElement.matches('.lf-margin-marker')")
    assert page.locator(":focus").get_attribute("aria-label") != first

    options = marker.locator("xpath=..").locator(":scope > .lf-margin-options")
    expect(options).to_be_visible()
    # The move's delivery status, whatever its stage has reached: the pickup grace can
    # run out during this journey, turning "Sent" to "Waiting for delivery".
    status = options.get_by_role("status")
    expect(status).to_be_visible()
    expect(preview).to_be_hidden()
    status.click()
    expect(options).to_be_visible()
    expect(preview).to_be_hidden()
