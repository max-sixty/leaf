"""The floating panel's views over the page: what they cover, a document replaced under
an open view, separate scrolling, and where selection stops."""

import pytest
from render_harness import (
    LONG_PAGE,
    open_page,
    open_threads,
    panel_settled,
    resized,
)

pytestmark = pytest.mark.shifts_unsurveyed


# The box in an open view that scrolls what it holds, or null where it holds all of it.
VIEW_SCROLLER = """() => {
  const view = document.querySelector('.lf-fp-view');
  return [view, ...view.querySelectorAll('*')].find((node) =>
    node.scrollHeight > node.clientHeight + 1
      && ['auto', 'scroll'].includes(getComputedStyle(node).overflowY)) ?? null;
}"""


def test_a_wheel_over_an_open_view_scrolls_the_view_and_not_the_page(browser, serve):
    """On a phone the open view stands over most of the page; a wheel over its list moves
    the list and never the page behind it, and once the view is put away the wheel is
    the page's again."""
    page = open_page(browser, serve(LONG_PAGE, comments=30))
    resized(page, 400, 600)

    # A reading position first, so surviving the view is observable.
    page.mouse.move(120, 200)
    page.mouse.wheel(0, 600)
    page.wait_for_function("() => document.scrollingElement.scrollTop > 0")
    before = page.evaluate("() => document.scrollingElement.scrollTop")

    open_threads(page)
    page.evaluate("() => { window.lfViewScroller = (" + VIEW_SCROLLER + ")(); }")
    assert page.evaluate("() => Boolean(window.lfViewScroller)"), (
        "the open view holds every thread, so nothing is proved"
    )
    row = page.locator(".lf-fp-thread").nth(2).bounding_box()
    page.mouse.move(row["x"] + row["width"] / 2, row["y"] + row["height"] / 2)
    page.mouse.wheel(0, 200)
    page.wait_for_function("() => window.lfViewScroller.scrollTop > 0")
    assert page.evaluate("() => document.scrollingElement.scrollTop") == before, (
        "the page scrolled behind the open view"
    )

    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    page.mouse.move(120, 200)
    page.mouse.wheel(0, 200)
    page.wait_for_function(f"() => document.scrollingElement.scrollTop > {before}")
