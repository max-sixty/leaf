"""The open thread between its card and the floating panel, as its passage stops showing
and shows again: where it is drawn, and what the user in it keeps hold of."""

import re

import pytest
from playwright.sync_api import expect
from render_harness import (
    PANEL,
    leaf_page,
    margins_laid_out,
    open_page,
    panel_field,
    resized,
    scroll_settled,
    sending,
)

from browser.margin import _comment_on
from leaf.log import event_log
from leaf.source.render_probes import rendered
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed

FOLDED_PAGE = leaf_page(
    "a passage in a section that folds",
    """
  <details id="fold" open><summary>Sailings</summary>
    <p id="folded-words">Winter sailings leave when the captain says so.</p>
  </details>
  <div style="height: 2400px"></div>
  <p>The end of the page.</p>""",
)
CARD = ".lf-margin-preview"


def _folds(page, *, folded):
    """A script of the page's folds or opens the section the passage stands in."""
    page.locator("#fold").evaluate("(fold, open) => { fold.open = open }", not folded)
    margins_laid_out(page)
    rendered(page)


def _card(browser, serve):
    page = open_page(browser, serve(FOLDED_PAGE, events=[_comment_on("folded-words")]))
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="folded-words"] .lf-margin-marker').click()
    expect(page.locator(f"{CARD} leaf-text")).to_be_focused()
    return page


def _tab_to(page, control):
    """Tab back from where the user stands until `control` holds focus."""
    for _ in range(20):
        page.keyboard.press("Shift+Tab")
        if control.evaluate("node => node.matches(':focus')"):
            return
    raise AssertionError("Tab never reached the control")


@pytest.mark.parametrize("scrolled", [False, True], ids=["in-view", "scrolled-away"])
def test_a_passage_showing_again_leaves_the_reply_being_typed_in_the_panel(
    browser, serve, scrolled
):
    """A user typing in the panel's reply goes on typing there as the thread's passage
    shows again: neither the page nor the box moves, wherever they have scrolled. The
    thread stays there as they leave the panel, and Show on page takes it back to its
    card, words and all."""
    page = _card(browser, serve)
    page.keyboard.type("Ask ")
    _folds(page, folded=True)
    field = panel_field(page)
    expect(field).to_be_focused()
    if scrolled:
        page.mouse.move(400, 400)
        page.mouse.wheel(0, 1800)
        page.wait_for_function("scrollY > 1500")
        scroll_settled(page)
    page.keyboard.type("the ")

    _folds(page, folded=False)
    stood = page.evaluate("scrollY")
    page.keyboard.type("captain")
    rendered(page)
    assert page.evaluate("scrollY") == stood
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Ask the captain")

    if scrolled:
        return
    # Through Send and the Leaf icon, and out.
    for _ in range(3):
        page.keyboard.press("Tab")
    expect(page.locator(PANEL).locator(":focus")).to_have_count(0)
    rendered(page)
    expect(page.locator(PANEL_THREAD)).to_be_visible()
    expect(page.locator(CARD)).to_be_hidden()
    page.locator(PANEL).get_by_role("button", name="Show on page").click()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    expect(page.locator(f"{CARD} leaf-text")).to_have_js_property(
        "value", "Ask the captain"
    )


@pytest.mark.parametrize("control", ["Resolve", "Close"])
def test_a_passage_showing_again_leaves_the_user_on_the_panel_s_control(
    browser, serve, control
):
    """A user on one of the panel's controls for the thread stays on it as the passage
    shows again, so the next Enter does what the control says."""
    page = _card(browser, serve)
    _folds(page, folded=True)
    expect(panel_field(page)).to_be_focused()
    press = page.locator(PANEL).get_by_role("button", name=re.compile(f"^{control}"))
    _tab_to(page, press)
    _folds(page, folded=False)
    expect(press).to_be_focused()
    if control == "Resolve":
        with sending(page, "the resolution"):
            page.keyboard.press("Enter")
        assert event_log.read_events(serve.page_dir)[-1]["kind"] == "resolve"
        return
    page.keyboard.press("Enter")
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    expect(page.locator(CARD)).to_be_hidden()


@pytest.mark.parametrize("control", ["Resolve", "Close"])
def test_a_passage_hiding_keeps_the_user_on_the_card_s_control(browser, serve, control):
    """A user on one of the card's controls stands on the panel's own for the same act
    once the passage stops showing and the thread moves there."""
    page = _card(browser, serve)
    _tab_to(
        page,
        page.locator(CARD).get_by_role("button", name=re.compile(f"^{control}")),
    )
    _folds(page, folded=True)
    expect(page.locator(CARD)).to_be_hidden()
    expect(
        page.locator(PANEL).get_by_role("button", name=re.compile(f"^{control}"))
    ).to_be_focused()


@pytest.mark.parametrize(
    "route, lands", [("marker", "leaf-text"), ("Show on page", ".lf-page-thread")]
)
def test_a_press_brings_the_thread_the_user_is_in_from_the_panel_to_its_card(
    browser, serve, route, lands
):
    """Once its passage shows, the thread in the panel offers Show on page again, and
    that press opens its card with the user on it, and the marker's with the caret in its
    reply, as at any other time."""
    page = _card(browser, serve)
    _folds(page, folded=True)
    expect(panel_field(page)).to_be_focused()
    on_page = page.locator(PANEL).get_by_role("button", name="Show on page")
    expect(on_page).to_have_count(0)
    _folds(page, folded=False)
    expect(on_page).to_be_visible()
    (
        page.locator('[data-lf-margin-for="folded-words"] .lf-margin-marker')
        if route == "marker"
        else on_page
    ).click()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    expect(page.locator(CARD).locator(lands)).to_be_focused()
