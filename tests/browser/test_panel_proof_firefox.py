"""Prototype scaffolding for the floating panel's feasibility proof (Effect UI 1c in
notes/effect-ui-transition.md), not for landing: the panel tests that depend on where
the panel hears a press, run in Firefox.

The suite's `browser` fixture is Chromium, and these tests take it, so this module
collects them again with `browser` lent from Firefox. The field's ring test reads each
ring through Chromium's DevTools protocol (`leaf_dev/rings.py`), so in Firefox a reading
of the screenshot's pixels stands in for it (`test_the_field_s_ring_pixels_...`)."""

import io

import pytest
from PIL import Image
from playwright.sync_api import expect
from render_harness import rendered

from browser.test_render_floating_panel import (  # noqa: F401
    LONG_PAGE,
    field,
    floating,
    test_a_double_click_on_the_way_back_goes_back_once,
    test_a_fold_pressed_in_a_thread_s_view_stays_under_the_press,
    test_a_press_inside_the_field_s_ring_keeps_its_words_focused,
    test_a_refused_resolve_takes_next_thread_from_under_the_pointer,
    test_an_answer_the_user_waits_for_grows_the_view_after_a_press_on_its_words,
    test_closing_a_fold_keeps_its_press_and_the_head_in_place,
    test_next_unread_into_a_closed_summary_stays_under_the_press,
    test_resolve_opens_the_next_thread_as_tall_as_it_holds,
)
from browser.threads.test_rewrites import (  # noqa: F401
    test_a_double_click_on_a_message_s_copy_is_the_control_s,
)


@pytest.fixture
def browser(firefox_browser):
    return firefox_browser


# The field's box, and the ring its `::after` draws: a 2px outline whose negative offset
# puts it in the band just inside the box's edge.
RING_BAND = """(box) => {
  const ring = getComputedStyle(box, '::after');
  const at = box.getBoundingClientRect();
  const style = getComputedStyle(box);
  const corners = ['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight'];
  return {x: at.x, y: at.y, w: at.width, h: at.height, color: ring.outlineColor,
    style: ring.outlineStyle, width: ring.outlineWidth, offset: ring.outlineOffset,
    radius: Math.max(...corners.map((c) => parseFloat(style[`border${c}Radius`]) || 0))};
}"""


def ring_misses(page):
    """Points along the middle of the ring's band, clear of the rounded corners, whose
    pixels don't wear the ring's colour, as when the field's paper covers the ring."""
    band = page.locator(".lf-fp-row > .lf-fp-field").evaluate(RING_BAND)
    assert band["style"] == "solid" and band["width"] == "2px", band
    shot = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
    scale = shot.width / page.viewport_size["width"]
    channels = band["color"][band["color"].index("(") + 1 : -1].split(",")[:3]
    want = tuple(int(channel) for channel in channels)
    x, y, w, h = band["x"], band["y"], band["w"], band["h"]
    middle = -float(band["offset"].removesuffix("px")) - 1
    clear = band["radius"] + 2
    points = [
        point
        for i in range(int(clear), int(w - clear), 2)
        for point in ((x + i, y + middle), (x + i, y + h - middle))
    ] + [
        point
        for j in range(int(clear), int(h - clear), 2)
        for point in ((x + middle, y + j), (x + w - middle, y + j))
    ]
    misses = []
    for px, py in points:
        got = shot.getpixel((int(px * scale), int(py * scale)))
        assert isinstance(got, tuple)
        if max(abs(a - b) for a, b in zip(got[:3], want, strict=True)) > 40:
            misses.append(((round(px), round(py)), got))
    return misses


def test_the_field_s_ring_pixels_stand_over_what_covers_its_words(browser, serve):
    """`test_the_field_s_ring_stands_over_what_covers_its_words`, reading the ring from
    the screenshot: Send shown over words that run under its corner, under a resting
    pointer, and an error about the field leave the ring whole."""
    page = floating(browser, serve(LONG_PAGE))
    page.locator("body").focus()
    page.keyboard.press("c")
    expect(field(page)).to_be_focused()
    for word in ("the words run on toward the corner where Send stands " * 4).split():
        page.keyboard.insert_text(f"{word} ")
        rendered(page)
        if field(page).evaluate("(node) => node.matches(':state(corner-taken)')"):
            break
    else:
        raise AssertionError("the words never reached Send's corner")
    send = page.locator(".lf-fp-field .lf-compose-submit").bounding_box()
    assert send is not None
    page.mouse.move(send["x"] + send["width"] / 2, send["y"] + send["height"] / 2)
    expect(page.locator(".lf-fp-field .lf-compose-field")).to_have_attribute(
        "data-lf-send-armed", ""
    )
    rendered(page)
    assert not (misses := ring_misses(page)), misses[:10]

    field(page).evaluate(
        "async (box) => (await window.__lfCheckApi())"
        ".raiseError('That writing place is unavailable',"
        " {subject: box.closest('[data-lf-draft]').dataset.lfDraft})"
    )
    expect(page.locator(".lf-fp-field .lf-compose-error")).to_be_visible()
    rendered(page)
    assert not (misses := ring_misses(page)), misses[:10]
