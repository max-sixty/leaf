"""Outside-in Bun server benchmarks (`leaf-dev bench --read server`).

Builds each generated page (`COLLECTIONS`) with `bin/leaf` under an isolated
temporary directory (`XDG_STATE_HOME` / `XDG_CONFIG_HOME`) and measures process
CPU time (least of `rounds`, interleaved across sizes) for four paths:

- `state`: warmed `GET /api/state` on a live temporary Bun server (`psutil`);
- `append`: posting a comment via `POST /api/event` on that live server (`psutil`);
- `delivery`: `bin/leaf wait <page>` handing waiting input to the agent (`os.wait4`);
- `cold`: cold `bin/leaf page state <page>` (`os.wait4`).

Growth exponents are fitted via `_bench/report.py` (`exponent`) for a person to
read; nothing passes or fails on a timing.
"""

import hashlib
import http.client
import json
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Callable, Iterator, Sequence
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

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
from leaf_dev.page_io import read_events

LEAF = ROOT / "bin" / "leaf"
DEFAULT_PACKAGES = ROOT / "examples" / "layer.json"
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
# Per-step CPU floors (`exponent`): sit above per-request jitter on warm HTTP
# paths and above Bun's ~30-40 ms cold-start variance on CLI paths.
PATH_FLOORS_MS = {"state": 6.0, "append": 10.0, "delivery": 80.0, "cold": 80.0}
_BROWSER_STRIP = frozenset({"id", "author", "agent", "session"})
_ID_FIELDS = frozenset({"parent", "thread", "from", "through", "undoes"})


def _json_line(value: dict) -> str:
    return json.dumps(value, separators=(",", ":"), sort_keys=True)


def _append_jsonl(page: Path, lines: list[str]) -> None:
    if lines:
        with (page / "events.jsonl").open("a", encoding="utf-8") as log:
            log.writelines(lines)
        lines.clear()


def _env(directory: Path, **extra: str) -> dict[str, str]:
    state, config = directory / "state", directory / "config"
    state.mkdir(parents=True, exist_ok=True)
    config.mkdir(parents=True, exist_ok=True)
    return environment(XDG_STATE_HOME=str(state), XDG_CONFIG_HOME=str(config), **extra)


def _cli(env: dict[str, str], *args: str, input_text: str | None = None) -> str:
    proc = run_leaf(ROOT, None, *args, env=env, check=True, input_text=input_text)
    return proc.stdout


def _cli_cpu_ms(env: dict[str, str], *args: str, allow_down: bool = False) -> float:
    with tempfile.TemporaryFile() as stderr_file:
        cmd = [str(LEAF), *args]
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
        self.conn: http.client.HTTPConnection | None = None
        cmd = [str(LEAF), "server", "run", "--lifetime", "temporary", str(page)]
        pipe = subprocess.PIPE
        self.proc = subprocess.Popen(
            cmd,
            env=env,
            cwd=ROOT,
            stdout=pipe,
            stderr=pipe,
            text=True,
            start_new_session=True,
        )
        assert self.proc.stdout is not None and self.proc.stderr is not None
        try:
            ready = self.proc.stdout.readline()
            if not ready:
                raise click.ClickException(f"server failed:\n{self.proc.stderr.read()}")
            parts = urlsplit(json.loads(ready)["url"])
            assert parts.hostname is not None and parts.port is not None
            self.base = parts.path.rstrip("/")
            self.token = parse_qs(parts.query)["t"][0]
            self.conn = http.client.HTTPConnection(
                parts.hostname, parts.port, timeout=60
            )
            self.process = psutil.Process(self.proc.pid)
        except BaseException:
            self.close()
            raise

    def request(self, method: str, endpoint: str, body: dict | None = None) -> bytes:
        assert self.conn is not None
        raw = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if raw is not None else {}
        self.conn.request(method, f"{self.base}{endpoint}?t={self.token}", raw, headers)
        resp = self.conn.getresponse()
        data = resp.read()
        if resp.status != 200:
            raise click.ClickException(
                f"{method} {endpoint} HTTP {resp.status}: {data[:200]!r}"
            )
        return data

    def post_event(self, event: dict) -> dict:
        data = json.loads(self.request("POST", "/api/event", event))
        if not data.get("ok"):
            raise click.ClickException(f"POST /api/event refused: {data}")
        return data["event"]

    def cpu_ms(self) -> float:
        times = self.process.cpu_times()
        return (times.user + times.system) * 1000

    def close(self) -> None:
        if self.conn is not None:
            self.conn.close()
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()


