"""V8 CPU profiling, Chrome trace capture, main-thread attribution, and profile
display for `leaf-dev bench --profile`.
"""

import json
from collections import Counter
from contextlib import contextmanager, nullcontext
from pathlib import Path

import click
from playwright.sync_api import Page

from leaf_dev.profiles import Profile, cpu_profile

# What --profile's trace records, and how `attribute` reads it.
CATEGORIES = [
    "blink.user_timing",
    "devtools.timeline",
    "disabled-by-default-devtools.timeline",
    "disabled-by-default-devtools.timeline.invalidationTracking",
    "disabled-by-default-devtools.timeline.stack",
]
# Trace events that run script: style or layout nested inside one of these was forced.
SCRIPT_EVENTS = {
    "FunctionCall",
    "EventDispatch",
    "TimerFire",
    "FireAnimationFrame",
    "v8.callFunction",
    "EvaluateScript",
    "RunMicrotasks",
}
RENDER_EVENTS = {
    "UpdateLayoutTree": "style",
    "Layout": "layout",
    "Paint": "paint",
    "Commit": "commit",
}
# The shortest main-thread task a paint profile lists, how many entries each list
# keeps, and how many owners of the main thread the report prints for each input.
TASK_MIN_MS = 2
TOP = 12
OWNERS = 6


def profiling(page: Page, directory: Path | None):
    """What profiles the next span named `name` into `directory` (`cpu_profile`) for
    the life of a block, each span to a file of its own (`name-1.cpuprofile`, ...),
    or nothing where there is no directory."""
    if directory is None:
        return lambda _: nullcontext()
    spans = Counter()

    def profiled(name: str):
        spans[name] += 1
        return cpu_profile(page, directory / f"{name}-{spans[name]}.cpuprofile")

    return profiled


@contextmanager
def traced(page: Page, directory: Path, name: str):
    """Trace and profile `page` into `directory` for the life of the block, and yield a
    list that then holds the trace's path and the CPU profile."""
    run = len(list(directory.glob(f"paint-{name}-*.trace.json"))) + 1
    trace = directory / f"paint-{name}-{run}.trace.json"
    profile = directory / f"paint-{name}-{run}.cpuprofile"
    browser = page.context.browser
    assert browser is not None
    recorded = []
    # The trace starts first: a profile started before it can hold no samples in the
    # window the trace's marks bound.
    browser.start_tracing(page=page, path=str(trace), categories=CATEGORIES)
    try:
        with cpu_profile(page, profile):
            yield recorded
    finally:
        browser.stop_tracing()
    recorded.extend((trace, Profile(profile)))


def milliseconds(us: float) -> float:
    return round(us / 1000, 1)


def stack_label(frames: list, depth: int = 3) -> str:
    return " < ".join(
        f"{f.get('functionName') or '(anon)'}:{f.get('lineNumber')}"
        for f in frames[:depth]
    )


def renderer_main(events: list) -> list:
    names = {
        (e["pid"], e["tid"]): e["args"]["name"]
        for e in events
        if e.get("ph") == "M" and e.get("name") == "thread_name"
    }
    busy = Counter()
    for e in events:
        if e.get("ph") == "X" and names.get((e["pid"], e["tid"])) == "CrRendererMain":
            busy[(e["pid"], e["tid"])] += e.get("dur", 0)
    thread = busy.most_common(1)[0][0]
    return sorted(
        (e for e in events if (e.get("pid"), e.get("tid")) == thread),
        key=lambda e: (e["ts"], -e.get("dur", 0)),
    )


def attribute(trace: Path, profile: Profile, began: float, goals: list[dict]) -> dict:
    """What the main thread did in a paint window: from the input's start, `began` in
    epoch milliseconds, to the frame the probe marked as painting its last goal."""
    everything = json.loads(trace.read_text())
    everything = (
        everything["traceEvents"] if isinstance(everything, dict) else everything
    )
    marks = {
        e["name"].removeprefix("lf-bench:"): e["ts"]
        for e in everything
        if e.get("name", "").startswith("lf-bench:")
    }
    # A goal's `at` and its mark name the same frame, one in epoch milliseconds and
    # one in the trace's microseconds, which places the start on the trace's clock.
    start = marks[goals[0]["name"]] + (began - goals[0]["at"]) * 1000
    end = max(marks.values())
    events = [e for e in renderer_main(everything) if e["ts"] <= end]
    spans = [e for e in events if e.get("ph") == "X"]

    # A task or a render step can straddle either end; only its part inside counts.
    def inside(e):
        return min(e["ts"] + e.get("dur", 0), end) - max(e["ts"], start)

    tasks = [
        (
            max(e["ts"], start) - start,
            inside(e),
            profile.dominant(max(e["ts"], start), min(e["ts"] + e["dur"], end)),
        )
        for e in spans
        if e["name"] == "RunTask" and inside(e) >= TASK_MIN_MS * 1000
    ]
    render, forced, recalcs, recalc_time = Counter(), Counter(), Counter(), Counter()
    open_spans = []  # (name, end) of the spans enclosing the current one
    for e in spans:
        while open_spans and open_spans[-1][1] <= e["ts"]:
            open_spans.pop()
        kind = RENDER_EVENTS.get(e["name"])
        if (
            kind
            and e["ts"] >= start
            and not any(RENDER_EVENTS.get(n) == kind for n, _ in open_spans)
        ):
            render[kind] += inside(e)
            if any(n in SCRIPT_EVENTS for n, _ in open_spans):
                forced[kind] += inside(e)
                if kind == "style":
                    args = e.get("args", {})
                    frames = (args.get("beginData") or {}).get("stackTrace") or []
                    count = args.get("elementCount") or (args.get("endData") or {}).get(
                        "elementCount"
                    )
                    site = (stack_label(frames, 4), count)
                    recalcs[site] += 1
                    recalc_time[site] += inside(e)
        open_spans.append((e["name"], e["ts"] + e.get("dur", 0)))
    # Marks (instant events) and measures (async begin events) the page made.
    user_timing = Counter(
        e["name"]
        for e in events
        if e["ts"] >= start
        and "blink.user_timing" in e.get("cat", "")
        and e.get("ph") in ("R", "I", "i", "b")
        and not e["name"].startswith("lf-bench:")
    )
    invalidations = Counter()
    for e in events:
        if e["ts"] < start or "nvalidation" not in e.get("name", ""):
            continue
        data = e.get("args", {}).get("data", {})
        cause = (
            data.get("reason")
            or data.get("changedAttribute")
            or data.get("changedClass")
            or data.get("changedPseudo")
            or data.get("changedId")
            or ""
        )
        where = stack_label(data.get("stackTrace") or [])
        invalidations[(e["name"], cause, data.get("nodeName", ""), where)] += 1
    own, inclusive = profile.functions(start, end)
    return {
        "window": end - start,
        "marks": {name: at - start for name, at in marks.items()},
        "tasks": tasks,
        "render": render,
        "forced": forced,
        "recalcs": recalcs,
        "recalc_time": recalc_time,
        "invalidations": invalidations,
        "user_timing": user_timing,
        "own": own,
        "inclusive": inclusive,
    }


