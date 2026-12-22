"""In-process server microbenchmarks (`leaf-dev bench --read server`).

`server_pages` makes one collection's page (`COLLECTIONS`) at each size in a scratch
directory, with its versions activated in turn and then its log, and `measure_server`
reads the CPU each path takes on each page, least of `SERVER_ROUNDS`, and counts the
lines of Python it runs (`lines_run`):

- `state`: the served state a page server answers each read with
  (`PageStateService.page_state`), read after an append has changed the log, or
  with nothing changed on a page with no log;
- `append`: admitting one more event like the log's last, where it has one, in the
  transaction every writer takes (`event_contracts.append_admitted`);
- `delivery`: what `leaf wait` hands the agent of everything no ack has passed,
  captured, frozen and read (`delivery.batch_data`);
- `agent`: `leaf page state` for the page;
- `cold`: `leaf page state` for the page as a command takes it, with none of the
  page's readings kept (`page_memory`);
- `thread`: `leaf page state` for the log's first thread, where it has one;
- `activate`: making a changed source the next revision (`activate_source`).

It runs this checkout's `leaf`, with `XDG_STATE_HOME` in the scratch directory for
the duration. A page server keeps a page's readings between requests (`page_memory`),
and so does this process, so each path is timed as a server takes it again, with the
readings of what didn't change kept. A `leaf` command starts with none kept, which
`cold` times; a command also pays its imports and the readings a process keeps of
no one page, such as each message's rendering (`events._fragment`).

A path's growth is fitted from its lines, a count no host's speed changes, and is
followed by its steepest function's where that is steeper (`steepest`); its CPU is a
level for the reader and for `over_budget`.
"""

import gc
import json
import os
import re
import shutil
import sys
import time
from collections import Counter
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import click

from leaf_dev import ROOT
from leaf_dev.commands._bench.pages import COLLECTIONS, Collection
from leaf_dev.commands._bench.report import (
    BUDGET_MS,
    COUNT_FLOORS,
    echo_functions,
    echo_unfitted,
    exponent,
    fits_growth,
    function_fits,
    interleaved,
    lowest,
    steepest,
    table,
)
from leaf_dev.example_data import file_bindings, file_companions
from leaf_dev.profiles import function_name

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
# with. Root `AGENTS.md`, "Responsiveness", puts that reading on screen within
# `BUDGET_MS`, so the two together take no more at `REFERENCE` (`over_budget`); it
# holds the agent's paths only to growing no faster than the page. Admission reads
# the page as a reading does, so on the `events` page both may grow with the log.
CLICK = ("append", "state")
SERVER_ROUNDS = 3


def server_pages(
    collection: Collection, sizes: list[int], directory: Path
) -> dict[int, Path]:
    """Make `collection`'s page at each of `sizes` under `directory`: each version
    activated in turn, then its sources' values, then the log. Where a page's versions
    begin with a smaller page's, they are activated once, on a page each size copies
    before its values and log are written, so the pages of every size together
    activate each version once."""
    from leaf.pages.vendoring import cmd_init
    from leaf.records.page_data import cmd_data_set
    from leaf.records.revisioning import activate_source
    from leaf.source.file_bindings import bind_file
    from leaf_dev.page_fixtures import DEFAULT_PACKAGES, PAGE_FILES_DIR

    # The packages the browser's bench builds the same pages with
    # (`page_fixtures.source_packages`), so a collection may use any of their widgets.
    packages = tuple(json.loads(DEFAULT_PACKAGES.read_text(encoding="utf-8")))

    pages = {}
    versions, built = directory, []
    for n in sorted(sizes):
        authored = directory / f"{n}.html"
        companions = file_companions(authored)
        if collection.files:
            collection.files(authored, n, ROOT)
        sources = collection.sources(n)
        if not built or sources[: len(built)] != built:
            versions, built = directory / f"{n}-versions", []
            versions.mkdir(parents=True)
        for source in sources[len(built) :]:
            (versions / "index.html").write_text(source)
            if not built:
                cmd_init(versions, packages)
                if companions.page.is_dir():
                    shutil.copytree(companions.page, versions / "page")
            activation = activate_source(versions)
            assert activation.error is None, activation.error
            built.append(source)
        pages[n] = shutil.copytree(versions, directory / str(n), symlinks=True)
        if companions.editable.is_dir():
            files = pages[n] / PAGE_FILES_DIR
            shutil.copytree(companions.editable, files)
            for binding, path in file_bindings(authored).items():
                bind_file(pages[n], binding, files / path)
        for source, value in collection.data(n).items():
            cmd_data_set(pages[n], source, value)
        write_log(pages[n], collection.log(n))
    return pages


