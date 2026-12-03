"""Measure what a Leaf page costs to load and to answer each input a user or agent
makes, in a browser or on the server, on this working tree and on a base.

    uv run leaf-dev bench [PAGE ...] [--sizes 32,64,128,256] [--input NAME ...]
        [--read cpu|paint|server ...] [--rounds N] [--base [REF]] [--authored]
        [--browser firefox] [--profile]

Each PAGE names a page `COLLECTIONS` generates, which holds `n` of one collection and
a fixed amount of the rest, or an authored example or the corpus (`named_source`).
A generated page is measured at each of `--sizes` and at BASE, whose costs are mostly
the runtime's fixed work. Root `AGENTS.md`, "Responsiveness", sets the rule the sizes
check: no cost grows faster than the page, and an input's should hardly grow at all.
With no PAGE, the browser reads `AXES` and the server `SERVER_AXES`.

Each page is served from each arm: a copy of this working tree taken as the run starts,
so an edit made after it doesn't reach the Leaf the run measures, and with `--base` the
merge base with main or REF, chosen as every A/B command chooses its arms
(`arms.choose_arms`). A named example is this working tree's, read as each pass builds
its page; `--authored` has the base take the example and its companions from its own
tree.
`INPUTS` lists the inputs in the order a pass takes them, each the same at every size,
and `--input` takes some of them. A page without what an input needs, such as an
option to click, reads none of that input, and the report names it as missing.

`--read` chooses what is read, by default `cpu` and `paint`, and in Firefox `cpu`:

- `cpu` reads the page's main-thread CPU in a tab of its own (`cpu_pass`): the load
  until the page settles and its main thread goes quiet, then each input's mean over
  several, less the page's idle CPU over the same time. Beside an input that posts
  events stand the server's time to start answering them and their answers' size.
  `wheel-after-layout` measures a two-screen wheel step after the margin has
  handled an `lf-layout` announcement. The announcement is part of setup.
- `paint` times each input in another tab (`paint_pass`), as many times as the CPU
  pass reads it, and reads the median: from its input event, or from an agent's first
  write to the file it changes, to the first frame that paints its result (`painted`);
  for a gesture, also to the arrival of its POST's answer (`answered`) and to the
  frame that presents the server's reading of its event (`shown`), which root
  `AGENTS.md` holds to BUDGET_MS. Each frame is timed as it is laid out, just before
  it paints (`leaf_dev.painted`). Each counts the requests and bytes it caused
  (`Traffic`).
- `server` times the server's paths on each generated page in this process, with no
  browser, on this checkout only (`measure_server`).

Each pass reads a POST its own way. The CPU pass reads it from the page's Resource
Timing, which every engine keeps and which adds no work to the main thread it times.
The paint pass reads Chrome's network data, which it takes anyway to attribute every
request in the window to its starter, and which names the POST's attempt.

Each reading is a row of its page's table, with a column for each size and arm. With
three sizes or more, each reading's growth above the BASE page is fitted over the
largest sizes (least squares of log growth on log size), and an exponent above the
reading's `limit` is marked `!`. The CPU of an input the browser answers alone, such
as a keystroke or a wheel step, and the requests and bytes an input causes shouldn't
grow at all (`held`), so above GROWING it marks a walk of the page on each input, or
the page sent whole for a change to part of it. Any other reading, and any of an input
whose result is the whole page (`Input`), may grow with the page, so above
SUPERLINEAR it marks a step nesting one walk of the page inside another. Fitting the
cost itself would let fixed work hide that: 30 ms per click plus 20/80/320 ms of
quadratic work fits 1.4 over 64-256, and its growth fits 2.0. A mark is for the
reader; nothing passes or fails on it (tests/AGENTS.md, "Results do not depend on
execution speed").

Each pass reads a page built afresh, so no input meets what another pass or round made
on the page, and a pass takes the inputs on the page's own content before those that
add threads and to-dos. --rounds measures every page N times. The rounds are
interleaved (`interleaved`): each takes every size in turn and every arm at each size,
so a burst of load lands on one reading of each page, and the table shows each
reading's lowest, since a busy host adds time to a reading and never takes it away.
Every round's readings, each paint window's requests and the pages land in a run
directory under `.tmp/bench/`, whose `results.json` also keeps the table's lowest
readings by page, size and arm (`lowest`).

--profile records a V8 CPU profile (`leaf_dev.profiles`) of each span a reading covers,
and no more, in the first round. The CPU pass's, at the smallest and largest size, list
the functions whose time over an input's spans grew between them past the input's
`limit`, which names the walk. The paint pass's, at the largest size, run under a
Chrome trace too, and say what held the main thread from the input to the last
painted goal (`attribute`). Profiling slows the page, so read proportions from a
profiled run and durations from one without.

--browser firefox measures Playwright's Firefox, on macOS, and reads only `cpu`.
Firefox offers no count of its tasks, so there an input's CPU is the page's main
thread's as the OS counts it (`ContentClock`), the clock Chromium's thread ticks read.
To name what took Firefox's time, run under the Gecko profiler's variables;
the browser writes a profile of the whole run as it closes, which
<https://profiler.firefox.com> reads, and its samples' `threadCPUDelta` sum to the
OS's count:

    MOZ_PROFILER_STARTUP=1 MOZ_PROFILER_SHUTDOWN=$PWD/.tmp/gecko.json \\
    MOZ_PROFILER_STARTUP_FEATURES=js MOZ_PROFILER_STARTUP_FILTERS=GeckoMain,StyleThread \\
    MOZ_PROFILER_STARTUP_ENTRIES=134217728 uv run leaf-dev bench asks --browser firefox

CPU time spreads less than elapsed time on a loaded host, and each exponent compares
sizes within one run. `event`, `painted`, `answered` and `shown` are elapsed time, which
a busy host stretches, and so does a run held to the efficiency cores, as
`taskpolicy -c utility` holds it. The daily CI run measures the generated pages and
charts their readings (`.github/workflows/ci.yaml`, `bench`).
"""

