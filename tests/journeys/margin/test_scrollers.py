"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.margin import PANE_PIN_PAGE, _comment_on
from in_page import margin_scrollers
from playwright.sync_api import expect
from render_cases_layout import MARK
from render_harness import (
    leaf_page,
    margins_laid_out,
    open_page,
    pane_scroll_behavior,
    resized,
)

from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed


WIDENED_TABLE_PAGE = leaf_page(
    "a widened table",
    "<h1>Seats</h1><p>A paragraph at the measure, long enough to fill the column it "
    "stands in from one edge to the other.</p>"
    '<table id="grid" data-width="wide"><thead><tr><th></th><th>Caret elsewhere</th>'
    "<th>Caret in the field</th></tr></thead><tbody>"
    + "<tr><th>No view open</th><td>The field's placeholder says it, in place of the "
    "agent's status, for as long as the walk stands there.</td><td>The line over the "
    "field says it. It takes its own room in the panel, so it covers nothing.</td></tr>"
    * 3
    + '<tr><th>Command</th><td colspan="2"><pre id="command"><code>uv run pytest '
    "tests/journeys/margin/test_scrollers.py</code></pre></td></tr></tbody></table>"
    + "<p>Prose after the table, so the page scrolls.</p>"
    * 40,
)


def _outline_and_copy_stand_on(page, hovered, outlined):
    """The outline Alt raises over `hovered` is drawn by `outlined`, so it moves with
    that box through its transforms, and the Copy of the `#command` code block, which
    CSS anchors alone, stands inside the block's top-right corner."""
    hovered.hover()
    page.keyboard.down("Alt")
    target = page.locator(outlined)
    expect(target).to_have_attribute("data-lf-aimed", "")
    mark = target.evaluate(MARK)
    page.keyboard.up("Alt")
    assert mark and mark["style"] == "solid", mark
    code = page.locator("#command").bounding_box()
    page.mouse.move(code["x"] + 5, code["y"] + code["height"] / 2)
    copy = page.locator(".lf-code-copy")
    expect(copy).to_have_css("opacity", "1")
    corner = copy.bounding_box()
    inset = code["x"] + code["width"] - corner["x"] - corner["width"]
    assert 0 <= inset <= 8, (corner, code)
    assert 0 <= corner["y"] - code["y"] <= 8, (corner, code)


@pytest.mark.parametrize("engine", ["firefox_browser", "webkit_browser"])
def test_rows_follow_a_pane_and_a_shadow_scroller_in_every_engine(
    request, serve, engine
):
    """Firefox and WebKit carry rows on the same anchors as Chrome: a pin in a pane,
    whose lane is a frame anchored to the pane's scroller, and a row whose target
    scrolls inside a widget's shadow tree, anchored through the part the document
    names it by. Both keep their offset from their targets through those scrolls."""
    browser = request.getfixturevalue(engine)
    page = open_page(browser, serve(PANE_PIN_PAGE, events=[_comment_on("pane-top")]))
    resized(page, 1280, 720)
    pane_scroll_behavior(page, page.locator("#pin-pane"), "bounded")
    margin_scrollers.offer_deep_in_pane(page)
    margins_laid_out(page)
    before = margin_scrollers.pane_and_deep(page)
    assert before["shown"], before
    page.evaluate("""() => {
      document.querySelector('#pin-pane > div').scrollTop = 40;
      window.__deep.inner.scrollTop = 20;
    }""")
    rendered(page)
    after = margin_scrollers.pane_and_deep(page)
    assert after["shown"], after
    assert after["pane"] == pytest.approx(before["pane"], abs=1), (before, after)
    assert after["deep"] == pytest.approx(before["deep"], abs=1), (before, after)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_marks_stand_on_a_widened_table_in_every_engine(request, serve, engine):
    """A table granted room is translated into place (layouts.css), and Firefox leaves
    an anchor's transforms out of `anchor()`, so every box anchored in one would stand
    the translation away from what it marked: at 1728px a comment's pin on a header
    over the column beside it, and the Alt outline left of the table. In each
    engine the pin stands on the header it marks and keeps that place through a
    scroll, the outline Alt raises after the scroll stands on the table, and a code
    block's Copy, which CSS anchors alone, stands inside the block's top-right
    corner."""
    browser = request.getfixturevalue(engine)
    comment = _comment_on("grid", quote="Caret in the field")
    page = open_page(browser, serve(WIDENED_TABLE_PAGE, events=[comment]))
    resized(page, 1728, 999)
    margins_laid_out(page)
    reading = """() => {
      const box = (el) => el.getBoundingClientRect();
      const pin = box(document.querySelector('.lf-margin-cluster'));
      const header = box(document.querySelectorAll('#grid thead th')[2]);
      return {pin: [pin.left - header.left, pin.top - header.top],
              header: [header.left, header.right, header.top]};
    }"""
    before = page.evaluate(reading)
    left, right, _ = before["header"]
    assert 0 <= before["pin"][0] <= right - left, before
    page.evaluate("() => document.scrollingElement.scrollBy(0, 120)")
    margins_laid_out(page)
    after = page.evaluate(reading)
    assert after["header"][2] == pytest.approx(before["header"][2] - 120, abs=1), after
    assert after["pin"] == pytest.approx(before["pin"], abs=1), (before, after)
    _outline_and_copy_stand_on(page, page.locator("#grid thead th").nth(2), "#grid")
