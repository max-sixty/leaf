"""Browser measurement passes (`cpu_pass`, `paint_pass`, `measure_page`) and
per-pass page serving (`serving`) for `leaf-dev bench`.
"""

import json
import statistics
import time
from collections.abc import Sequence
from contextlib import contextmanager, nullcontext
from functools import partial
from pathlib import Path

from leaf_dev.arms import Arm, arm_source
from leaf_dev.browser import load, tab
from leaf_dev.commands._bench.clock import ContentClock, main_thread_clock
from leaf_dev.commands._bench.inputs import (
    DEADLINE_MS,
    INPUTS,
    BenchPage,
    Goals,
    Tab,
    ended,
    holds,
    until,
)
from leaf_dev.commands._bench.pages import COLLECTIONS
from leaf_dev.commands._bench.profile import attribute, profiling, traced
from leaf_dev.commands._bench.report import BASE, Record, interleaved
from leaf_dev.commands._bench.traffic import Traffic
from leaf_dev.example_data import data_file, named_source
from leaf_dev.main_thread import SCRIPT as MAIN_THREAD
from leaf_dev.main_thread import main_thread
from leaf_dev.painted import SCRIPT as PAINTED
from leaf_dev.serving import served_page, serving_source

# A half second in which the page's main thread spends under this is quiet; two in a
# row end the load (`cpu_pass`), or QUIET_TRIES half seconds on a host too busy for
# two.
QUIET_MS = 5
QUIET_TRIES = 20

EVENT_POSTS = """() => performance.getEntriesByType("resource")
  .filter((entry) => new URL(entry.name).pathname.endsWith("/api/event"))
  .map((entry) => ({
    ms: entry.responseStart - entry.requestStart,
    kb: entry.encodedBodySize / 1024,
  }))"""


def cpu_pass(
    browser, bench: BenchPage, inputs: Sequence[str], profiles: Path | None
) -> tuple[int, dict[str, float], list[str]]:
    """The page's main-thread CPU for its load and each of `inputs`, each read over the
    span a profile into `profiles` covers, with the elements the loaded page holds and
    the inputs it lacks."""
    engine = browser.browser_type.name
    with tab(browser) as page, main_thread_clock(engine, page) as clock:
        page.set_default_timeout(DEADLINE_MS)
        profiled = profiling(page, profiles)
        current = Tab(page, bench)

        def timed(name: str, act) -> tuple[float, float]:
            """`act`'s main-thread CPU and elapsed time, in ms."""
            with profiled(name):
                start, began = clock(), time.monotonic()
                act()
                return clock() - start, (time.monotonic() - began) * 1000

        def idle_rate() -> float:
            """Wait for two quiet half seconds in a row, or QUIET_TRIES, and return
            the page's CPU per ms over the last two: what it spends with no input
            once the work a load leaves behind has run, such as the view checks the
            runtime reads after the page settles, which walk what the page draws."""
            spent: list[float] = []
            while len(spent) < 2 or (
                max(spent[-2:]) >= QUIET_MS and len(spent) < QUIET_TRIES
            ):
                start = clock()
                current.quiet(500)
                spent.append(clock() - start)
            return sum(spent[-2:]) / 1000

        # The event answers are read off resource timing, whose buffer holds 250
        # entries by default, and the runtime's own modules fill it before any click.
        page.add_init_script("performance.setResourceTimingBufferSize(100_000)")
        page.add_init_script(path=PAINTED)
        idle = 0.0

        def loaded() -> None:
            nonlocal idle
            load(page, bench.served.address)
            idle = idle_rate()

        readings = {"load cpu": timed("load", loaded)[0]}
        if isinstance(clock, ContentClock):
            clock.confirm()
        elements = page.evaluate("document.querySelectorAll('*').length")
        missing = []
        for name in inputs:
            if holds(current, name):
                readings |= per_input(current, name, timed, idle)
            else:
                missing.append(name)
    return elements, readings, missing