import json
from dataclasses import asdict, replace
from pathlib import Path
from tempfile import TemporaryDirectory

import click

from leaf_dev import ROOT
from leaf_dev.arms import (
    authored_option,
    base_option,
    choose_arms,
    describe,
    load_average,
    run_directory,
)
from leaf_dev.browser import engine_option, headless_shell, launch
from leaf_dev.commands._bench.inputs import INPUTS
from leaf_dev.commands._bench.pages import AXES, COLLECTIONS
from leaf_dev.commands._bench.passes import measure_page
from leaf_dev.commands._bench.report import BASE, lowest, report
from leaf_dev.commands._bench.server import SERVER_AXES, SERVER_SIZES, bench_server
from leaf_dev.example_data import named_source

OUT = ROOT / ".tmp" / "bench"
SIZES = (32, 64, 128, 256)


@click.command()
@click.argument("pages", nargs=-1)
@click.option(
    "--sizes",
    help="Comma-separated sizes of a generated page, each measured beside the page "
    f"of BASE [default: {','.join(map(str, SIZES))}, or for the server "
    f"{','.join(map(str, SERVER_SIZES))}].",
)
@click.option(
    "--input",
    "chosen_inputs",
    multiple=True,
    type=click.Choice(list(INPUTS)),
    help="Make only this input; repeat for more [default: every input].",
)
@click.option(
    "--read",
    "reads",
    multiple=True,
    type=click.Choice(["count", "cpu", "paint", "server"]),
    help="Read only this; repeat for more [default: count, cpu and paint].",
)
@click.option(
    "--rounds",
    type=click.IntRange(1),
    help="Measure every page this many times, interleaved, and report each reading's "
    "lowest [default: 1, or for the server 3].",
)
@engine_option
@base_option()
@authored_option
@click.option("--profile", is_flag=True, help="Profile each reading's spans.")
def bench(
    pages: tuple[str, ...],
    sizes: str | None,
    chosen_inputs: tuple[str, ...],
    reads: tuple[str, ...],
    rounds: int | None,
    engine: str,
    base: str | None,
    authored: bool,
    profile: bool,
) -> None:
    """Measure what a page costs to load and to answer each input."""
    # Firefox reads only CPU: the count and paint passes read Chrome's DevTools
    # protocol.
    chosen = set(
        reads or (("count", "cpu", "paint") if engine == "chromium" else ("cpu",))
    )
    named_pages = [name for name in pages if name not in COLLECTIONS]
    for name in named_pages:
        try:
            named_source(name)
        except ValueError as error:
            raise click.BadParameter(
                f"{error}; or a generated page: {', '.join(COLLECTIONS)}",
                param_hint="PAGE",
            ) from error
    if engine not in ("chromium", "firefox"):
        raise click.UsageError(
            "--browser: this reads Chromium's and Firefox's CPU only"
        )
    if engine == "firefox" and chosen & {"count", "paint"}:
        raise click.UsageError(
            "--browser firefox reads only cpu: the count and paint passes read "
            "Chrome's DevTools protocol"
        )
    if engine == "firefox" and profile:
        raise click.UsageError(
            "--profile is V8's; this module's header says how to profile Firefox"
        )
    if "server" in chosen and (base is not None or named_pages):
        raise click.UsageError(
            "--read server measures this checkout's generated pages only"
        )
    inputs = [name for name in INPUTS if not chosen_inputs or name in chosen_inputs]
    if "paint" in chosen and not any(INPUTS[name].paints for name in inputs):
        if reads:
            raise click.UsageError(
                "--read paint: none of the inputs paints a result; those that do are "
                + ", ".join(name for name, each in INPUTS.items() if each.paints)
            )
        chosen.discard("paint")
    run = run_directory(OUT)
    results: dict = {"lowest": [], "records": []}

    def write() -> None:
        """Keep what the run has read so far, so a failed page leaves the others."""
        (run / "results.json").write_text(json.dumps(results, indent=1, default=str))

    if browser_reads := chosen & {"count", "cpu", "paint"}:
        sized = [int(n) for n in sizes.split(",")] if sizes else list(SIZES)
        with (
            TemporaryDirectory(dir=run) as built,
            headless_shell() if engine == "chromium" else launch(engine) as browser,
        ):
            arms = choose_arms(base, Path(built))
            click.echo(f"{describe(arms)}, load average {load_average()}\n")
            for name in pages or AXES:
                records = measure_page(
                    browser, arms, name, sized, inputs, browser_reads, rounds or 1, run,
                    profile, authored,
                )  # fmt: skip
                report(records, arms, run, profile)
                results["lowest"] += [
                    {"page": name, "size": n, "arm": arm, "readings": readings}
                    for (n, arm), readings in lowest(
                        ((r.size, r.arm), r.readings) for r in records
                    ).items()
                ]
                # A profile's attribution stays in the report and its files.
                results["records"] += [
                    asdict(replace(r, windows=[
                        {key: value for key, value in w.items() if key != "profiled"}
                        for w in r.windows
                    ]))
                    for r in records
                ]  # fmt: skip
                write()
    if "server" in chosen:
        sized = sorted({BASE, *(map(int, sizes.split(",")) if sizes else SERVER_SIZES)})
        results["server"] = bench_server(pages or SERVER_AXES, sized, rounds, run)
        write()
    click.echo(
        f"load average {load_average()} after; results in {run.relative_to(ROOT)}"
    )
