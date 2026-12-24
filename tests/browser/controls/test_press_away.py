"""A press away from a surface puts it away: one begun and completed outside it, as the
platform judges its own light dismissal (dom/press.js, `onPressAway`). Every surface that
goes on a press elsewhere is held to that one press, so a drag between it and the page
leaves it standing, a finger's tap away and a mouse's click away both put it away, a
finger scrolling the page does not, and Escape, its keyboard route, puts it away too."""

from datetime import UTC, datetime

from in_page import drafts_reply_sessions
from interact_support import append_event
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE
from render_harness import (
    LONG_PAGE,
    open_page,
    panel_settled,
    stored_draft_text,
    told,
    write,
)

from browser.drafts.test_reply_sessions import open_reply
from browser.margin.test_pins import FOLDING_PAGE
from leaf.log import event_log as events_model
from leaf_dev.browser import devtools, open_questions

PHONE = {
    "viewport": {"width": 390, "height": 844},
    "has_touch": True,
    "is_mobile": True,
}


def centre(locator):
    box = locator.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def tap(page, at):
    """A finger's tap, which a mouse-driven page hears as a touch press, where the
    browser's touch emulation would also make the pointer coarse."""
    cdp = devtools(page)
    x, y = at
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]},
    )
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    cdp.detach()


def swipe(page, start, end):
    """A finger dragging the page, which the browser takes for a scroll and cancels. By
    the times its touches carry it rests a second before it lifts, so the page stops
    where the finger left it however fast the runner sends them."""
    cdp = devtools(page)
    began = datetime.now(UTC).timestamp()

    def touch(kind, after, *points):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": kind,
                "touchPoints": [{"x": x, "y": y} for x, y in points],
                "timestamp": began + after,
            },
        )

    touch("touchStart", 0, start)
    for step in range(1, 9):
        at = [a + (b - a) * step / 8 for a, b in zip(start, end, strict=True)]
        touch("touchMove", step / 50, at)
    touch("touchEnd", 1.2)
    cdp.detach()


def drag(page, start, end):
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*end, steps=8)
    page.mouse.up()


def test_a_press_away_puts_the_panel_s_view_away(browser, serve):
    page = open_page(browser, serve(PANEL_PAGE))
    outside = centre(page.locator("h1"))
    open_questions(page)
    panel_settled(page, view="work-list")
    view = page.locator(".lf-fp-view")
    # A drag that ends in the view, as a selection overshooting into it does, began on
    # the page but did not end there.
    drag(page, outside, centre(view))
    panel_settled(page, view="work-list")
    drag(page, centre(view), outside)
    panel_settled(page, view="work-list")
    swipe(page, outside, (outside[0], outside[1] + 200))
    panel_settled(page, view="work-list")
    tap(page, outside)
    panel_settled(page, open=False)
    open_questions(page)
    panel_settled(page, view="work-list")
    page.mouse.click(*outside)
    panel_settled(page, open=False)
    open_questions(page)
    panel_settled(page, view="work-list")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)


def test_a_press_away_folds_a_pin_s_unfolded_actions(browser, serve):
    page = open_page(browser, serve(FOLDING_PAGE), context=browser.new_context(**PHONE))
    row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]')
    toggle = row.locator(".lf-margin-more")
    accept = row.locator("[data-lf-margin-entry-key=accept]")
    outside = centre(page.locator("h1"))
    toggle.tap()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    # A press on the page takes focus out of the pin, which folds it as leaving it by
    # any route does, so only a drag out of it can show the press alone.
    drag(page, centre(accept), outside)
    expect(toggle).to_have_attribute("aria-expanded", "true")
    tap(page, outside)
    expect(toggle).to_have_attribute("aria-expanded", "false")
    toggle.tap()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    page.mouse.click(*outside)
    expect(toggle).to_have_attribute("aria-expanded", "false")
    # Arriving by Tab unfolds the pin onto Accept.
    for _ in range(40):
        page.keyboard.press("Tab")
        if row.evaluate("row => row.contains(document.activeElement)"):
            break
    expect(accept).to_be_focused()
    page.keyboard.press("Escape")
    expect(toggle).to_have_attribute("aria-expanded", "false")


def test_a_press_away_ends_a_reply_s_composition(browser, serve):
    url = serve(LONG_PAGE, anchored=[("p3", "Paragraph 3.")])
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    page = open_page(browser, url)
    _, field = open_reply(page, "margin", root)
    write(field, "A reply still being written.")
    # A resolved thread draws its reply box only while the reply's composition lasts.
    append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    expect(field).to_be_visible()
    # The passage the card is about keeps the card, so a press there is away from the
    # reply alone.
    passage = page.locator("#p3")
    drag(page, centre(field), centre(passage))
    expect(field).to_be_visible()
    tap(page, centre(passage))
    # The press ends the reply's composition. The resolved thread still stands while it
    # holds the unsent words, so its card stays beside the passage until a press away
    # from the card puts it away.
    assert not drafts_reply_sessions.reply_editing(page, root)
    expect(field).not_to_be_focused()
    expect(field).to_have_js_property("value", "A reply still being written.")
    tap(page, centre(page.locator("#p4")))
    expect(field).not_to_be_visible()
    assert stored_draft_text(page, f"reply:{root}") == "A reply still being written."
