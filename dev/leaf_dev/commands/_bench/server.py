"""Outside-in Bun server benchmarks (`leaf-dev bench --read server`).

Builds each generated page (`COLLECTIONS`) with `bin/leaf` under an isolated
temporary directory (`XDG_STATE_HOME` / `XDG_CONFIG_HOME`) and measures process
CPU time (least of `rounds`, interleaved across sizes) for four paths:

- `state`: warmed `GET /api/state` on a live temporary Bun server after a log
  append invalidates `keptWork` (`psutil`);
- `append`: posting a comment via `POST /api/event` on that live server (`psutil`);
- `delivery`: `bin/leaf wait <page>` checking waiting input and building any
  delivery (`os.wait4`);
- `cold`: cold `bin/leaf page state <page>` (`os.wait4`).

Growth exponents are fitted on CPU time via `_bench/report.py` (`exponent`) for a
person to read; nothing passes or fails on a timing.
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Callable, Sequence
from contextlib import ExitStack
from itertools import count
from pathlib import Path

import click
import psutil

from leaf_dev import ROOT
from leaf_dev.arms import environment, run_leaf
from leaf_dev.commands._bench.pages import COLLECTIONS, Collection
from leaf_dev.commands._bench.report import (
    BUDGET_MS,
    echo_unfitted,
    exponent,
    fits_growth,
    interleaved,
    lowest,
    table,
)
from leaf_dev.example_data import file_bindings, file_companions
from leaf_dev.page_fixtures import (
    DEFAULT_PACKAGES,
    PAGE_FILES_DIR,
    package_selection_args,
)
from leaf_dev.page_io import launcher, read_events
from leaf_dev.serving import PageClient

# Span 128..1600 in 3 wide steps (including REFERENCE=512) so each step clears CPU
# and cold-startup jitter while keeping daily CI fast.
SERVER_SIZES = (128, 512, 1600)
SERVER_AXES = tuple(
    "widgets boards cards options threads messages events revisions batch".split()
)
REFERENCE = 512
SERVER_PATHS = ("state", "append", "delivery", "cold")
SERVER_ROUNDS = 2
# Warmup clears JavaScriptCore JIT compilation before timed windows; repeats
# average per-request GC and timer noise.
HTTP_WARMUP = 6
HTTP_REPEATS = 8
# Per-step CPU floors (`exponent`): clear warm HTTP jitter and Bun CLI cold-start
# variance while staying sensitive to real superlinear regressions.
PATH_FLOORS_MS = {"state": 6.0, "append": 10.0, "delivery": 40.0, "cold": 40.0}
_QUOTED = re.compile(r'"(?:[^"\\]|\\.)*"')


def _json_line(value: dict) -> str:
    return json.dumps(value, separators=(",", ":"), sort_keys=True)


def _append_jsonl(page: Path, lines: list[str]) -> None:
    if lines:
        with (page / "events.jsonl").open("a", encoding="utf-8") as log:
            log.writelines(lines)
        lines.clear()


def _env(directory: Path) -> dict[str, str]:
    return environment(
        XDG_STATE_HOME=str(directory / "state"),
        XDG_CONFIG_HOME=str(directory / "config"),
    )


def _cli(env: dict[str, str], *args: str, input_text: str | None = None) -> None:
    run_leaf(ROOT, None, *args, env=env, check=True, input_text=input_text)


def _cli_cpu_ms(env: dict[str, str], *args: str, allow_down: bool = False) -> float:
    with tempfile.TemporaryFile() as stderr_file:
        cmd = [str(launcher()), *args]
        proc = subprocess.Popen(
            cmd, env=env, cwd=ROOT, stdout=subprocess.DEVNULL, stderr=stderr_file
        )
        try:
            _, status, usage = os.wait4(proc.pid, 0)
        except BaseException:
            proc.kill()
            proc.wait()
            raise
        rc = proc.returncode = os.waitstatus_to_exitcode(status)
        stderr_file.seek(0)
        err = stderr_file.read().decode("utf-8", errors="replace")
    if rc == 0 or (allow_down and rc == 2 and "server is not running" in err):
        return (usage.ru_utime + usage.ru_stime) * 1000
    raise click.ClickException(f"leaf {' '.join(args)} exited {rc}:\n{err}")


class _LiveServer:
    """One temporary Bun page server (`bin/leaf server run --lifetime temporary`)."""

    def __init__(self, page: Path, env: dict[str, str]) -> None:
        self._stderr = tempfile.TemporaryFile()
        cmd = [str(launcher()), "server", "run", "--lifetime", "temporary", str(page)]
        self.proc = subprocess.Popen(
            cmd,
            env=env,
            cwd=ROOT,
            stdout=subprocess.PIPE,
            stderr=self._stderr,
            text=True,
            start_new_session=True,
        )
        assert self.proc.stdout is not None
        try:
            ready = self.proc.stdout.readline()
            if not ready:
                self._stderr.seek(0)
                err = self._stderr.read().decode("utf-8", errors="replace")
                raise click.ClickException(f"server failed:\n{err}")
            self.client = PageClient(json.loads(ready)["url"])
            self.process = psutil.Process(self.proc.pid)
        except BaseException:
            self.close()
            raise

    def cpu_ms(self) -> float:
        times = self.process.cpu_times()
        return (times.user + times.system) * 1000

    def close(self) -> None:
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
        if self.proc.stdout is not None:
            self.proc.stdout.close()
        self._stderr.close()


def _admit(page: Path, event: dict, client: PageClient, env: dict[str, str]) -> None:
    if event.get("author", "user") == "user":
        client.post(event)
        return
    if event["kind"] == "reply":
        question = ["--question"] if event.get("question") else []
        args = ["reply", str(page), event["parent"], *question]
    elif event["kind"] == "summary":
        args = [
            "summarize",
            str(page),
            "--from",
            event["from"],
            "--through",
            event["through"],
        ]
    else:
        raise click.ClickException(f"unsupported bench event: {event}")
    agent = {**env, "LEAF_AGENT": "Codex", "LEAF_SESSION_ID": "bench"}
    _cli(agent, "thread", *args, "--text", event["text"])


def _write_log(
    page: Path,
    commands: list[dict],
    rev: int,
    client: PageClient,
    env: dict[str, str],
) -> None:
    """Admit the first event of each shape via `bin/leaf` and rename copies for the rest."""
    admitted: dict[str, tuple[str, str, str]] = {}
    ids: dict[str, str] = {}
    copies: list[str] = []
    for index, command in enumerate(commands):
        raw = _json_line({"revision": rev, **command})
        shape = _QUOTED.sub(lambda m: re.sub(r"\d+", "#", m[0]), raw)
        line = _QUOTED.sub(lambda m: ids.get(m[0], m[0]), raw)
        name = json.dumps(command.get("id", f"e{index:07x}"))
        if shape not in admitted:
            _append_jsonl(page, copies)
            _admit(page, json.loads(line), client, env)
            record = read_events(page)[-1]
            del record["seq"]
            ids[name] = json.dumps(record["id"])
            admitted[shape] = line, _json_line(record), ids[name]
            continue
        first, record, own = admitted[shape]
        names = dict(zip(_QUOTED.findall(first), _QUOTED.findall(line), strict=True))
        names[own] = name
        copies.append(_QUOTED.sub(lambda m, r=names: r.get(m[0], m[0]), record) + "\n")
    _append_jsonl(page, copies)


def _measure_http(
    servers: dict[int, _LiveServer],
    sizes: list[int],
    rounds: int,
    path: str,
    call: Callable[[int, _LiveServer], object],
) -> dict[int, dict[str, float]]:
    for n in sizes:
        for _ in range(HTTP_WARMUP):
            call(n, servers[n])

    def sample(n: int) -> float:
        started = servers[n].cpu_ms()
        for _ in range(HTTP_REPEATS):
            call(n, servers[n])
        return (servers[n].cpu_ms() - started) / HTTP_REPEATS

    return lowest((n, {path: sample(n)}) for _, n in interleaved(rounds, sizes))


def measure_server(
    collection: Collection,
    sizes: list[int],
    directory: Path,
    template: Path,
    rounds: int,
) -> list[dict]:
    """Build `collection`'s pages at `sizes` via `bin/leaf` and measure `state`,
    `append`, `delivery`, and `cold` CPU time (in ms, least of `rounds`)."""
    env = _env(directory)
    pages, servers, revisions, held = {}, {}, {}, {}
    with ExitStack() as stack:
        for n in sorted(sizes):
            authored, page = directory / f"{n}.html", directory / str(n)
            shutil.copytree(template, page, symlinks=True)
            companions = file_companions(authored)
            if collection.files:
                collection.files(authored, n, ROOT)
            sources = collection.sources(n)
            if companions.page.is_dir():
                shutil.copytree(companions.page, page / "page")
            (page / "index.html").write_text(sources[0], encoding="utf-8")
            if companions.editable.is_dir():
                files = page / PAGE_FILES_DIR
                shutil.copytree(companions.editable, files)
                for binding, path in file_bindings(authored).items():
                    _cli(env, "file", "bind", str(page), binding, str(files / path))
            for src_name, value in collection.data(n).items():
                data = json.dumps(value)
                _cli(env, "data", "set", str(page), src_name, input_text=data)
            server = _LiveServer(page, env)
            stack.callback(server.close)
            server.client.state()
            for source in sources[1:]:
                (page / "index.html").write_text(source, encoding="utf-8")
                server.client.state()
            _write_log(page, collection.log(n), len(sources), server.client, env)
            pages[n], servers[n], revisions[n] = page, server, len(sources)
            held[n] = len(read_events(page))

        def cli_pair(n: int) -> dict[str, float]:
            p = str(pages[n])
            return {
                "delivery": _cli_cpu_ms(env, "wait", p, allow_down=True),
                "cold": _cli_cpu_ms(env, "page", "state", p),
            }

        cli_least = lowest((n, cli_pair(n)) for _, n in interleaved(rounds, sizes))

        markers = {}
        for n in sizes:
            servers[n].client.post({"kind": "seen", "revision": revisions[n]})
            marker = read_events(pages[n])[-1]
            del marker["seq"]
            markers[n] = marker
        tick = count()

        def state_call(n: int, server: _LiveServer) -> object:
            # Append one bookkeeping event so `pageWork`'s `keptWork` cache misses
            # and `GET /api/state` measures the full fold.
            _append_jsonl(
                pages[n],
                [_json_line({**markers[n], "id": f"s{next(tick):07x}"}) + "\n"],
            )
            return server.client.state()

        state_least = _measure_http(servers, sizes, rounds, "state", state_call)
        append_least = _measure_http(
            servers,
            sizes,
            rounds,
            "append",
            lambda n, s: s.client.post(
                {"kind": "comment", "revision": revisions[n], "text": "Bench comment."}
            ),
        )
    return [
        {"n": n, "events": held[n], **state_least[n], **append_least[n], **cli_least[n]}
        for n in sizes
    ]


def bench_server(pages: Sequence[str], sizes: list[int], rounds: int | None) -> dict:
    """Measure each Bun server path on each generated page, echo its table with
    fitted growth exponents, and return the rows."""
    rounds = rounds or SERVER_ROUNDS
    header = f"Bun server paths, least CPU of {rounds} rounds ({HTTP_REPEATS} HTTP repeats)\n"
    click.echo(header)
    results = {}
    with tempfile.TemporaryDirectory(prefix="leaf-bench-server-") as scratch:
        root, template = Path(scratch), Path(scratch) / "_init"
        pkgs = json.loads(DEFAULT_PACKAGES.read_text(encoding="utf-8"))
        _cli(_env(root), "page", "init", *package_selection_args(pkgs), str(template))
        for name in pages:
            rows = measure_server(
                COLLECTIONS[name], sizes, root / name, template, rounds
            )
            results[name] = rows
            sized = [row["n"] for row in rows]
            fits = {
                p: exponent(sized, [r[p] for r in rows], PATH_FLOORS_MS[p])
                for p in SERVER_PATHS
            }
            exponents = (
                [("growth", fits, {}, SERVER_PATHS)] if fits_growth(sized) else []
            )
            cols = [(str(r["n"]), r) for r in rows]
            click.echo(table(name, cols, ["events", *SERVER_PATHS], exponents))
            echo_unfitted(sized)
            at = next((r for r in rows if r["n"] == REFERENCE), None)
            if at and at["append"] > BUDGET_MS:
                msg = (
                    f"  click: append takes {at['append']:.0f} ms at {REFERENCE}, "
                    f"over {BUDGET_MS} ms"
                )
                click.echo(msg)
            click.echo()
    return results