def per_input(tab: Tab, name: str, timed, idle: float) -> dict[str, float]:
    """Input `name`'s mean CPU over its count, less the page's idle CPU over the time
    read (`Input`), and where it posts, the median time the server took to start
    answering and the answers' size. A short window meets fewer of the page's own
    periodic tasks, which the idle rate leaves out."""
    each, page = INPUTS[name], tab.page
    goals: Goals = {}

    def one() -> None:
        if any(fact == "delivered" for fact, _ in goals.values()):
            with page.expect_response(lambda r: r.url.endswith("/api/event")):
                each.act(tab)
        else:
            each.act(tab)
        for fact, arg in goals.values():
            if fact != "delivered":
                page.wait_for_function(
                    "([fact, arg]) => window.__leafBench.met(fact, arg)",
                    arg=[fact, arg],
                )
        tab.quiet(each.after)
        tab.sample += 1

    def run(samples: int, after: float) -> None:
        for _ in range(samples):
            one()
        tab.quiet(after)

    tab.sample = 0
    if not each.each:
        goals = each.ready(tab)
    spent, posts = 0.0, []
    for samples, after in [(1, 0)] * each.count if each.each else [(each.count, 600)]:
        if each.each:
            goals = each.ready(tab)
        posted = len(page.evaluate(EVENT_POSTS))
        cpu, elapsed = timed(name, partial(run, samples, after))
        spent += cpu - idle * elapsed
        posts += page.evaluate(EVENT_POSTS)[posted:]
        if each.each:
            each.leave(tab)
    if not each.each:
        each.leave(tab)
    readings = {f"{name} cpu": spent / each.count}
    if posts:
        readings[f"{name} event"] = statistics.median(post["ms"] for post in posts)
        readings[f"{name} event KB"] = statistics.median(post["kb"] for post in posts)
    return readings


def paint_pass(
    browser,
    bench: BenchPage,
    traffic: Traffic,
    inputs: Sequence[str],
    profiles: Path | None,
) -> tuple[list[dict], list[str]]:
    """Each of `inputs` that `paints`, timed `count` times to each goal's first
    painted frame (`measure`), each a window of `Traffic`'s, profiled into `profiles`
    where given, and the inputs the page lacks."""
    with tab(browser) as page:
        page.set_default_timeout(DEADLINE_MS)
        page.context.add_init_script(path=MAIN_THREAD)
        page.context.add_init_script(path=PAINTED)
        # The browser's own account of each request, in every frame of the tab, with
        # the code that started it.
        network = page.context.new_cdp_session(page)
        network.on("Network.requestWillBeSent", traffic.started)
        network.on("Network.loadingFinished", traffic.ended)
        network.on("Network.loadingFailed", traffic.ended)
        network.send("Network.enable")
        load(page, bench.served.address)
        ended(page)
        traffic.alone()
        current = Tab(page, bench)
        windows, missing = [], []
        for name in inputs:
            each = INPUTS[name]
            if not each.paints:
                continue
            if not holds(current, name):
                missing.append(name)
                continue
            for sample in range(each.count):
                current.sample = sample
                goals = each.ready(current)
                windows.append(measure(current, traffic, name, goals, profiles))
                each.leave(current)
        # Playwright delivers the browser's reports only while it talks to the page.
        page.evaluate("0")
    return windows, missing


def measure(
    tab: Tab, traffic: Traffic, name: str, goals: Goals, profiles: Path | None
) -> dict:
    """Arm the frame sampler for `goals`, make input `name`, and read when the frame
    that first painted each goal was laid out, the long frames up to the last, and the
    trips the input caused."""
    page = tab.page
    page.evaluate(
        "goals => window.__leafBench.arm(goals)",
        [
            {"name": goal, "fact": fact, "arg": arg}
            for goal, (fact, arg) in goals.items()
        ],
    )
    try:
        with traced(page, profiles, name) if profiles else nullcontext() as recorded:
            # On the clock the browser reports requests by, and before a command's
            # startup, whose requests it can cause before its write.
            opened = time.time() * 1000
            start = INPUTS[name].act(tab) or until(
                page, "() => window.__leafBench.input()", "no input seen"
            )
            watch = until(
                page,
                "() => { const w = window.__leafBench.watch();"
                " return w.goals.every(g => g.at !== null) && w; }",
                f"{name} was never shown",
            )
        ended(page)
        trips = page.evaluate("() => window.__leafBench.traffic()")
        frames = page.evaluate("() => window.__leafBench.frames()")
    finally:
        page.evaluate("() => window.__leafBench.disarm()")
    end = max(goal["at"] for goal in watch["goals"])
    # The gesture's own POST: the attempt the probe bound its `delivered` goal to.
    answered = next(
        (
            at
            for goal in watch["goals"]
            if goal.get("attempt") and (at := traffic.answered(goal["attempt"]))
        ),
        None,
    )
    return {
        "input": name,
        "start": start,
        "opened": opened,
        "closed": time.time() * 1000,
        **{goal["name"]: goal["at"] - start for goal in watch["goals"]},
        **({"answered": answered - start} if answered else {}),
        **main_thread(frames, start, end),
        **trips,
        **(
            {"profiled": attribute(*recorded, start, watch["goals"])}
            if recorded
            else {}
        ),
    }


