"""The page's controls and chrome: command routes, status, focus and
rings, covering surfaces, and the pages and helpers its test modules share."""

from datetime import UTC, datetime

from render_harness import leaf_page

from leaf_dev.browser import devtools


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


SAMPLE_STARTUP_FAILURE = """<script type="module">
if (new URL(location.href).searchParams.has('startup-failure'))
  window.dispatchEvent(new CustomEvent('lf-startup-failed', {
    detail: {reason: 'Practice could not start'},
  }));
</script>"""


LIVE_SAMPLES_PAGE = leaf_page(
    "Independent practice pages",
    """
<h1 id="host-heading">Practice without changing this page</h1>
<lf-sample id="first-practice" label="First practice">
  <template id="first-source" data-sample>
    <h1 id="child-heading">A practice decision</h1>
    <lf-group id="child-ask" label="Which approach?"><h2 id="child-ask-h">Which approach?</h2>
      <lf-options id="child-options">
        <lf-option id="child-a">First approach</lf-option>
        <lf-option id="child-b">Second approach</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>
<lf-sample id="second-practice" label="Second practice">
  <template id="second-source" data-sample>
    <h1 id="child-heading">Another practice decision</h1>
    <lf-group id="child-ask" label="Which approach?"><h2 id="child-ask-h">Which approach?</h2>
      <lf-options id="child-options">
        <lf-option id="child-a">First approach</lf-option>
        <lf-option id="child-b">Second approach</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>
""",
).replace("</template>", SAMPLE_STARTUP_FAILURE + "</template>")