def write_log(page: Path, commands: list[dict]) -> None:
    """Append `commands` to `page`'s log as admission records them: the first and
    last of each `shape` through `append_admitted`, the rest `renamed` from the
    first. A copy renames only the ids and words its command names, so a field
    admission derives from the document, such as the authored cards a move lies
    among, has to be the same for every command of a shape. The one exception is
    what the document said of the elements it names, which a copy derives again as
    admission does (`recorded_facts`), since commands of one shape name different ones.
    The last one is checked against its copy, and a collection that breaks this
    fails here.

    Admitting each of thousands of events through `append_admitted` costs a fold of
    the log apiece, which is the cost the `events` collection measures, so it would
    cost the square of the log to build one. Admission derives the same fields for
    events that differ only in the ids and numbers they name, so a copy of what it
    made of the first stands for the rest."""
    from leaf.base.event_reader import read_events
    from leaf.log.event_log import jsonl_line, new_event_id
    from leaf.records.event_contracts import (
        admitting_registry,
        append_admitted,
        recorded_facts,
    )
    from leaf.records.event_meaning import AdmissionReadings
    from leaf.records.page_view import PageView
    from leaf.records.transaction import PageTransaction

    view = PageView(page)
    admitted: dict[str, tuple[dict, dict]] = {}
    last = {shape(command): index for index, command in enumerate(commands)}
    events = read_events(page)
    copies: list[str] = []

    def flush() -> None:
        with (page / "events.jsonl").open("a", encoding="utf-8") as log:
            log.writelines(copies)
        copies.clear()

    def admit(command: dict) -> dict:
        flush()
        with PageTransaction(page) as transaction:
            record, _ = append_admitted(transaction, command)
        events.append(record)
        return record

    for index, command in enumerate(commands):
        key = shape(command)
        if key not in admitted:
            admitted[key] = (command, admit(command))
            continue
        template, record = admitted[key]
        copy = renamed(record, names(template, command))
        copy.pop("seq")
        if "facts" in copy:
            readings = AdmissionReadings(view, [], admitting_registry(view, copy))
            copy["facts"] = recorded_facts(copy, readings)
        if index == last[key]:
            made = admit(command)
            if _unstamped(made) != _unstamped(copy):
                raise ValueError(
                    f"admission made {made} of {command}, and its copy {copy}"
                )
            continue
        copy["id"] = command.get("id") or new_event_id(events)
        events.append(copy)
        copies.append(jsonl_line(copy) + "\n")
    flush()


def _unstamped(record: dict) -> dict:
    """`record` without what the append lease stamps on it."""
    return {
        key: value for key, value in record.items() if key not in ("id", "ts", "seq")
    }


def shape(command: dict) -> str:
    """What `command` is with its ids and numbers left out."""
    return json.dumps(_numbers_out(command), sort_keys=True)


