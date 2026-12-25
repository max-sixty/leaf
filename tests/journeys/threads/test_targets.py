"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.threads import CHANGE_PAGE, REPLY_CHANGE, open_panel_thread, seed_reply
from render_harness import any_owner_entry, leaf_page, open_page, resized

pytestmark = pytest.mark.shifts_unsurveyed

REPLY_TRAVEL_PAGE = leaf_page(
    "travel",
    "<h1 id='tv-h'>Session store</h1>"
    + "".join(
        f"<p id='tv-p{n}'>Paragraph {n}. "
        + "Words enough to wrap the column. " * 8
        + "</p>"
        for n in range(40)
    ),
)


def test_a_control_in_a_reply_holds_the_page_s_control_shape(browser, serve):
    """A change sent in a reply keeps the canonical circular control.

    A reply is upgraded inside a closed comment panel, where its box is zero, and its
    controls, measured there, would collapse. The control's circle is fixed,
    so it is the same shape in the reply as on the page.

    The page's own change is the geometry reference."""
    reply_url = serve(REPLY_TRAVEL_PAGE)
    seed_reply(serve.page_dir, REPLY_CHANGE, "tv-msg-sug")
    page = open_page(browser, reply_url)
    resized(page, 1280, 900)
    open_panel_thread(page, "tv-decisioned")
    geometries = (
        "() => [...document.querySelectorAll("
        f"'.lf-margin-entry{any_owner_entry('suggestion')}')]"
        ".map((b) => { const s = getComputedStyle(b); "
        "return [s.width, s.height, s.borderRadius]; })"
    )
    in_reply = page.evaluate(geometries)
    assert in_reply and all(shape == ["32px", "32px", "6px"] for shape in in_reply), (
        f"a control in a reply lost the margin entry face: {in_reply}"
    )
    page.close()

    # The same controls on the page, whose numbers these have to be.
    page = open_page(browser, serve(CHANGE_PAGE))
    resized(page, 1280, 900)
    on_page = page.evaluate(geometries)
    assert in_reply == on_page, (
        f"the same control measures {in_reply} in a reply and {on_page} on the page"
    )
