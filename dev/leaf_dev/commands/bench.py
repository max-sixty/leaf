"""Measure what a Leaf page costs to load and to answer each input a user or agent
makes, in a browser or on the server, on this working tree and on a base.

    uv run leaf-dev bench [PAGE ...] [--sizes 32,64,128,256] [--input NAME ...]
        [--read count|cpu|paint|server ...] [--rounds N] [--base [REF]] [--authored]
        [--browser firefox] [--profile]

Each PAGE names a page `COLLECTIONS` generates, which holds `n` of one collection and
a fixed amount of the rest, or an authored example or the corpus (`named_source`).
A generated page is measured at each of `--sizes`. Root `AGENTS.md`, "Responsiveness",
sets the rule the sizes check: loading grows no faster than `n log n`, and an input's
cost should hardly grow at all.
With no PAGE, the browser reads `AXES` and the server `SERVER_AXES`. What a run costs,
and how to check one change cheaply, is in `bench`'s docstring, which `--help` prints.

Each page is served from each arm: a copy of this working tree taken as the run starts,
so an edit made after it doesn't reach the Leaf the run measures, and with `--base` the
merge base or REF, chosen as every A/B command chooses its arms
(`arms.choose_arms`). A named example is this working tree's, read as each pass builds
its page; `--authored` has the base take the example and its companions from its own
tree.
`INPUTS` lists the inputs in the order a pass takes them, each the same at every size,
and `--input` takes some of them. A page without what an input needs, such as an
option to click, reads none of that input, and the report names it as missing.

`--read` chooses what is read, by default `count`, `cpu` and `paint`, and in Firefox
`cpu`. With `--base` and no `--profile`, the default is `count` alone. A run beside a
base answers for growth (root `AGENTS.md`, "Responsiveness"), where only browser counts
carry growth fits; the browser timing passes, which take most of a run's time, report
levels only. `--read server` fits growth on Bun process CPU time, since the server has
no count pass.

- `count` counts the work of the page's load and of each input in a tab of its own
  (`count_pass`): the blocks of script V8 runs, the elements Blink styles, its style
  and layout passes, and the boxes it lays out (`counting`). An input's counts are the
  mean of several samples, and beside an input that posts events stands the size of
  their answers. Each span also counts each function's hottest block, its calls or a
  loop's turns.
- `cpu` reads the page's main-thread CPU in another tab (`cpu_pass`): the load
  until the page settles and its main thread goes quiet, then each input's mean over
  several, less the page's idle CPU over the same time. Beside an input that posts
  events stands the server's time to start answering them.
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
- `server` starts this checkout's Bun server via `bin/leaf` on each generated page,
  with no browser, and measures CPU time and growth for `state`, `append`, `delivery`,
  and `cold` (`measure_server`).

Each pass reads a POST its own way. The count and CPU passes read it from the page's
Resource Timing, which every engine keeps and which adds no work to the main thread
the CPU pass times. The paint pass reads Chrome's network data, which it takes anyway
to attribute every request in the window to its starter, and which names the POST's
attempt.

Each reading is a row of its page's table, with a column for each size and arm. With
three sizes or more, each browser count and each `--read server` CPU reading has an
exponent `k` fitted from its growth across the sizes (`exponent`), printed as `n^k`,
with `(> n^limit)` appended when `k` exceeds its `limit` (for example
`n^1.89 (> n^1.5)`). A busy host slows the page but scarcely changes what the browser
counts, so browser timing passes report levels only, with no growth fit. A span's
script grows as fast as its steepest
function once the page is large enough. Where that function's exponent is steeper than
the span's own, the span's `blocks` cell shows the span's growth and then the
function's, as in `n^0.48, n^2.25 (> n^1.5)`, and checks the function's against the
limit (`steepest`). The report names each function over the limit by its hottest block's
runs at each size: a walk of one collection for each member of another, which the rest
of the span's script hides at these sizes.

The work of an input the browser answers alone, such as a keystroke or a wheel step,
and the requests and bytes an input causes shouldn't grow at all (`held`). Above
GROWING, such a count points to a walk of the page on each input, or the page sent whole
for a change to part of it. Style and layout passes are held in every span, since
each pass can reach the whole page. Any other count, and any of an input whose
result is the whole page (`Input`), may grow with the page, and above SUPERLINEAR it
points to a step nesting one walk of the page inside another. A flag is for the reader
to weigh; nothing passes or fails on it.

Each pass reads a page built afresh, so no input meets what another pass or round made
on the page, and a pass takes the inputs on the page's own content before those that
add threads and tasks. --rounds measures every page N times. The rounds are
interleaved (`interleaved`): each takes every size in turn and every arm at each size,
so a burst of load lands on one reading of each page, and the table shows each
reading's lowest, since a busy host adds time to a reading and never takes it away. A
run's timing can add work too, as when a page presents in two passes what a quicker
run presents in one, or a timer of the page's own fires inside a window, so a count
and each function's runs take their lowest as well, and the count pass takes at least
two rounds (`COUNT_ROUNDS`), which takes most such work out of the counts the growth
fits rest on. `--read count` reads only the counts.
Every round's readings, each paint window's requests and the pages land in a run
directory under `.tmp/bench/`, whose `results.json` also keeps the table's lowest
readings by page, size and arm (`lowest`).

--profile records a V8 CPU profile (`leaf_dev.profiles`) of each span the CPU and
paint passes read at the largest size, and no more, in the first round, for DevTools
to read. The paint pass's run under a Chrome trace too, and say what held the main
thread from the input to the last painted goal (`attribute`). Profiling slows the
page, so read proportions from a profiled run and durations from one without.

--browser firefox measures Playwright's Firefox, on macOS or Linux, and reads only
`cpu`, so its table has no growth column. The script a page runs is Leaf's in either
engine, and Chromium counts it; Gecko's own style and layout work goes uncounted. Firefox
offers no count of its tasks, so there an input's CPU is the page's main thread's as the OS
counts it (`ContentClock`), the clock Chromium's thread ticks read.
To name what took Firefox's time, run under the Gecko profiler's variables;
the browser writes a profile of the whole run as it closes, which
<https://profiler.firefox.com> reads, and its samples' `threadCPUDelta` sum to the
OS's count:

    MOZ_PROFILER_STARTUP=1 MOZ_PROFILER_SHUTDOWN=$PWD/.tmp/gecko.json \\
    MOZ_PROFILER_STARTUP_FEATURES=js MOZ_PROFILER_STARTUP_FILTERS=GeckoMain,StyleThread \\
    MOZ_PROFILER_STARTUP_ENTRIES=134217728 uv run leaf-dev bench asks --browser firefox

CPU time spreads less than elapsed time on a loaded host. `event`, `painted`,
`answered` and `shown` are elapsed time, which a busy host stretches, and so does a run
held to the efficiency cores, as `taskpolicy -c utility` holds it. The daily CI run
measures the generated pages, some of them in Firefox too, and charts their readings
(`.github/workflows/ci.yaml`, `bench`).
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
from leaf_dev.commands._bench.report import lowest, report
from leaf_dev.commands._bench.server import SERVER_AXES, SERVER_SIZES, bench_server
from leaf_dev.example_data import named_source

OUT = ROOT / ".tmp" / "bench"
SIZES = (32, 64, 128, 256)


@click.command()
@click.argument("pages", nargs=-1)
@click.option(
    "--sizes",
    help="Comma-separated sizes of a generated page "
    f"[default: {','.join(map(str, SIZES))}, or for the server "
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
    help="Read only this; repeat for more [default: count, cpu and paint; with "
    "--base and no --profile, count; in Firefox, cpu].",
)
@click.option(
    "--rounds",
    type=click.IntRange(1),
    help="Measure every page this many times, interleaved, and report each reading's "
    "lowest [default: 1, or for the server 2; the count pass takes at least 2].",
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
    """Measure what a page costs to load and to answer each input.

    A page's table prints once every size and arm of it is read. With no PAGE, the
    browser reads the `AXES` pages and the server the `SERVER_AXES` pages, which the
    daily `bench` job does over several hours. At the default sizes, one page beside
    a base can take half an hour or more, most of it at the largest size. To check
    one change, name the pages it touches and pass three smaller sizes, the fewest
    an exponent is fitted from, such as `--sizes 16,32,64`.
    """
    if reads:
        chosen = set(reads)
    elif engine != "chromium":
        # Only CPU: the count and paint passes read Chrome's DevTools protocol.
        chosen = {"cpu"}
    elif base is not None and not profile:
        # Beside a base, only the counts that carry growth fits; a profile is read
        # in the timing passes.
        chosen = {"count"}
    else:
        chosen = {"count", "cpu", "paint"}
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
                    {
                        "page": name,
                        "engine": engine,
                        "size": n,
                        "arm": arm,
                        "readings": readings,
                    }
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
        sized = sorted(map(int, sizes.split(","))) if sizes else list(SERVER_SIZES)
        results["server"] = bench_server(pages or SERVER_AXES, sized, rounds)
        write()
    click.echo(
        f"load average {load_average()} after; results in {run.relative_to(ROOT)}"
    )
