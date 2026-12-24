"""The open thread between its card and the floating panel, as its passage stops showing
and shows again: where it is drawn, and what the user in it keeps hold of."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    PANEL,
    hold_routes,
    holding,
    leaf_page,
    margins_laid_out,
    open_page,
    panel_field,
    resized,
    scroll_settled,
    sending,
    stamp_page,
    told,
)

from browser.margin import _comment_on
from browser.threads import open_panel_thread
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


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("act", ["wheel", "Tab", "c"])
def test_input_during_show_on_page_costs_the_landing_and_not_the_user_s_place(
    engine, request, serve, act
):
    """A wheel, Tab or a letter before the card stands ends Show on page's landing. The
    thread still leaves the panel for its card, and the user goes on in the card: in its
    reply where the letter took them to the panel's, else on the thread. The page stays
    where they scrolled it."""
    url = serve(FOLDED_PAGE, events=[_comment_on("folded-words")])
    (root,) = [
        event["id"]
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    context = request.getfixturevalue(engine).new_context(
        viewport={"width": 1440, "height": 900}
    )
    with hold_routes(context, "**/vendor/floating-ui.esm.js") as held:
        page = open_page(None, url, context=context, upgraded=False)
        holding(page, held, 1, "the positioning module")
        open_panel_thread(page, root)
        page.locator(PANEL).get_by_role("button", name="Show on page").click()
        expect(page.locator(CARD)).not_to_have_attribute("hidden", "")
        if act == "wheel":
            page.mouse.move(400, 400)
            page.mouse.wheel(0, 120)
            page.wait_for_function("scrollY === 120")
        else:
            page.keyboard.press(act)
        held.pop(0).continue_()
        expect(page.locator(PANEL_THREAD)).to_have_count(0)
        lands = "leaf-text" if act == "c" else ".lf-page-thread"
        expect(page.locator(f"{CARD} {lands}")).to_be_focused()
        rendered(page)
        assert page.evaluate("scrollY") == (120 if act == "wheel" else 0)


def _rewriting(browser, serve):
    """A user in the editor of their message in a card, and a call that saves a version
    without the paragraph its thread is about."""
    paragraph = '<p id="starts">The builder starts on the tenth.</p>'
    source = leaf_page(
        "a paragraph that goes", f"<p>Before.</p>{paragraph}<p>After.</p>"
    )
    url = live_url(serve(source, events=[_comment_on("starts", "Ten from when?")]))
    page = open_page(browser, url)
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="starts"] .lf-margin-marker').click()
    page.locator(f"{CARD} .lf-msg-text").dblclick()
    expect(page.locator(f"{CARD} .lf-msg-editor leaf-text")).to_be_focused()
    page.keyboard.press("End")

    def paragraph_goes():
        stamp_page(serve.page_dir, source.replace(paragraph, ""), "The builder goes")
        told(page)

    return page, paragraph_goes


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("words", ["Ten from when?", "Ten from when, though?"])
def test_a_version_without_the_passage_leaves_the_user_in_the_message_they_edit(
    engine, request, serve, words
):
    """A user rewriting a message of theirs in a card goes on typing at the same caret as
    a version takes the paragraph away and the thread moves to the panel, whether or not
    they had changed a word, and Enter saves the edit."""
    page, paragraph_goes = _rewriting(request.getfixturevalue(engine), serve)
    if words != "Ten from when?":
        page.keyboard.press("Backspace")
        page.keyboard.type(", though?")
    page.keyboard.press("ArrowLeft")

    paragraph_goes()
    editor = page.locator(f"{PANEL_THREAD} .lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.type(" exactly")
    said = f"{words[:-1]} exactly?"
    expect(editor).to_have_js_property("value", said)
    with sending(page, "the edit"):
        page.keyboard.press("Enter")
    saved = event_log.read_events(serve.page_dir)[-1]
    assert (saved["kind"], saved["text"]) == ("edit", said)


@pytest.mark.parametrize("control", ["Save", "Discard"])
def test_a_version_without_the_passage_leaves_the_user_on_the_edit_s_control(
    browser, serve, control
):
    """A user on Save or Discard of an edit they have changed stays on it as the thread
    moves to the panel, with their words in the editor beside it, and never passes
    through that editor, which would raise a phone's keyboard."""
    page, paragraph_goes = _rewriting(browser, serve)
    page.keyboard.type(" The fifth?")
    name = re.compile(f"^{control}")
    _tab_to(page, page.locator(CARD).get_by_role("button", name=name))
    page.evaluate(
        """() => {
          window.entered = 0;
          document.addEventListener('focusin', (event) => {
            if (event.target.localName === 'leaf-text') window.entered += 1;
          }, true);
        }"""
    )

    paragraph_goes()
    panel = page.locator(PANEL_THREAD)
    expect(panel.get_by_role("button", name=name)).to_be_focused()
    expect(panel.locator(".lf-msg-editor leaf-text")).to_have_js_property(
        "value", "Ten from when? The fifth?"
    )
    assert page.evaluate("window.entered") == 0
