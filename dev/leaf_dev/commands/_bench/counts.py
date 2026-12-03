"""Chromium's counts of the work a span of a page's life causes, for `leaf-dev bench`
(`counting`). A count is the same however fast the host runs, so the growth a count
shows is the page's and never the host's.

- `blocks`: the blocks of script V8 ran, in every script the page's own server
  served, as V8's block coverage counts them: each call of a function, and each run
  of a branch or loop body inside one. The bench's own scripts, which Playwright
  injects, are left out.
- `styles`: the elements Blink computed a style for, over every style pass
  (`UpdateLayoutTree`).
- `layouts`: the layout passes Blink ran (`Layout`), whether a frame or a script's
  read of layout forced them. Each pass can reach the whole page, so a pass forced
  for each element costs the square of the page.
- `boxes`: the boxes those passes laid out because something had changed them
  (`dirtyObjects`).

A span also counts each function's hottest block: the most runs of any one block in
it, its calls or a loop's turns. Root `AGENTS.md`, "Responsiveness", names the walk
of one collection for each member of another as a cost that grows with the square of
the page, and such a walk shows as one function whose hottest block grows that fast,
however many functions whose blocks grow with the page alone stand beside it in the
span's `blocks`. A function is named as a CPU profile names it (`leaf_dev.profiles`),
by its name, its file and its line, so it keeps its name across sizes and arms.

No count sees the work inside one call into the browser: matching a selector against
an element, a `querySelectorAll` walking the document, a hit test or a paint. A cost
that grows there shows only in the CPU pass's time.

Counting slows the page: block coverage counts in every function V8 runs, and the
trace records every pass. So counts are read in a pass of their own (`count_pass`),
apart from every pass that times the page.
"""

import json
import re
from bisect import bisect_left
from collections import Counter
from collections.abc import Callable
from contextlib import contextmanager

from playwright.sync_api import Page

from leaf_dev.commands._bench.report import FUNCTION_FLOOR

# The trace category whose `UpdateLayoutTree` and `Layout` events carry each pass's
# work.
CATEGORIES = ["devtools.timeline"]
# A function whose hottest block runs fewer times than this in a span is left out of
# the span's functions, which keeps a run's results to the functions that might name
# a walk. It is a third of the floor of a step's growth in a function, so the runs left
# out can't make a step look like growth by themselves.
KEPT = FUNCTION_FLOOR // 3

Counts = tuple[dict[str, float], dict[str, float]]


@contextmanager
def counting(page: Page, origin: str):
    """Count `page`'s work for the life of the block: yield what makes an act and
    returns the counts it caused, by name, and the hottest block of each function
    whose hottest block ran at least KEPT times, by the function's name. Only the
    scripts served from `origin`, the page's server as `scheme://host:port`, count. Block coverage starts before
    the page loads, so every script the page compiles is counted."""
    session = page.context.new_cdp_session(page)
    session.send("Profiler.enable")
    session.send("Profiler.startPreciseCoverage", {"callCount": True, "detailed": True})
    browser = page.context.browser
    assert browser is not None
    breaks: dict[str, list[int]] = {}

    def line(url: str, offset: int) -> int:
        """The line of `url`'s script that holds `offset`, read from the server. V8
        counts an offset in UTF-16 units, and from an inline script's own start, so
        an inline script's line is the one within it."""
        if url not in breaks:
            at, breaks[url] = 0, []
            for character in page.request.get(url).text():
                if character == "\n":
                    breaks[url].append(at)
                at += 2 if ord(character) > 0xFFFF else 1
        return bisect_left(breaks[url], offset) + 1

    def counted(act: Callable[[], object]) -> Counts:
        # Taking coverage resets its counts, so the span counts from here.
        session.send("Profiler.takePreciseCoverage")
        browser.start_tracing(page=page, categories=CATEGORIES)
        try:
            act()
        finally:
            trace = json.loads(browser.stop_tracing())["traceEvents"]
        scripts = session.send("Profiler.takePreciseCoverage")["result"]
        counts = Counter(blocks=0, styles=0, layouts=0, boxes=0)
        for event in trace:
            if event["name"] == "UpdateLayoutTree":
                counts["styles"] += event["args"].get("elementCount", 0)
            elif event["name"] == "Layout" and "beginData" in event["args"]:
                counts["layouts"] += 1
                counts["boxes"] += event["args"]["beginData"]["dirtyObjects"]
        hottest: Counter[str] = Counter()
        for script in scripts:
            url = script["url"]
            if not url.startswith(f"{origin}/"):
                continue
            for function in script["functions"]:
                ranges = function["ranges"]
                counts["blocks"] += sum(each["count"] for each in ranges)
                most = max(each["count"] for each in ranges)
                if most >= KEPT:
                    start = ranges[0]["startOffset"]
                    name = function["functionName"] or "(anon)"
                    file = re.sub(r"[?#].*", "", url).rsplit("/", 1)[-1]
                    hottest[f"{name} {file}:{line(url, start)}"] += most
        return dict(counts), dict(hottest)

    try:
        yield counted
    finally:
        session.detach()
