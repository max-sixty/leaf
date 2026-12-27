"""In-process Bun server microbenchmarks (`leaf-dev bench --read server`).

Delegates page setup, microsecond `process.cpuUsage()` timing (`--cpu`), and
deterministic Bun basic-block counting (`--count`, via `node:inspector`'s
`Profiler.startPreciseCoverage`) to `dev/ts/bench-server.ts`, running this
checkout's live TypeScript `server/` modules under an isolated temporary
`XDG_STATE_HOME` / `XDG_CONFIG_HOME`:

- `state`: `PageSource.stateFor(undefined)`, read right after `append` changes the
  log (or unchanged on a page with no log);
- `append`: admitting one more event like the log's last (`withPageTransaction`);
- `delivery`: `Delivery.deliverable` + `batchData` + `recordDelivery` (asserting a
  real non-empty delivery on every page whose log holds attention events);
- `agent`: warm `cmdPageState(page)`;
- `cold`: `cmdPageState(page)` against fresh `FileSystem` and `LiveAgentsLayer`
  so `eventLogCache`, `RevisionCache`, and `keptWork` all miss;
- `thread`: warm `cmdPageState(page, thread)` for the log's first comment;
- `activate`: saving a changed `index.html` and running `activateSource(page)`.

A path's growth is fitted from its deterministic `blocks` count (`COUNT_FLOORS`),
followed by its steepest function's where that is steeper (`steepest`); its CPU is
a level for the reader and for `over_budget`.
"""

import json
import os
import shutil
import subprocess
import tempfile
from collections.abc import Sequence
from pathlib import Path

import click

from leaf_dev import ROOT
from leaf_dev.arms import environment
from leaf_dev.commands._bench.counts import KEPT
from leaf_dev.commands._bench.pages import COLLECTIONS, Collection
from leaf_dev.commands._bench.report import (
    BUDGET_MS,
    COUNT_FLOORS,
    echo_functions,
    echo_unfitted,
    exponent,
    fits_growth,
    function_fits,
    steepest,
    table,
)
from leaf_dev.example_data import file_bindings, file_companions
from leaf_dev.page_fixtures import DEFAULT_PACKAGES, PAGE_FILES_DIR

# A server path takes a browser input's time on a page several times the size, so
# the server's pages reach further in the same time.
SERVER_SIZES = (128, 256, 512, 1024, 1600)
SERVER_AXES = (
    "widgets",
    "boards",
    "cards",
    "options",
    "threads",
    "messages",
    "events",
    "revisions",
    "batch",
)
# The page size a server path is held to its budget at: the size the browser's
# inputs are held to theirs at, where a click shows the server's reading.
REFERENCE = 512
SERVER_PATHS = ("state", "append", "delivery", "agent", "cold", "thread", "activate")
# A click's paths: admitting its event and computing the reading the server answers
# with. Root `AGENTS.md`, "Responsiveness", holds those two together to `BUDGET_MS`
# at `REFERENCE` (`over_budget`).
CLICK = ("append", "state")
SERVER_ROUNDS = 3
RUNNER = ROOT / "dev" / "ts" / "bench-server.ts"


def _bun_executable() -> str:
    search = f"{Path.home() / '.bun' / 'bin'}:{os.environ.get('PATH', '')}"
    bun = shutil.which("bun", path=search)
    if bun is None:
        raise click.ClickException("bun not found on PATH or ~/.bun/bin")
    return bun


def _run_ts(mode: str, plan: dict, env: dict[str, str]):
    cmd = [
        _bun_executable(),
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        f"--tsconfig-override={ROOT / 'dev' / 'tsconfig.json'}",
        str(RUNNER),
        mode,
    ]
    proc = subprocess.run(
        cmd,
        input=json.dumps(plan),
        capture_output=True,
        text=True,
        cwd=ROOT,
        env=env,
        check=False,
    )
    if proc.returncode != 0:
        raise click.ClickException(
            f"bench-server {mode} failed (exit {proc.returncode}):\n"
            f"{proc.stderr or proc.stdout}"
        )
    return json.loads(proc.stdout)


