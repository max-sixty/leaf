"""One anchored response picker preserves the anchored comment box across every seat and input route."""

import pytest
from in_page import render_floating_panel
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE
from render_cases_navigation import pending_text
from render_harness import (
    leaf_page,
    open_page,
    panel_field,
    rendered,
    selection_field,
    write,
)

from browser.test_render_reactions import select_paragraph
from leaf.records import page_data as page_data_model


@pytest.mark.parametrize("touch,width", [(False, 1280), (True, 390)])
@pytest.mark.parametrize(
    "seat,reactions",
    [("floating", True), ("panel", True), ("inline", True), ("inline", False)],
)
def test_response_picker_keeps_the_comment_in_place(
    browser, serve, touch, width, seat, reactions
):
    context = browser.new_context(
        has_touch=touch, viewport={"width": width, "height": 900}
    )
    if seat in {"floating", "panel"}:
        source = (
            PANEL_PAGE.replace("<body>", '<body data-annotations="page">', 1)
            if seat == "panel"
            else PANEL_PAGE
        )
        page = open_page(browser, serve(source), context=context)
        select_paragraph(page, "#how-cap")
        if touch:
            selection_field(page).tap()
        elif seat == "panel":
            selection_field(page).click()
    else:
        layer = None if reactions else {"$reactions": {"emoji": []}}
        url = serve(
            leaf_page(
                "Review",
                '<h1>Review</h1><lf-diff id="patch" source="patch-data"></lf-diff>',
            ),
            layer_registry=layer,
        )
        page_data_model.cmd_data_set(
            serve.page_dir,
            "patch-data",
            "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
            "@@ -1 +1 @@\n-old\n+new\n",
        )
        page = open_page(
            browser,
            url,
            context=context,
        )
        control = page.locator("#patch .lf-diff-line-comment").first
        control.tap() if touch else control.click()
    bar = page.locator(".lf-anchored-comment-box")
    field = bar.locator(".lf-response-control")
    trigger = bar.get_by_role("button", name="Other responses", exact=True)
    # The empty field holds the ⋯ in its corner, and the draft's first word takes it
    # away without widening the field.
    if reactions:
        expect(trigger).to_be_visible()
        empty = field.bounding_box()
        corner = trigger.bounding_box()
        assert empty["x"] < corner["x"], (empty, corner)
        assert corner["x"] + corner["width"] <= empty["x"] + empty["width"], (
            empty,
            corner,
        )
    else:
        expect(trigger).to_be_hidden()
    write(field, "Keep this draft")
    before = field.bounding_box()
    expect(trigger).to_be_hidden()
    if reactions:
        assert abs(before["width"] - empty["width"]) <= 1, (empty, before)
    expect(bar.locator(".lf-compose-field button:visible")).to_have_count(1)
    expect(bar.locator(".lf-compose-submit")).to_be_visible()
    field.press("Tab")
    if not reactions:
        expect(bar.locator(".lf-response-options")).to_be_hidden()
        expect(field).to_have_js_property("value", "Keep this draft")
        return
    rendered(page)
    expect(bar.locator(".lf-response-options")).to_be_visible()
    expect(field).to_have_js_property("value", "Keep this draft")
    after = field.bounding_box()
    assert abs(after["width"] - before["width"]) <= 1, (before, after)
    assert abs(after["y"] - before["y"]) <= 1, (before, after)
    assert abs(after["height"] - before["height"]) <= 1, (before, after)
    if seat == "floating":
        expect(bar.get_by_role("button", name="Suggest", exact=True)).to_be_visible()
    expect(bar.get_by_role("button", name="👍", exact=True)).to_be_visible()
    page.keyboard.press("Escape")
    expect(bar.locator(".lf-response-options")).to_be_hidden()
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Keep this draft")
    write(field, "")
    trigger.tap() if touch else trigger.click()
    expect(bar.locator(".lf-response-options")).to_be_visible()
    picker = bar.locator(".lf-response-options").bounding_box()
    assert picker["x"] >= 0 and picker["x"] + picker["width"] <= width, picker
    # The options stand just over the field, or just under it where the box floats under
    # the words it is about, as on a phone, so they never cover those words. They are set
    # against the field, since an inline bar's comment box draws no box of its own.
    box = field.bounding_box()
    if seat == "floating" and touch:
        words = page.locator("#how-cap").bounding_box()
        assert words["y"] + words["height"] <= box["y"], (words, box)
        gap = picker["y"] - (box["y"] + box["height"])
    else:
        gap = box["y"] - (picker["y"] + picker["height"])
    assert -1 <= gap <= 12, (picker, box)
    assert picker["x"] < box["x"] + box["width"], (picker, box)
    assert picker["x"] + picker["width"] > box["x"], (picker, box)
    trigger.tap() if touch else trigger.click()
    expect(bar.locator(".lf-response-options")).to_be_hidden()
    expect(field).to_have_js_property("value", "")


