"""Touch helpers for journey control specs."""

from datetime import UTC, datetime

from leaf_dev.browser import devtools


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