def per_run(runs: list, value) -> float:
    return milliseconds(value / len(runs))


def total(runs: list, key: str) -> Counter:
    return sum((run[key] for run in runs), Counter())


def show_profile(runs: list) -> None:
    """Where each profiled paint window's time went, run by run and then per run."""
    for number, run in enumerate(runs, 1):
        painted = ", ".join(
            f"{name} {milliseconds(at)}" for name, at in run["marks"].items()
        )
        click.echo(f"run {number}: ms from input to each painted goal: {painted}")
        for at, duration, paths in run["tasks"]:
            click.echo(
                f"  {milliseconds(at):7.1f} ms  task {milliseconds(duration):6.1f} ms"
                f"  {' | '.join(paths)}"
            )
    render, forced = total(runs, "render"), total(runs, "forced")
    click.echo(f"\nper run, over {len(runs)} runs")
    click.echo(
        "  render ms: "
        + ", ".join(
            f"{k} {per_run(runs, v)} (forced {per_run(runs, forced[k])})"
            for k, v in render.most_common()
        )
    )
    click.echo("  forced style recalculations (ms, count, elements, forced by):")
    recalcs = total(runs, "recalcs")
    for (where, count), spent in total(runs, "recalc_time").most_common(TOP):
        click.echo(
            f"    {per_run(runs, spent):6.1f}  {recalcs[(where, count)]:4}"
            f"  {count or '?':>5}  {where}"
        )
    click.echo("  style invalidations (count, event, cause, node, written by):")
    for (event, cause, node, where), n in total(runs, "invalidations").most_common(TOP):
        click.echo(f"    {n:4}  {event} | {cause} | {node} | {where}")
    for key, title in (("own", "self"), ("inclusive", "inclusive")):
        click.echo(f"  JS by {title} ms:")
        for frame, value in total(runs, key).most_common(TOP):
            click.echo(f"    {per_run(runs, value):7.1f}  {frame}")


def show_marks(arms: dict[str, list]) -> None:
    """User-timing marks and measures in the window: the count each run made, per arm."""
    names = sorted(
        {n for runs in arms.values() for r in runs for n in r["user_timing"]}
    )
    click.echo("\nuser-timing marks and measures in the window (count per run):")
    if not names:
        click.echo("  none")
    for name in names:
        counts = "   ".join(
            f"{arm} {','.join(str(r['user_timing'][name]) for r in runs)}"
            for arm, runs in arms.items()
        )
        click.echo(f"  {name}: {counts}")


def owners(windows: list[dict]) -> list[str]:
    """The owners of the main thread's long frames, by mean script time per window."""
    spent: dict[str, list[float]] = {}
    for window in windows:
        for owner, (ms, forced) in window["owners"].items():
            each = spent.setdefault(owner, [0.0, 0.0])
            each[0] += ms
            each[1] += forced
    ranked = sorted(spent.items(), key=lambda item: -item[1][0])
    render = sum(w["render"] for w in windows) / len(windows)
    return [
        f"    {ms / len(windows):6.0f} {forced / len(windows):6.0f}  {owner}"
        for owner, (ms, forced) in ranked[:OWNERS]
    ] + [f"    {render:6.0f}         style, layout and paint after scripts"]


def inclusive_ms(directory: Path, name: str) -> dict[str, float]:
    """Each function's inclusive ms over every span of `name` profiled into
    `directory` (`profiling`)."""
    _own, inclusive = Profile(
        *sorted(directory.glob(f"{name}-*.cpuprofile"))
    ).functions()
    return {function: us / 1000 for function, us in inclusive.items()}