@contextmanager
def serving(
    name: str,
    n: int | None,
    arms: dict[str, Arm],
    arm: str,
    scratch: Path,
    *,
    authored: bool,
):
    """Serve page `name` from arm `arm`, built under `scratch`, and yield it. An
    authored page is built from the head's copy, or from the arm's own when
    `authored` (`arm_source`). A generated page of size `n` is written as an
    authored source with its earlier versions where its collection keeps them, and
    its log admitted after its own history (`serving_source`)."""
    seed = None
    if n is None:
        source = arm_source(arms, arm, named_source(name), authored=authored)
    else:
        collection = COLLECTIONS[name]
        *earlier, source_markup = collection.sources(n)
        source = scratch / "source" / "page.html"
        (source.parent / "versions").mkdir(parents=True)
        source.write_text(source_markup)
        for version, markup in enumerate(earlier, 1):
            (source.parent / "versions" / f"page.v{version}.html").write_text(markup)
        if collection.files:
            collection.files(source, n, arms[arm].directory)
        if values := collection.data(n):
            data_file(source).write_text(json.dumps(values))
        if events := collection.log(n):
            # Not the source's stem, which would make it the page's own history.
            seed = scratch / "seed.jsonl"
            seed.write_text("".join(json.dumps(event) + "\n" for event in events))
    with serving_source(arms[arm].directory, source, scratch / "page", seed):
        yield BenchPage(served_page.get())


def measure_page(
    browser,
    arms: dict[str, Arm],
    name: str,
    sizes: list[int],
    inputs: Sequence[str],
    reads: set[str],
    rounds: int,
    run: Path,
    profile: bool,
    authored: bool,
) -> list[Record]:
    """Every round's record of page `name` at each of `sizes`, or once for an authored
    page, from each arm. Each pass of each round reads a page of its own, built afresh
    under `run`, so no input meets what another pass or round made on it. The paint
    pass's windows become readings once every round's traffic is in (`Traffic.split`).
    With `profile`, the first round profiles the CPU pass at the smallest and the
    largest size and the paint pass at the largest, so where there are more rounds,
    the lowest reading is one the profiler didn't slow."""
    sized: list[int | None] = (
        [*sorted({BASE, *sizes})] if name in COLLECTIONS else [None]
    )
    keys = [(n, arm) for n in sized for arm in arms]
    traffic = {key: Traffic() for key in keys}
    records = []
    for number, (n, arm) in interleaved(rounds, keys):
        record = Record(name, n, arm, number, browser.browser_type.name)
        page_dir = run / f"{name}-{arm}-{n}"
        profiles = page_dir if profile and number == 0 else None
        build = partial(serving, name, n, arms, arm, authored=authored)
        if "cpu" in reads:
            ends = n in (sized[0], sized[-1])
            with build(page_dir / f"cpu-{number}") as bench:
                record.elements, record.readings, record.missing = cpu_pass(
                    browser, bench, inputs, profiles if ends else None
                )
        if "paint" in reads:
            last = n == sized[-1]
            with build(page_dir / f"paint-{number}") as bench:
                record.windows, missing = paint_pass(
                    browser, bench, traffic[n, arm], inputs, profiles if last else None
                )
            record.missing = list(dict.fromkeys([*record.missing, *missing]))
        records.append(record)
    for (n, arm), seen in traffic.items() if "paint" in reads else ():
        own = [r for r in records if (r.size, r.arm) == (n, arm)]
        seen.split([window for r in own for window in r.windows])
        for record in own:
            record.alone = seen.left_alone()
            for input_name in dict.fromkeys(
                window["input"] for window in record.windows
            ):
                taken = [w for w in record.windows if w["input"] == input_name]
                for measure_name in ("painted", "answered", "shown", "requests"):
                    if values := [w[measure_name] for w in taken if measure_name in w]:
                        record.readings[f"{input_name} {measure_name}"] = (
                            statistics.median(values)
                        )
                kb = statistics.median(w["bytes"] for w in taken) / 1000
                record.readings[f"{input_name} KB"] = kb
    return records