def measure_server(
    collection: Collection,
    sizes: list[int],
    directory: Path,
    rounds: int = SERVER_ROUNDS,
) -> tuple[list[dict], dict[int, dict[str, dict[str, int]]]]:
    """Build `collection`'s pages at `sizes`, measure each server path's least
    in-process Bun CPU time over `rounds` interleaved rounds (in ms), and count
    the basic blocks and per-function hottest blocks it runs in one pass."""
    directory.mkdir(parents=True, exist_ok=True)
    packages = json.loads(DEFAULT_PACKAGES.read_text(encoding="utf-8"))
    pages = []
    for n in sizes:
        authored = directory / f"{n}.html"
        companions = file_companions(authored)
        if collection.files:
            collection.files(authored, n, ROOT)
        pages.append(
            {
                "size": n,
                "sources": collection.sources(n),
                "pageDir": str(companions.page) if companions.page.is_dir() else None,
                "editableDir": (
                    str(companions.editable) if companions.editable.is_dir() else None
                ),
                "bindings": (
                    dict(file_bindings(authored))
                    if companions.editable.is_dir()
                    else {}
                ),
                "data": dict(collection.data(n)),
                "commands": collection.log(n),
            }
        )
    plan = {
        "directory": str(directory),
        "packages": packages,
        "pageFilesDir": PAGE_FILES_DIR,
        "rounds": rounds,
        "keptFloor": KEPT,
        "pages": pages,
    }
    env = environment(
        XDG_STATE_HOME=str(directory / "state"),
        XDG_CONFIG_HOME=str(directory / "config"),
    )
    rows: list[dict] = _run_ts("--cpu", plan, env)
    counted = _run_ts("--count", plan, env)
    for row in rows:
        row.update(counted["blocks"][str(row["n"])])
    functions = {int(n): per_path for n, per_path in counted["functions"].items()}
    return rows, functions


def over_budget(rows: list[dict]) -> str | None:
    """Why a click's paths together take more than `BUDGET_MS` at `REFERENCE` in
    `rows`, or None."""
    at = next((row for row in rows if row["n"] == REFERENCE), None)
    if at is None or not all(path in at for path in CLICK):
        return None
    total = sum(at[path] for path in CLICK)
    if total <= BUDGET_MS:
        return None
    return (
        f"{' + '.join(CLICK)} take {total:.0f} ms at {REFERENCE}, over {BUDGET_MS} ms"
    )


def bench_server(pages: Sequence[str], sizes: list[int], rounds: int | None) -> dict:
    """Time and count each Bun server path on each generated page in-process, echo
    each page's table and any functions growing past their path's limit, and return
    the rows."""
    rounds = rounds or SERVER_ROUNDS
    click.echo(f"Bun server paths of this checkout, least CPU of {rounds} rounds\n")
    results = {}
    with tempfile.TemporaryDirectory(prefix="leaf-bench-server-") as scratch:
        root = Path(scratch)
        for name in pages:
            rows, functions = measure_server(
                COLLECTIONS[name], sizes, root / name, rounds
            )
            results[name] = rows
            paths = [path for path in SERVER_PATHS if path in rows[0]]
            readings = [*paths, *(f"{path} blocks" for path in paths)]
            sized = [row["n"] for row in rows]
            fits = {
                reading: exponent(
                    sized,
                    [row[reading] for row in rows],
                    COUNT_FLOORS["blocks"],
                    script=True,
                )
                for reading in readings[len(paths) :]
            }
            fitted = function_fits(functions, sized, script=True)
            columns = [(str(row["n"]), row) for row in rows]
            order = ["events", *(r for path in paths for r in (path, f"{path} blocks"))]
            exponents = (
                [("growth", fits, steepest(fits, fitted, "blocks"), readings)]
                if fits_growth(sized)
                else []
            )
            click.echo(table(name, columns, order, exponents))
            echo_unfitted(sized)
            echo_functions("", fitted, "blocks", readings)
            if why := over_budget(rows):
                click.echo(f"  click: {why}")
            click.echo()
    return results
