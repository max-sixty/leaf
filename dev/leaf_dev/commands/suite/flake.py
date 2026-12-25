"""Run tests as concurrent copies, so a failure that needs a loaded machine shows.

    uv run leaf-dev suite flake "tests/journeys/threads/test_layout.py::test_x[pr-walkthrough]"

Repeating a test serially reruns it on the machine that already passes it; a browser
test that passed 20 serial runs failed twice in 18 concurrent ones. So this runs the
selection (`_runs`) as `--copies` copies, `--workers` at a time, from the working
tree as it stands, uncommitted edits included, captured once before collection.
Each copy runs in a private checkout of that snapshot, so fixed output paths and
later edits to the source checkout cannot change another copy's result. Installed
Node dependencies are shared as inputs; generated test output belongs to its copy.
Each copy is one process (`-n0`: the copies are the concurrency).

The copies are load that exists only to compete for the machine, so on a shared Mac
each one runs in the background band (`taskpolicy -b`), which gives it only the CPU and
disk the machine's other work leaves, on the efficiency cores. The copies still compete
with each other, `--workers` at a time, and with the `--load` busy loops beside them,
which run in the same band and end with this command, since each spins only while its
parent is this command. A copy's demand for CPU comes and goes, so copies alone starve a
test less steadily than loops do. Beside other runs or other
sessions' work, a run takes longer rather than slowing them, though the band shares out
CPU and disk, not memory. A CI runner (`CI` set) has no other users to protect, so there
the copies and loops run at normal priority, as the nightly suite does, so a dispatch's
conditions match the nightly's. A slower copy reports the same result, because the
suite's results don't depend on execution speed (`tests/AGENTS.md`, "Results do not
depend on execution speed").

A load flake that a slower CI runner shows and this machine doesn't can need a slower
CPU rather than more copies: `--cpu-throttle RATE` passes the suite's own option, which
slows every Chromium page the browser fixtures open (`tests/AGENTS.md`, "Races").

A selection of Playwright spec files (`tests/e2e/…spec.ts`, each optionally with the
`:LINE` of a test's declaration) runs as one Playwright run in this working tree, with
the selection repeated `--copies` times over `--workers` workers: Playwright already
gives each worker its own output, and its harness reads this tree's `.venv`.
`--project` picks the browser projects (`.config/playwright.config.ts`), and each
project's copies count as their own test.

A failure only CI's nightly macOS job (`test-macos`) shows reproduces on that job's
runner, from any machine: dispatch `ci` on a branch with `flake` set to this command's
arguments, and `test-macos` runs them in place of the suite. Push `main` or a merge base
to a branch of its own for this, since a red `ci` run on `main` itself files a CI
failure report.

    gh workflow run ci --ref BRANCH -f flake="--workers 1 --load 4 'NODE_ID'"
    gh workflow run ci --ref BRANCH -f flake="--workers 3 --project webkit-main SPEC:LINE"

Prints each test's count per outcome, then every failure's message, grouped where
copies agree. Each copy's output stays under `.tmp/flake/`, with the pictures of the
pages its failing browser tests held. Exits 0
only when every copy of every test passed; a skip is not a pass.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import click

from leaf_dev import ROOT
from leaf_dev.arms import run_directory
from leaf_dev.commands.suite._runs import Outcome, checkout, collect, run, snapshot

BACKGROUND = (
    ("taskpolicy", "-b") if sys.platform == "darwin" and "CI" not in os.environ else ()
)
# A busy loop that spins while this command, whose pid it is given, is its parent, so
# one this command can't end, as after a SIGKILL, ends itself.
SPIN = "import os, sys\nwhile os.getppid() == int(sys.argv[1]):\n    pass"
# A message is printed to this many lines; the log keeps all of it.
LINES = 12
OUT = ROOT / ".tmp" / "flake"
RESULTS = ("passed", "failed", "error", "skipped", "not run")
PLAYWRIGHT_CONFIG = ROOT / ".config" / "playwright.config.ts"
SPEC = re.compile(r"\.spec\.ts(:\d+)?$")
ANSI = re.compile(r"\x1b\[[0-9;]*m")


@click.command()
@click.argument("selection", nargs=-1, required=True)
@click.option(
    "--copies",
    type=click.IntRange(min=1),
    default=18,
    show_default=True,
    help="How many copies of the selection to run.",
)
@click.option(
    "--workers",
    type=click.IntRange(min=1),
    default=6,
    show_default=True,
    help="How many copies run at once.",
)
@click.option(
    "--load",
    type=click.IntRange(min=0),
    default=0,
    show_default=True,
    help="How many busy loops run beside the copies.",
)
@click.option(
    "--cpu-throttle",
    "throttle",
    type=click.FloatRange(min=1),
    help=(
        "Slow every Chromium page the tests open this many times. One rate can miss"
        " what another reproduces; try more than one, from 6 to 20."
    ),
)
@click.option(
    "--project",
    "projects",
    multiple=True,
    help="A Playwright project to run a spec selection in; repeat for more.",
)
def flake(
    selection: tuple[str, ...],
    copies: int,
    workers: int,
    load: int,
    throttle: float | None,
    projects: tuple[str, ...],
) -> None:
    """Run tests as concurrent copies to surface load flakes.

    Runs SELECTION, pytest node ids or Playwright spec files (with an optional
    :LINE) from the working tree, as concurrent copies, and
    prints each test's count per outcome and every failure's message; each copy's
    output stays under .tmp/flake/. On macOS the copies run at background priority.
    Exits 1 unless every copy of every test passed.
    """
    specs = [bool(SPEC.search(s)) for s in selection]
    if any(specs) and not all(specs):
        raise click.UsageError("Run pytest node ids and Playwright specs apart.")
    if projects and not all(specs):
        raise click.UsageError("--project picks Playwright projects for specs.")
    out = run_directory(OUT)
    loops = [
        subprocess.Popen([*BACKGROUND, sys.executable, "-c", SPIN, str(os.getpid())])
        for _ in range(load)
    ]
    try:
        if all(specs):
            items, results = playwright(
                selection, projects, copies, workers, throttle, out
            )
        else:
            items, results = pytest_copies(selection, copies, workers, throttle, out)
    finally:
        for loop in loops:
            loop.terminate()
            loop.wait()
    report(items, results, out)


def pytest_copies(
    selection: tuple[str, ...],
    copies: int,
    workers: int,
    throttle: float | None,
    out: Path,
) -> tuple[list[str], list[dict[str, Outcome]]]:
    """Run pytest node ids as `copies` copies, each in its own checkout of a snapshot
    of the working tree, `workers` at a time."""
    with tempfile.TemporaryDirectory(dir=out) as directory:
        scratch = Path(directory)
        candidate = scratch / "snapshot"
        snapshot(candidate)
        options = ("-n0", *((f"--cpu-throttle={throttle}",) if throttle else ()))
        collection = scratch / "collection"
        checkout(candidate, collection)
        items = collect(collection, selection, out / "collect.log")
        shutil.rmtree(collection)

        def copy(n: int):
            target = scratch / f"copy-{n:02}"
            checkout(candidate, target)
            try:
                return run(
                    target,
                    selection,
                    items,
                    out / target.name,
                    *options,
                    under=BACKGROUND,
                )
            finally:
                screens = target / ".tmp" / "test-results" / "screens"
                if screens.is_dir():
                    shutil.move(screens, out / f"{target.name}-screens")
                shutil.rmtree(target)

        pool = ThreadPoolExecutor(workers)
        try:
            return items, list(pool.map(copy, range(1, copies + 1)))
        finally:
            # On Ctrl-C, start no more copies; the running ones stop with it.
            pool.shutdown(cancel_futures=True)


def playwright(
    selection: tuple[str, ...],
    projects: tuple[str, ...],
    copies: int,
    workers: int,
    throttle: float | None,
    out: Path,
) -> tuple[list[str], list[dict[str, Outcome]]]:
    """Run Playwright specs once with `--repeat-each`, and read each repeat of each
    test as one copy from the JSON report. A test is keyed by its spec, declaration
    line, title path and project."""
    report_file = out / "report.json"
    env = {k: v for k, v in os.environ.items() if k != "FORCE_COLOR"}
    env["PLAYWRIGHT_JSON_OUTPUT_FILE"] = str(report_file)
    if throttle:
        env["LEAF_CPU_THROTTLE"] = str(throttle)
    log = out / "playwright.log"
    with log.open("w") as stream:
        status = subprocess.run(
            [
                *BACKGROUND, "node", ROOT / "node_modules" / "playwright" / "cli.js", "test",
                f"--config={PLAYWRIGHT_CONFIG}", f"--repeat-each={copies}",
                f"--workers={workers}", "--retries=0", "--reporter=json",
                f"--output={out / 'results'}",
                *(f"--project={p}" for p in projects), *selection,
            ],
            cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=stream,
            stderr=subprocess.STDOUT, check=False,
        ).returncode  # fmt: skip
    data = json.loads(report_file.read_text()) if report_file.exists() else {}
    runs: dict[str, list[Outcome]] = defaultdict(list)
    # Each spec and the `path:LINE` of every declaration that encloses a test, since
    # Playwright's `:LINE` filter matches a describe as well as a test.
    named: set[str] = set()

    def walk(suite: dict, titles: tuple[str, ...], lines: tuple[str, ...]) -> None:
        for spec in suite.get("specs", []):
            path = relative(Path(data["config"]["rootDir"], spec["file"]))
            where = f"{path}:{spec['line']}"
            named.update((str(path), where, *(f"{path}:{n}" for n in lines)))
            name = " › ".join((*titles, spec["title"]))
            for test in spec["tests"]:
                key = f"{where} › {name} [{test['projectName']}]"
                runs[key].append(playwright_outcome(test))
        for child in suite.get("suites", []):
            walk(child, (*titles, child["title"]), (*lines, str(child.get("line", 0))))

    for suite in data.get("suites", []):
        walk(suite, (), ())
    # Errors outside any test, such as a worker that crashed between tests.
    errors = "\n".join(
        ANSI.sub("", e.get("message", "")) for e in data.get("errors", [])
    )
    if errors and runs:
        click.echo(f"Playwright reported errors outside a test:\n{errors}\n")
    if not runs:
        raise click.ClickException(
            f"Playwright will not run {' '.join(selection)} (exit {status}):\n"
            f"{errors or log.read_text()[-2000:]}"
        )
    for name in selection:
        line = m.group(1) if (m := SPEC.search(name)) else ""
        path = Path(name.removesuffix(line))
        target = f"{relative(path) if path.is_absolute() else path}{line}"
        if not any(n.endswith(target) for n in named):
            raise click.ClickException(f"Playwright ran no test {name} names.")
    items = sorted(runs)
    missing = Outcome("not run", f"not in the report (Playwright exited {status})")
    return items, [
        {item: (runs[item][n] if n < len(runs[item]) else missing) for item in items}
        for n in range(copies)
    ]


def playwright_outcome(test: dict) -> Outcome:
    """One repeat's outcome, read from Playwright's verdict on it, so a `test.fail()`
    test that fails passes; with no retries, it has one result."""
    if not test["results"]:
        return Outcome("not run", "Playwright did not run it")
    if test["status"] == "skipped":
        return Outcome("skipped")
    if test["status"] == "expected":
        return Outcome("passed")
    result = test["results"][-1]
    error = result.get("error") or {}
    text = ANSI.sub("", error.get("message", "") or result["status"])
    if result["status"] == "passed":
        text = f"passed, but expected to be {test['expectedStatus']}"
    if place := error.get("location"):
        text = f"{relative(Path(place['file']))}:{place['line']}: {text}"
    return Outcome("failed", text)


def relative(path: Path) -> Path:
    return path.relative_to(ROOT) if path.is_relative_to(ROOT) else path


def report(items: list[str], results: list[dict[str, Outcome]], out: Path) -> None:
    """Print each test's count per outcome and every failure's message, then exit 0
    only when every copy of every test passed."""
    click.echo(f"| test | {' | '.join(RESULTS)} |\n|---|{'---|' * len(RESULTS)}")
    for item in items:
        counts = Counter(c[item].result for c in results)
        click.echo(f"| `{item}` | {' | '.join(str(counts[r]) for r in RESULTS)} |")
    for item in items:
        messages = defaultdict(list)
        for n, c in enumerate(results, 1):
            if c[item].result not in ("passed", "skipped"):
                messages[c[item].result, c[item].message].append(n)
        if messages:
            click.echo(f"\n`{item}`:")
        for (result, message), ns in messages.items():
            lines = message.splitlines()
            text = "\n    ".join(lines[:LINES] + ["…"] * (len(lines) > LINES))
            click.echo(f"- copies {', '.join(map(str, ns))} ({result}): {text}")
    click.echo(f"\nlogs: {out.relative_to(ROOT)}/")
    green = all(c[item].result == "passed" for c in results for item in items)
    raise SystemExit(0 if green else 1)
