"""Chromium's counts of the work a span of a page's life causes, for `leaf-dev bench`
(`counting`). A busy host slows the page but scarcely changes what it counts: a
count moves only where the runtime's own timing splits work into one pass more or
lands a timer's tick in the span (`exponent`).

- `blocks`: the blocks of script V8 ran, in every script the page's own server
  served, as V8's block coverage counts them: each call of a function, and each run
  of a branch or loop body inside one. The bench's own scripts, which Playwright
  injects, are left out.
- `styles`: the elements Blink computed a style for, over every style pass
  (`render_passes`).
- `passes`: the style passes that styled an element and the layout passes Blink
  ran, whether a frame or a script's read of style or layout forced them. Each pass
  can reach the whole page, so a pass forced for each element costs the square of
  the page.
- `boxes`: the boxes the layout passes laid out because something had changed them.

A span also counts each function's hottest block: the most runs of any one block in
it, its calls or a loop's turns. Root `AGENTS.md`, "Responsiveness", names the walk
of one collection for each member of another as a cost that grows with the square of
the page, and such a walk shows as one function whose hottest block grows that fast,
however many functions whose blocks grow with the page alone stand beside it in the
span's `blocks`. A function is named by its name, its file and its line
(`function_name`), as a CPU profile names it, so it keeps its name across sizes and
arms; a function in the page's inline script is named by its offset in the script.

No count sees the work inside one call into the browser: matching a selector against
an element, a `querySelectorAll` walking the document, a hit test or a paint. A cost
that grows there shows only in the CPU pass's time.

Counting slows the page: block coverage counts in every function V8 runs, and the
trace records every pass. So counts are read in a pass of their own (`count_pass`),
apart from every pass that times the page.
"""

from bisect import bisect_left
from collections import Counter
from collections.abc import Callable
from contextlib import contextmanager
from urllib.parse import urlsplit

from playwright.sync_api import Page

from leaf_dev.browser import render_passes
from leaf_dev.commands._bench.report import FUNCTION_FLOOR
from leaf_dev.profiles import function_name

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
    breaks: dict[str, list[int]] = {}
    modules: dict[str, list[tuple[int, str]]] = {}

    def place(url: str, offset: int) -> tuple[str, int]:
        """The file and line that hold `offset` of `url`'s script, which V8 counts in
        UTF-16 units, read from the server. In a joined file they are the module's, by
        the comment esbuild opens each module with, so an edit to another module in the
        file renames nothing here."""
        if url not in breaks:
            text = page.request.get(url).text()
            at, breaks[url] = 0, []
            for character in text:
                if character == "\n":
                    breaks[url].append(at)
                at += 2 if ord(character) > 0xFFFF else 1
            modules[url] = [
                (number, line)
                for number, line in enumerate(text.split("\n"), 1)
                if line.startswith("// browser/")
            ]
        line = bisect_left(breaks[url], offset) + 1
        opened, module = max(
            (each for each in modules[url] if each[0] < line), default=(0, url)
        )
        return module, line - opened

    def counted(act: Callable[[], object]) -> Counts:
        # Taking coverage resets its counts, so the span counts from here.
        session.send("Profiler.takePreciseCoverage")
        passes = render_passes(page, act)
        scripts = session.send("Profiler.takePreciseCoverage")["result"]
        counts = Counter(blocks=0, styles=0, passes=0, boxes=0)
        for kind, n in passes:
            counts["styles" if kind == "style" else "boxes"] += n
            if kind == "layout" or n:
                counts["passes"] += 1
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
                    # An inline script counts its offsets from its own start, so
                    # its functions are named by offset.
                    where, at = (
                        ("inline", f"@{start}")
                        if urlsplit(url).path == urlsplit(page.url).path
                        else place(url, start)
                    )
                    hottest[function_name(function["functionName"], where, at)] += most
        return dict(counts), dict(hottest)

    try:
        yield counted
    finally:
        session.detach()
