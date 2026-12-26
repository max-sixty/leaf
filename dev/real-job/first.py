"""Play only the first review of a change, with several sides under the same load.

    uv run --frozen python dev/real-job/first.py prepare JOB ROUND [SIDES]
    uv run --frozen python dev/real-job/first.py play JOB ROUND plain today

`prepare` makes the named sides' (or every side's) checkout, home and Leaf. `play` starts the named sides together,
sends each the rig's review request (`run.py`, `REVIEW`) and nothing more, and stops each one
when its agent has been idle for 45 seconds with no command or subagent running, or 25
minutes after the request. No person and no browser takes part: the page is opened once, after
the end, to keep the words a person could read on it.
"""

import argparse
import json
import os
import re
import shutil
import signal
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import psutil
from run import HERE, SCRATCH, Side, check_out, leaf_payload, project, request

from leaf_dev.browser import headless_shell
from leaf_dev.sandbox import stop_left_running
from leaf_dev.serving import STOP_SIGNALS, terminated

LEAF = {
    "today": "b0cf5fb815e379dec9f25aed22c633b90a490733",
    "none": "0a72098e1075565818871c214dff829d3c6d051d",
    "checks": "6b10344bd85e631ddcd18ccbaf849313d113a034",
    "apart": "026bad92e0b4b4053edf609cf0428bb0ce4752a2",
    "named": "3b26053edc29906a303f5f0bc07203bc69cdd789",
    "author": "994257a2b8627dbadf3d5e09570c94967fdf9b43",
    "live": "72f91d077fcb4876bdf19681928807949d06f2b2",
}
SIDES = ("plain", *LEAF)
LIMIT, QUIET = 25 * 60, 45


def job_of(name: str) -> dict:
    return json.loads((HERE / "jobs.json").read_text())[name]


def at_of(name: str, number: str) -> Path:
    return SCRATCH / "roots" / f"{name}-{number}.json"


def prepare(name: str, number: str, sides: list[str]) -> None:
    job = job_of(name)
    root = Path(tempfile.mkdtemp(prefix="work-")).resolve()
    for side in sides:
        if side in LEAF:
            leaf_payload(LEAF[side])
    project(name, job)
    # Which letter a side has says nothing to the session about what it is.
    roots = {
        side: str(root / letter) for side, letter in zip(sides, "ABCDE", strict=False)
    }

    def make(side: str) -> None:
        Path(roots[side]).mkdir()
        check_out(Path(roots[side]), name, job)

    with ThreadPoolExecutor(2) as two:
        list(two.map(make, sides))
    at_of(name, number).parent.mkdir(parents=True, exist_ok=True)
    at_of(name, number).write_text(json.dumps(roots, indent=1))


def watch_saves(root: Path, out: Path, stop: threading.Event) -> None:
    """Every version of each page's own files, by the time it was seen."""
    pages, seen = root / "home/.local/state/leaf/pages", {}
    skip = {"runtime", "vendor", "widgets"}
    while not stop.wait(0.3):
        for at, below, names in os.walk(pages):
            below[:] = [each for each in below if each not in skip]
            for file in (Path(at) / each for each in names):
                try:
                    if file.suffix not in (".html", ".json", ".jsonl", ".css", ".js"):
                        continue
                    changed = file.stat().st_mtime
                    if seen.get(file) == changed:
                        continue
                    where = str(file.relative_to(pages)).replace("/", "~")
                    shutil.copy(file, out / f"{changed:.2f}__{where}")
                    seen[file] = changed
                except OSError:
                    continue


def commands_left(root: Path) -> list[str]:
    """The shell commands a session still has running, Leaf's own watch and server apart."""
    left = []
    for process in psutil.process_iter(["cmdline", "environ"]):
        words = " ".join(process.info["cmdline"] or [])
        home = (process.info["environ"] or {}).get("HOME", "")
        if home.startswith(str(root)) and "shell-snapshots" in words:
            left.append(words[-200:])
    return left


def agents_left(root: Path) -> list[str]:
    """The background subagents at work, or whose last end the session hasn't been told of. A
    message starts one again after it has ended, so each is judged by its latest records."""
    started, told, left = set(), {}, []
    for file in root.glob("home/.claude/projects/*/*.jsonl"):
        for line in file.read_text(errors="replace").splitlines():
            if "async_launched" in line:
                started.update(re.findall(r'"agentId":\s*"([\w-]+)"', line))
            if "<task-notification>" in line and line.endswith("}"):
                when = json.loads(line).get("timestamp") or ""
                for each in re.findall(r"<task-id>([\w-]+)</task-id>", line):
                    told[each] = max(told.get(each, ""), when)
    for each in sorted(started):
        last = ""
        for file in root.glob(
            f"home/.claude/projects/*/*/subagents/agent-{each}.jsonl"
        ):
            for line in file.read_text(errors="replace").splitlines():
                record = json.loads(line) if line.endswith("}") else {}
                if record.get("type") in ("assistant", "user"):
                    last = max(last, record["timestamp"])
        if each not in told or told[each] < last:
            left.append(each)
    return left


