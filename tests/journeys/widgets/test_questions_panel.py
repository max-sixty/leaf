"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.widgets.test_questions_panel import (
    WALKED_PAGE,
    ask_in_thread,
    on_card,
    open_questions,
)
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_harness import (
    holding,
    open_page,
    panel_settled,
    resized,
    sending,
    show_done,
    told,
)

from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("late", ["drawing", "arrival"])
def test_a_done_card_s_late_fit_leaves_the_card_the_reader_scrolled_to(
    browser, serve, late
):
    """A card opened under Done is fitted into the list's view again once a message
    draws, while opening it is still the reader's latest act. A message that draws
    after the reader has scrolled to another card leaves that card where it stood
    rather than scrolling the list back to the Done card: the Done card's own, which
    finishes late as one whose diff waits on its renderer does, or a question
    arriving above the screen."""
    url = serve(WALKED_PAGE)
    page = open_page(browser, url)
    resized(page, 1000, 560)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "text": "Ship this change?\n\n"
            '<lf-options id="ship"><lf-option id="ship-yes">Yes</lf-option>'
            '<lf-option id="ship-no">No</lf-option></lf-options>\n\n'
            '<lf-diff id="review" source="review-patch"></lf-diff>',
        },
    )
    # The message binds the diff's source, so its data is set after it.
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n"
        "@@ -1 +1 @@\n-old\n+new\n",
    )
    told(page)
    open_questions(page)
    done = on_card(page, "widget:ship")
    with sending(page, "the pick"):
        done.locator("#ship-yes").click()
    expect(done.locator(".lf-fp-said")).to_contain_text("Answered")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)

    # A fresh document loads the diff's renderer when the Done card opens and
    # mounts its message, held until the reader has moved on so it draws late.
    renderer = []
    page.route("**/vendor/pierre-diffs.esm.js", lambda route: renderer.append(route))
    page.reload(wait_until="load")
    wait_until_ready(page)
    view = open_questions(page)
    show_done(page)
    done.locator(".lf-fp-work-line").click()
    expect(done).to_have_attribute("data-lf-open", "")
    holding(page, renderer, 1, "the renderer")
    if late == "arrival":
        renderer[0].continue_()
        wait_until_ready(page)
        rendered(page)

    read = on_card(page, "widget:pick-4")
    box = view.bounding_box()
    page.mouse.move(box["x"] + 100, box["y"] + 110)
    distance = round(read.bounding_box()["y"] - box["y"] - 115)
    target = view.evaluate("view => view.scrollTop") + distance
    page.mouse.wheel(0, distance)
    page.wait_for_function(
        """target => Math.abs(document.querySelector(
          '.lf-fp-view[data-lf-route="work-list"]').scrollTop - target) < 2""",
        arg=target,
    )
    before = read.bounding_box()
    if late == "drawing":
        renderer[0].continue_()
    else:
        ask_in_thread(serve.page_dir, "title", "Can you check the title?")
        told(page)
    wait_until_ready(page)
    rendered(page)
    after = read.bounding_box()
    assert after["y"] == pytest.approx(before["y"], abs=1), (before, after)
