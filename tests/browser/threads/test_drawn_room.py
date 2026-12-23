"""A drawing in a thread that is shorter beside a scrollbar comes to rest, in a margin
card and in the panel."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_harness import leaf_page, open_page, resized

from browser.threads import (
    THREAD_BARS_TAKE_ROOM,
    append_agent_reply,
    open_panel_thread,
)
from leaf.source.render_probes import rendered

# The test sizes the scroller itself, which moves what stands in it.
pytestmark = pytest.mark.shifts_unsurveyed

DIAGRAM = """<lf-diagram id="drawn">
<pre>
flowchart TD
  a[Read every page] --&gt; b[Compare it with the last]
  a --&gt; c[Say which pages differ]
</pre>
</lf-diagram>"""
SAMPLE = """<lf-sample id="drawn" label="a picture"><template id="picture" data-sample>
  <h1>Picture</h1>
  <svg viewBox="0 0 2 1" style="display: block; width: 100%; height: auto">
    <rect width="2" height="1" fill="tan"></rect></svg>
</template></lf-sample>"""
PICTURE = """<img id="drawn" alt="A tan field" width="2000" height="1000"
  src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 1'%3E%3C/svg%3E">"""


@pytest.mark.parametrize("place", ["card", "panel"])
@pytest.mark.parametrize(
    "drawing", [DIAGRAM, SAMPLE, PICTURE], ids=["diagram", "sample", "picture"]
)
def test_a_drawing_a_scrollbar_would_shorten_comes_to_rest(
    scrollbar_browser, serve, drawing, place
):
    """A picture is shorter in any narrower room, in a sample or out of one, and a diagram once it is too
    wide for its room and closes up. At a height between the drawing's two, it would
    overflow without the scrollbar and fit beside it."""
    url = serve(leaf_page("Room", '<h1>Room</h1><p id="work">The work.</p>'))
    root = panel_comment(serve.page_dir, "Draw it.", {"element": "work"})
    append_agent_reply(serve.page_dir, root, "Here.", drawing)
    page = open_page(scrollbar_browser, url, init_script=THREAD_BARS_TAKE_ROOM)
    resized(page, 1440, 900)
    if place == "card":
        page.locator('[data-lf-margin-for="work"] .lf-margin-marker').click()
        thread = page.locator(".lf-margin-preview .lf-thread-transcript")
    else:
        open_panel_thread(page, root)
        thread = page.locator('.lf-fp-view[data-lf-route="thread"]')
    iframe = thread.locator("lf-sample iframe")
    expect(
        thread.locator("lf-diagram svg, lf-sample iframe, img#drawn")
    ).to_be_visible()
    if iframe.count():
        # The first height a sample's document reports waits for a reader who has
        # looked away from it by then.
        expect(iframe).to_have_attribute("style", re.compile("height"))
    width = "auto"

    def height_in(style):
        """The height of what the thread holds, drawn in the room `style` leaves it."""
        thread.evaluate(
            "(box, style) => { box.style.cssText = style; }",
            f"box-sizing: border-box; max-height: none; width: {width}; {style}",
        )
        rendered(page)
        if iframe.count():
            # In Chromium a frame scrolled out of view hears of no change to its width.
            iframe.scroll_into_view_if_needed()
            frame = iframe.element_handle().content_frame()
            # The sample's document may run in a process of its own, and hear of its
            # width later.
            frame.wait_for_function(
                "width => innerWidth === width",
                arg=iframe.evaluate("frame => frame.clientWidth"),
            )
            tall = "Math.ceil(document.body.getBoundingClientRect().height)"
            while iframe.evaluate("frame => getComputedStyle(frame).height") != (
                f"{frame.evaluate(tall)}px"
            ):
                rendered(page)
        return thread.evaluate("box => box.scrollHeight")

    bare = "height: 200px; scrollbar-gutter: auto; overflow-y:"
    height_in(f"{bare} hidden")
    width = thread.evaluate(
        """box => {
          const host = box.querySelector('#drawn');
          const drawing = (host.querySelector('.pele, iframe') ?? host)
            .getBoundingClientRect();
          return `${box.offsetWidth - host.clientWidth + drawing.width + 5}px`;
        }"""
    )
    alone, beside = height_in(f"{bare} hidden"), height_in(f"{bare} scroll")
    assert 200 < beside < alone - 1
    between = (alone + beside) // 2
    assert height_in(f"height: {between}px") == between