def _map_strings(value, fn: Callable[[str], str], *, keys: bool = False):
    if isinstance(value, dict):
        return {
            (fn(k) if keys else k): _map_strings(v, fn, keys=keys)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [_map_strings(v, fn, keys=keys) for v in value]
    return fn(value) if isinstance(value, str) else value


def _strings(value, path: tuple = ()) -> Iterator[tuple[tuple, str]]:
    if isinstance(value, dict):
        for k, v in value.items():
            yield from _strings(v, (*path, k))
    elif isinstance(value, list):
        for i, v in enumerate(value):
            yield from _strings(v, (*path, i))
    elif isinstance(value, str):
        yield path, value


def _activate_rest(page: Path, sources: list[str], server: _LiveServer) -> None:
    """Activate `sources[1:]` after revision 1, cloning intermediate artifacts from r2."""
    (page / "index.html").write_text(sources[1], encoding="utf-8")
    server.request("GET", "/api/state")
    if len(sources) == 2:
        return
    r2 = next(
        e for e in read_events(page) if e.get("revision") == 2 and "activation" in e
    )
    revs = page / "revisions"
    mhash = r2["activation"].split("-", 1)[1]
    tmpl = json.loads((revs / f"{mhash}.json").read_text("utf-8"))
    extra = []
    for rev, source in enumerate(sources[2:-1], start=3):
        html_b = source.encode("utf-8")
        html_h = hashlib.sha256(html_b).hexdigest()
        man_b = _json_line({**tmpl, "html": f"sha256:{html_h}"}).encode("utf-8")
        man_h = hashlib.sha256(man_b).hexdigest()[:16]
        (revs / f"{html_h}.html").write_bytes(html_b)
        (revs / f"{man_h}.json").write_bytes(man_b)
        ev = {
            **r2,
            "revision": rev,
            "activation": f"r{rev}-{man_h}",
            "id": f"v{rev:07x}",
        }
        ev.pop("seq", None)
        extra.append(_json_line(ev) + "\n")
    _append_jsonl(page, extra)
    (page / "index.html").write_text(sources[-1], encoding="utf-8")
    server.request("GET", "/api/state")


def _write_log(
    page: Path, commands: list[dict], rev: int, server: _LiveServer, env: dict[str, str]
) -> None:
    """Admit the first event of each shape via `bin/leaf` and rename copies for the rest."""
    admitted: dict[str, tuple[dict, dict]] = {}
    id_map: dict[str, str] = {}
    copies: list[str] = []
    agent_env = {**env, "LEAF_AGENT": "Codex", "LEAF_SESSION_ID": "bench"}

    def resolve(cmd: dict) -> dict:
        return {
            k: (id_map[v] if k in _ID_FIELDS and v in id_map else v)
            for k, v in cmd.items()
        }

    def admit(cmd: dict) -> dict:
        _append_jsonl(page, copies)
        rcmd, p = resolve(cmd), str(page)
        if rcmd.get("author", "user") == "user":
            payload = {k: v for k, v in rcmd.items() if k not in _BROWSER_STRIP}
            rec = server.post_event({"revision": rev, **payload})
        elif rcmd["kind"] == "reply":
            q = ["--question"] if rcmd.get("question") else []
            args = ["thread", "reply", p, rcmd["parent"], "--text", rcmd["text"], *q]
            rec = json.loads(_cli(agent_env, *args))
        elif rcmd["kind"] == "summary":
            args = [
                "thread",
                "summarize",
                p,
                "--from",
                rcmd["from"],
                "--through",
                rcmd["through"],
            ]
            rec = json.loads(_cli(agent_env, *args, "--text", rcmd["text"]))
        else:
            raise click.ClickException(f"unsupported bench event: {rcmd}")
        if "id" in cmd:
            id_map[cmd["id"]] = rec["id"]
        return rec

    for index, cmd in enumerate(commands):
        key = _json_line(_map_strings(cmd, lambda s: re.sub(r"\d+", "#", s)))
        if key not in admitted:
            admitted[key] = (resolve(cmd), admit(cmd))
            continue
        tmpl_cmd, tmpl_rec = admitted[key]
        rcmd = resolve(cmd)
        theirs = dict(_strings(rcmd))
        renames = {s: theirs[p] for p, s in _strings(tmpl_cmd) if p in theirs}
        copy = _map_strings(tmpl_rec, lambda s, r=renames: r.get(s, s), keys=True)
        copy.pop("seq", None)
        cid = copy["id"] = cmd.get("id") or f"e{index:07x}"
        if "id" in cmd:
            id_map[cmd["id"]] = cid
        copies.append(_json_line(copy) + "\n")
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
            companions = file_companions(authored)
            if collection.files:
                collection.files(authored, n, ROOT)
            sources = collection.sources(n)
            shutil.copytree(template, page, symlinks=True)
            if companions.page.is_dir():
                shutil.copytree(companions.page, page / "page")
            (page / "index.html").write_text(sources[0], encoding="utf-8")
            if companions.editable.is_dir():
                files = page / "files"
                shutil.copytree(companions.editable, files)
                for binding, path in file_bindings(authored).items():
                    _cli(env, "file", "bind", str(page), binding, str(files / path))
            for src_name, value in collection.data(n).items():
                data = json.dumps(value)
                _cli(env, "data", "set", str(page), src_name, input_text=data)
            server = _LiveServer(page, env)
            stack.callback(server.close)
            server.request("GET", "/api/state")
            if len(sources) > 1:
                _activate_rest(page, sources, server)
            _write_log(page, collection.log(n), len(sources), server, env)
            pages[n], servers[n], revisions[n] = page, server, len(sources)
            held[n] = len(read_events(page))

        def cli_pair(n: int) -> dict[str, float]:
            p = str(pages[n])
            return {
                "delivery": _cli_cpu_ms(env, "wait", p, allow_down=True),
                "cold": _cli_cpu_ms(env, "page", "state", p),
            }

        cli_least = lowest((n, cli_pair(n)) for _, n in interleaved(rounds, sizes))
        state_call = lambda _n, s: s.request("GET", "/api/state")
        state_least = _measure_http(servers, sizes, rounds, "state", state_call)
        append_call = lambda n, s: s.post_event(
            {"kind": "comment", "revision": revisions[n], "text": "Bench comment."}
        )
        append_least = _measure_http(servers, sizes, rounds, "append", append_call)
    return [
        {"n": n, "events": held[n], **state_least[n], **append_least[n], **cli_least[n]}
        for n in sizes
    ]


def bench_server(
    pages: Sequence[str], sizes: list[int], rounds: int | None, _run: Path | None = None
) -> dict:
    """Measure each Bun server path on each generated page, echo its table with
    fitted growth exponents, and return the rows."""
    rounds = rounds or SERVER_ROUNDS
    header = f"Bun server paths, least CPU of {rounds} rounds ({HTTP_REPEATS} HTTP repeats)\n"
    click.echo(header)
    results = {}
    with tempfile.TemporaryDirectory(prefix="leaf-bench-server-") as scratch:
        root, template = Path(scratch), Path(scratch) / "_init"
        pkgs = json.loads(DEFAULT_PACKAGES.read_text(encoding="utf-8"))
        pkg_flags = [arg for pkg in pkgs for arg in ("--package", pkg)]
        _cli(_env(root), "page", "init", *pkg_flags, str(template))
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
                msg = f"  click: append takes {at['append']:.0f} ms at {REFERENCE}, over {BUDGET_MS} ms"
                click.echo(msg)
            click.echo()
    return results