# What Safari on iOS 27 tells a page of a tap made after it held back an earlier finger's
# release: a pointer that isn't primary, no release of its own until the next finger lands,
# and a selection already let go when the click comes.
HELD_RELEASE = """(() => {
  const touch = (event) => event.pointerType === "touch";
  let late = null;
  const hold = (event) => {
    if (!touch(event) || !event.isTrusted) return;
    event.stopImmediatePropagation();
    const [target] = event.composedPath();
    late = () => target.dispatchEvent(new PointerEvent(event.type, event));
  };
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, hold, true);
  addEventListener("touchend", (event) => event.stopImmediatePropagation(), true);
  addEventListener("pointerdown", (event) => {
    if (!touch(event) || !(window.__held || late)) return;
    Object.defineProperty(event, "isPrimary", { value: false });
    late?.();
    late = null;
  }, true);
  // A finger dragging a selection's handle sends the page no mouse event either.
  for (const type of ["mousedown", "mouseup", "click"])
    addEventListener(type, (event) => {
      if (window.__dragging) event.stopImmediatePropagation();
    }, true);
  addEventListener("mouseup", () => getSelection().removeAllRanges(), true);
})()"""


def test_words_a_finger_selects_are_offered_before_it_lifts(iphone, serve):
    """The panel's field offers the words selected while a finger is down, as it drags a
    selection's handle, and goes on offering them if the browser never says it lifted."""
    page = open_page(
        None,
        serve(leaf_page("Harbour", '<p id="passage">The ferry leaves at noon.</p>')),
        context=iphone,
        init_script=HELD_RELEASE,
    )
    page.evaluate("window.__dragging = true")
    page.locator("#passage").tap()
    page.evaluate("""() => {
      const words = document.querySelector("#passage").firstChild;
      getSelection().setBaseAndExtent(words, 4, words, 16);
    }""")
    expect(selection_field(page)).to_have_attribute(
        "placeholder", "Comment on “ferry leaves”"
    )


def test_words_a_finger_selects_are_offered_over_a_standing_error(iphone, serve):
    """An error the panel's field says gives way to the words a finger selects, which it
    can comment on nowhere else, and waits under the Leaf icon's dot until they are let
    go."""
    page = open_page(
        None,
        serve(leaf_page("Harbour", '<p id="passage">The ferry leaves at noon.</p>')),
        context=iphone,
    )

    def select_ferry():
        page.evaluate("""() => {
          const words = document.querySelector("#passage").firstChild;
          getSelection().setBaseAndExtent(words, 4, words, 16);
        }""")
        expect(selection_field(page)).to_have_attribute(
            "placeholder", "Comment on “ferry leaves”"
        )

    dot = page.locator(".lf-fp-leaf .lf-fp-error-dot")
    render_floating_panel.raise_error(page, "Unable to copy draft", False)
    expect(panel_field(page)).to_have_attribute("placeholder", "Unable to copy draft")

    select_ferry()
    expect(dot).to_be_visible()
    page.evaluate("getSelection().removeAllRanges()")
    expect(panel_field(page)).to_have_attribute("placeholder", "Unable to copy draft")
    expect(dot).to_be_hidden()

    select_ferry()
    selection_field(page).tap()
    expect(
        page.locator(".lf-anchored-comment-box .lf-response-control")
    ).to_be_focused()
    assert pending_text(page) == "ferry leaves"


def test_a_tap_comments_on_the_offered_words_without_the_fingers_release(iphone, serve):
    """The words the panel's field quotes as a finger lands on it are the ones the tap
    comments on, whether or not the browser says the finger lifted."""
    page = open_page(
        None,
        serve(leaf_page("Harbour", '<p id="passage">The ferry leaves at noon.</p>')),
        context=iphone,
        init_script=HELD_RELEASE,
    )
    page.evaluate("""() => {
      const words = document.querySelector("#passage").firstChild;
      getSelection().setBaseAndExtent(words, 4, words, 16);
    }""")
    expect(selection_field(page)).to_be_visible()
    page.evaluate("window.__held = true")
    selection_field(page).tap()
    expect(
        page.locator(".lf-anchored-comment-box .lf-response-control")
    ).to_be_focused()
    assert pending_text(page) == "ferry leaves"


def test_a_tap_whose_release_comes_late_keeps_the_box_it_opened(iphone, serve):
    """The release a browser held back past the tap's click, delivered as the next finger
    lands, leaves the comment box that click opened, and the words typed in it."""
    page = open_page(
        None,
        serve(leaf_page("Harbour", '<p id="passage">The ferry leaves at noon.</p>')),
        context=iphone,
        init_script=HELD_RELEASE,
    )
    page.evaluate("""() => {
      const words = document.querySelector("#passage").firstChild;
      getSelection().setBaseAndExtent(words, 4, words, 16);
    }""")
    selection_field(page).tap()
    field = page.locator(".lf-anchored-comment-box .lf-response-control")
    expect(field).to_be_focused()
    page.keyboard.type("Which pier?")
    field.tap()
    rendered(page)
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Which pier?")


def test_a_press_let_go_off_the_field_leaves_no_words_for_a_later_click(browser, serve):
    """A click no press began, as an assistive tool sends, comments on no words that an
    unfinished press on the panel's field once quoted."""
    page = open_page(
        browser,
        serve(
            PANEL_PAGE.replace("<body>", '<body data-annotations="page">', 1),
        ),
    )
    select_paragraph(page, "#how-cap")
    expect(selection_field(page)).to_be_visible()
    rendered(page)
    selection_field(page).hover()
    page.mouse.down()
    page.locator("#how-cap").hover()
    page.mouse.up()
    page.evaluate("getSelection().removeAllRanges()")
    expect(selection_field(page)).to_be_hidden()
    panel_field(page).evaluate("(field) => field.click()")
    rendered(page)
    expect(page.locator(".lf-anchored-comment-box .lf-response-control")).to_be_hidden()