def one(kind: str, root: Path, out: Path, job: dict, asked: str) -> None:
    leaf = kind != "plain"
    side = Side(
        kind, "leaf" if leaf else "plain", root, out,
        leaf_payload(LEAF[kind]) if leaf else root, job,
    )  # fmt: skip
    saves, stop = out / kind / "saves", threading.Event()
    saves.mkdir()
    watching = threading.Thread(target=watch_saves, args=(root, saves, stop))
    watching.start()
    ended = "limit"
    try:
        side.put(f"{asked} Use Leaf." if leaf else asked)
        start, quiet = time.monotonic(), None
        while time.monotonic() - start < LIMIT:
            time.sleep(1)
            state = json.loads((side.desk / "status.json").read_text())["state"]
            if state == "exited":
                ended = "exited"
                break
            written = max(
                (
                    f.stat().st_mtime
                    for f in root.glob("home/.claude/projects/**/*.jsonl")
                ),
                default=time.time(),
            )
            still = state != "idle" or commands_left(root) or agents_left(root)
            quiet = None if still else quiet or time.monotonic()
            if (
                quiet
                and time.monotonic() - quiet > QUIET
                and time.time() - written > QUIET
            ):
                ended = "idle"
                break
        (out / kind / "ended.json").write_text(json.dumps(
            {"by": ended, "at": time.time(), "left": commands_left(root)}
        ))  # fmt: skip
        if leaf:
            read_pages(root, out / kind)
    finally:
        stop.set()
        watching.join()
        side.close()


def read_pages(root: Path, out: Path) -> None:
    """The page's words as a person who opened it now, and opened every part, reads them."""
    screens = [
        json.loads(x)
        for x in (root / "evidence/screens.jsonl").read_text().splitlines()
    ]
    chat = (root / "desk/chat.jsonl").read_text()
    found = re.findall(
        r"http://(?:127\.0\.0\.1|localhost|\[::1\]|[\w.-]+):\d+/[^\s\"'\\)>\x1b`*]+",
        "\n".join([*(s["screen"].replace("\n", " ") for s in screens), chat]),
    )
    # A sentence can put its own full stop or comma straight after an address.
    found = [address.rstrip(".,;:") for address in found]
    (out / "addresses.json").write_text(json.dumps(sorted(set(found)), indent=1))
    urls = sorted(set(found), key=len, reverse=True)[:3]
    for number, url in enumerate(urls):
        try:
            with headless_shell() as browser:
                page = browser.new_page(viewport={"width": 1280, "height": 800})
                page.goto(url, timeout=60000)
                page.wait_for_timeout(3000)
                page.screenshot(path=str(out / f"page-{number}.png"), full_page=True)
                page.evaluate(
                    "document.querySelectorAll('details').forEach(d => d.open = true)"
                )
                page.wait_for_timeout(2000)
                (out / f"page-{number}.txt").write_text(
                    page.evaluate("document.body.innerText")
                )
        except Exception as error:
            (out / f"page-{number}-error.txt").write_text(str(error))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("what", choices=("prepare", "play"))
    parser.add_argument("job")
    parser.add_argument("round")
    parser.add_argument("sides", nargs="*", choices=(*SIDES, []))
    args = parser.parse_args()
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    if args.what == "prepare":
        prepare(args.job, args.round, args.sides or list(SIDES))
        return 0
    job, asked = job_of(args.job), request(args.job)
    # A build cache of each side's own would fill the disk, so no side has one.
    job["env"] = {**job["env"], "CCACHE_DISABLE": "1"}
    roots = json.loads(at_of(args.job, args.round).read_text())
    out = SCRATCH / "first" / f"{args.job}-{args.round}"
    out.mkdir(parents=True, exist_ok=True)
    try:
        with ThreadPoolExecutor() as together:
            list(
                together.map(
                    lambda k: one(k, Path(roots[k]), out, job, asked), args.sides
                )
            )
    finally:
        for kind in args.sides:
            stop_left_running(Path(roots[kind]))
            shutil.rmtree(roots[kind], ignore_errors=True)
    return 0


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main())