def _numbers_out(value):
    if isinstance(value, dict):
        return {key: _numbers_out(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_numbers_out(item) for item in value]
    return re.sub(r"\d+", "#", value) if isinstance(value, str) else value


def _strings(value, path: tuple = ()) -> Iterator[tuple[tuple, str]]:
    if isinstance(value, dict):
        for key, item in value.items():
            yield from _strings(item, (*path, key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from _strings(item, (*path, index))
    elif isinstance(value, str):
        yield path, value


def names(template: dict, command: dict) -> dict[str, str]:
    """Each string `template` holds and what `command`, of the same shape, holds in
    its place."""
    theirs = dict(_strings(command))
    renames: dict[str, str] = {}
    for path, string in _strings(template):
        if renames.setdefault(string, theirs[path]) != theirs[path]:
            raise ValueError(f"{string!r} in {template} names two things in {command}")
    return renames


def renamed(value, renames: dict[str, str]):
    if isinstance(value, dict):
        return {key: renamed(item, renames) for key, item in value.items()}
    if isinstance(value, list):
        return [renamed(item, renames) for item in value]
    return renames.get(value, value) if isinstance(value, str) else value


@contextmanager
def uncollected():
    """Run the collector, then hold it off for the life of the block, as `timeit`
    holds it: a collection costs what every page this process has read holds, not
    what the call does, and runs the finalizers of whatever it frees."""
    gc.collect()
    gc.disable()
    try:
        yield
    finally:
        gc.enable()


def cpu_ms(run: Callable[[], object]) -> float:
    """The CPU `run` takes, in ms, with the collector held off (`uncollected`)."""
    with uncollected():
        started = time.process_time()
        run()
        return (time.process_time() - started) * 1000


def server_paths(page: Path, events: list[dict]) -> dict[str, Callable[[], object]]:
    """Each of `SERVER_PATHS` on `page`, whose log `events` built, as a call;
    `append` only where the log holds an event to send again, and `thread` only where
    it opens one."""
    from leaf.agents.delivery import (
        batch_data,
        deliverable,
        delivery_reading,
        freeze_delivery,
    )
    from leaf.base import page_memory
    from leaf.commands.agent_state import cmd_page_state
    from leaf.records.event_contracts import append_admitted
    from leaf.records.revisioning import activate_source
    from leaf.records.transaction import PageTransaction
    from leaf.serving.served_state.service import PageStateService

    source = page / "index.html"
    authored = source.read_text()
    saves = iter(range(1, 1_000_000))

    def delivery():
        with PageTransaction(page) as transaction:
            if batch := deliverable(transaction):
                delivery_reading(
                    freeze_delivery([batch_data(page, transaction, batch)])
                )

    def cold():
        kept = page_memory._memories
        page_memory._memories = page_memory.PageMemories()
        try:
            cmd_page_state(page)
        finally:
            page_memory._memories = kept

    def activate():
        source.write_text(authored.replace("</h1>", f", saved {next(saves)}</h1>", 1))
        activation = activate_source(page)
        assert activation.error is None, activation.error

    calls = {
        "state": lambda: PageStateService(page).page_state(),
        "delivery": delivery,
        "agent": lambda: cmd_page_state(page),
        "cold": cold,
        "activate": activate,
    }
    if events:
        # The event is sent again without the id its writer gave it, so admission
        # gives each time its own.
        again = {key: value for key, value in events[-1].items() if key != "id"}

        def append():
            with PageTransaction(page) as transaction:
                append_admitted(transaction, again)

        calls["append"] = append
    if thread := next((e["id"] for e in events if e["kind"] == "comment"), None):
        calls["thread"] = lambda: cmd_page_state(page, thread)
    return calls


def lines_run(call: Callable[[], object]) -> tuple[int, dict[str, int]]:
    """The lines of Python `call` runs, with the collector held off (`uncollected`),
    and the runs of each function's hottest line, by the function's name as a CPU
    profile names it (`leaf_dev.profiles`): a function's calls, or a loop's turns,
    which a comprehension inside it takes too."""
    monitoring = sys.monitoring
    tool, event = monitoring.PROFILER_ID, monitoring.events.LINE
    lines: Counter[tuple] = Counter()

    def line(code, number: int) -> None:
        lines[code, number] += 1

    with uncollected():
        monitoring.use_tool_id(tool, "leaf-dev bench")
        monitoring.register_callback(tool, event, line)
        monitoring.set_events(tool, event)
        try:
            call()
        finally:
            monitoring.set_events(tool, 0)
            monitoring.free_tool_id(tool)
    hottest: dict[str, int] = {}
    for (code, _), runs in lines.items():
        name = function_name(code.co_name, code.co_filename, code.co_firstlineno)
        hottest[name] = max(hottest.get(name, 0), runs)
    return lines.total(), hottest


def measure_server(
    collection: Collection,
    sizes: list[int],
    directory: Path,
    rounds: int = SERVER_ROUNDS,
) -> tuple[list[dict], dict[int, dict[str, dict[str, int]]]]:
    """Each path's least CPU over `rounds` on `collection`'s page at each of `sizes`,
    built under `directory`, in ms, and the lines it runs in one more round
    (`lines_run`), beside the events its log holds; and the runs of each function's
    hottest line in that round, by size and path.

    The rounds are interleaved (`interleaved`, `lowest`). In each a page
    appends first, as a click does before its reading, and its versions come after
    every round, since a new one leaves the appended events on an earlier
    revision."""
    from leaf.base.event_reader import read_events

    # The pages' claims, deliveries and presence stay out of the machine's own.
    state = directory / "state"
    state.mkdir(parents=True, exist_ok=True)
    with patch.dict(os.environ, XDG_STATE_HOME=str(state)):
        pages = server_pages(collection, sizes, directory)
        held = {n: len(read_events(pages[n])) for n in sizes}
        calls = {n: server_paths(pages[n], collection.log(n)) for n in sizes}
        rows = [{"n": n, "events": held[n]} for n in sizes]
        functions: dict[int, dict[str, dict[str, int]]] = {n: {} for n in sizes}
        for paths in (
            ("append", "state", "delivery", "agent", "cold", "thread"),
            ("activate",),
        ):
            least = lowest(
                (n, {p: cpu_ms(calls[n][p]) for p in paths if p in calls[n]})
                for _, n in interleaved(rounds, sizes)
            )
            for row in rows:
                n = row["n"]
                for path in paths:
                    if path in calls[n]:
                        row[path] = least[n][path]
                        row[f"{path} lines"], functions[n][path] = lines_run(
                            calls[n][path]
                        )
    return rows, functions


def over_budget(rows: list[dict]) -> str | None:
    """Why a click's paths together take more than `BUDGET_MS` at `REFERENCE` in
    `rows`, or None: on a page with no log, or where `rows` has no `REFERENCE`, there
    is no click to time."""
    at = next((row for row in rows if row["n"] == REFERENCE), None)
    if at is None or not all(path in at for path in CLICK):
        return None
    total = sum(at[path] for path in CLICK)
    if total <= BUDGET_MS:
        return None
    return (
        f"{' + '.join(CLICK)} take {total:.0f} ms at {REFERENCE}, over {BUDGET_MS} ms"
    )


def bench_server(
    pages: Sequence[str], sizes: list[int], rounds: int | None, run: Path
) -> dict:
    """Time and count each server path on each generated page in this process
    (`measure_server`), echo each page's table and the functions growing past their
    path's limit, and return the rows."""
    rounds = rounds or SERVER_ROUNDS
    click.echo(f"Server paths of this checkout, least CPU of {rounds} rounds\n")
    results = {}
    for name in pages:
        rows, functions = measure_server(COLLECTIONS[name], sizes, run / name, rounds)
        results[name] = rows
        paths = [path for path in SERVER_PATHS if path in rows[0]]
        readings = [*paths, *(f"{path} lines" for path in paths)]
        sized = [row["n"] for row in rows]
        fits = {
            reading: exponent(
                sized, [row[reading] for row in rows], COUNT_FLOORS["lines"]
            )
            for reading in readings[len(paths) :]
        }
        fitted = function_fits(functions, sized)
        columns = [(str(row["n"]), row) for row in rows]
        order = ["events", *(r for path in paths for r in (path, f"{path} lines"))]
        exponents = (
            [("growth", fits, steepest(fits, fitted, "lines"), readings)]
            if fits_growth(sized)
            else []
        )
        click.echo(table(name, columns, order, exponents))
        echo_unfitted(sized)
        echo_functions("", fitted, "lines", readings)
        if why := over_budget(rows):
            click.echo(f"  click: {why}")
        click.echo()
    return results
