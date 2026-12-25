"""Tests scheduled by the measured cost of their boundary."""

import pytest
from playwright.sync_api import expect
from render_harness import leaf_page, open_page

pytestmark = pytest.mark.shifts_unsurveyed


def trace(page, points):
    """Drag one stroke through viewport `points`, each at its nearest whole pixel."""
    first, *rest = [(round(x), round(y)) for x, y in points]
    page.mouse.move(*first)
    page.mouse.down()
    for point in rest:
        page.mouse.move(*point, steps=6)
    page.mouse.up()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_drawing_preview_contains_theme_colored_svg_strokes_inside_a_sample(
    browser, serve, scheme
):
    source = leaf_page(
        "sample drawing context",
        '<h1 id="title">Practice</h1><lf-sample id="practice" window>'
        '<template id="practice-page" data-sample><h1>Field report</h1>'
        '<figure id="routes"><svg class="lf-drawing" viewBox="0 0 600 170">'
        '<path d="M30 80 Q150 0 285 80 T570 80" fill="none" '
        'stroke="var(--lf-accent)" stroke-width="8" />'
        '<path d="M30 140 L280 140 L570 80" fill="none" '
        'stroke="var(--lf-muted)" stroke-width="4" />'
        '<text x="320" y="155">Meadow route</text></svg>'
        "<figcaption>Two routes</figcaption></figure></template></lf-sample>",
    )
    page = open_page(browser, serve(source), color_scheme=scheme)
    sample = page.frame_locator("#practice iframe")
    svg = sample.locator("#routes svg")
    svg.scroll_into_view_if_needed()
    box = svg.bounding_box()
    points = [
        (box["x"] + box["width"] * x / 600, box["y"] + box["height"] * y / 170)
        for x, y in (
            (357, 90),
            (376, 82),
            (399, 83),
            (418, 98),
            (421, 119),
            (402, 132),
            (379, 130),
            (361, 116),
            (357, 90),
        )
    ]
    page.mouse.click(*points[0])
    page.keyboard.press("w")
    expect(sample.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    trace(page, points)
    preview = sample.locator(".lf-compose-drawing canvas")
    expect(preview).to_have_attribute("data-lf-drawing-context", "ready")
    # The colour as the browser paints it: a stepped token computes to `oklab()`, whose
    # numbers are no channels.
    color = (
        svg.locator("path")
        .nth(1)
        .evaluate(
            """el => {
              const context = document.createElement('canvas').getContext('2d');
              context.fillStyle = getComputedStyle(el).stroke;
              context.fillRect(0, 0, 1, 1);
              return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
            }"""
        )
    )
    matching = preview.evaluate(
        """(canvas, color) => {
          const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
          let matching = 0;
          for (let at=0; at<pixels.length; at+=4)
            if (color.every((channel,index) => Math.abs(channel-pixels[at+index])<=2)) matching++;
          return matching;
        }""",
        color,
    )
    assert matching > 40, (
        "the sample preview must contain the muted route beneath the accent-colored ink"
    )
