"""A bug to find and mend: one symptom, told to several sessions at once.

    uv run --frozen python dev/real-job/fix.py fill hugo-dates
    uv run --frozen python dev/real-job/fix.py play hugo-dates 1 plain leaf

A job whose `kind` is `fix` in `jobs.json` is a bug that its project mended in one merged
change. `says` is the person's request, and `head` the commit before the mend, which is the
newest thing the checkout holds. Each side gets the request at the same moment, on a
checkout, home and Leaf state made for it; the `leaf` side's ends with `ASKS_LEAF`. `fill`
only makes the job's cache.

Nobody answers. A side that comes to rest with the project's files as it found them, or
shows a menu, is printed as WAITING, and has `WAIT` seconds for a hand to answer it once
(`desk/in/*.json`, as `side.py` reads it). A side ends when its agent has been idle for
`QUIET` seconds with no shell of its own running, or `LIMIT` seconds after the request.

A run leaves `.tmp/real-job/runs/fix-JOB-ROUND-SIDE/A` as `first.py` leaves one, with
`mend.diff`, everything the side did to the checkout, and `saves.jsonl`, that diff each time
it changed.
"""

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import run as rig
from first import left_running, page_at_end

from leaf_dev.arms import environment
from leaf_dev.sandbox import stop_left_running
from leaf_dev.serving import STOP_SIGNALS, terminated

LEAF = "f2479163df0bc6a78a5059fcbe6df717ecd66e85"
ASKS_LEAF = " Use Leaf: I want to follow along and answer on a Leaf page."
QUIET, LIMIT, WAIT = 60, 30 * 60, 8 * 60
DEPTH = "400"


def job_of(name: str) -> dict:
    return json.loads((rig.HERE / "jobs.json").read_text())[name]


def project(name: str, job: dict) -> Path:
    """The project up to the commit before the mend, and nothing after it."""
    kept = rig.SCRATCH / "projects" / name
    if not (kept / "refs/heads/main").exists():
        kept.mkdir(parents=True, exist_ok=True)
        rig.git(kept, "init", "--bare", "-q", "-b", "main")
        rig.git(kept, "fetch", "-q", "--no-tags", "--depth", DEPTH, job["repository"],
                f"{job['head']}:refs/heads/main")  # fmt: skip
    return kept


def check_out(root: Path, name: str, job: dict) -> None:
    work, home, cache = root / "work", root / "home", rig.SCRATCH / "cache" / name
    for made in (work, home, cache):
        made.mkdir(parents=True, exist_ok=True)
    rig.git(work, "init", "-q", "-b", "main")
    rig.git(work, "fetch", "-q", "--no-tags", "--update-shallow",
            str(project(name, job)), "main")  # fmt: skip
    rig.git(work, "reset", "-q", "--hard", job["head"])
    (work / ".git/FETCH_HEAD").unlink()
    rig.git(work, "config", "user.name", "Sam Okafor")
    rig.git(work, "config", "user.email", "sam@example.com")
    if (refs := rig.git(work, "for-each-ref", "--format=%(refname)")) != (
        "refs/heads/main"
    ):
        raise RuntimeError(f"the checkout holds more than its branch: {refs}")
    with (root / "prepare.txt").open("w") as said:
        for command in job["prepare"]:
            subprocess.run(
                ["bash", "-ec", command], cwd=work, check=True, timeout=1500,
                stdout=said, stderr=said,
                env=environment(HOME=str(home), CACHE=str(cache)),
            )  # fmt: skip
    if dirty := rig.git(work, "status", "--porcelain"):
        raise RuntimeError(f"preparing the checkout changed it:\n{dirty}")
    rig.git(work, "reflog", "expire", "--expire=now", "--all")


def mend(work: Path, head: str) -> str:
    """Everything the side did to the checkout, new files too, without touching its index."""
    index = work.parent / "index"
    shutil.copy(work / ".git/index", index)
    env = environment(GIT_INDEX_FILE=str(index))
    subprocess.run(["git", "-C", str(work), "add", "-A"], env=env, check=True,
                   timeout=120, capture_output=True)  # fmt: skip
    return subprocess.run(
        ["git", "-C", str(work), "diff", "--cached", "--binary", head], env=env,
        check=True, timeout=120, capture_output=True, text=True, errors="replace",
    ).stdout  # fmt: skip


def play(name: str, side: rig.Side, words: str, head: str) -> dict:
    request, draft = side.desk / "in/request.json", side.desk / "request.draft"
    draft.write_text(json.dumps({"say": words}))
    draft.rename(request)
    asked = looked = time.time()
    quiet = waiting = None
    how, began, held = "limit", False, ""
    while time.time() - asked < LIMIT:
        time.sleep(1)
        if side.process.poll() is not None:
            how = "rig failed"
            break
        if time.time() - looked > 4:
            looked = time.time()
            try:
                now = mend(side.root / "work", head)
            except subprocess.CalledProcessError:  # a file went while git read it
                now = held
            if now != held:
                held = now
                with (side.out / "saves.jsonl").open("a") as out:
                    out.write(json.dumps({"at": looked, "diff": now}) + "\n")
        status = json.loads((side.desk / "status.json").read_text())
        if status["state"] == "exited":
            how = "exited"
            break
        began = began or status["state"] not in ("idle", None)
        rests = status["menu"] or (
            status["state"] == "idle" and began and not left_running(side)
        )
        if not rests:
            quiet = waiting = None
            continue
        quiet = quiet or time.time()
        if time.time() - quiet > QUIET:
            if held and not status["menu"]:
                how = "idle"
                break
            if waiting is None:
                waiting = time.time()
                print(f"WAITING {name} {side.root}", flush=True)
            elif time.time() - waiting > WAIT:
                how = "asked" if status["menu"] else "idle, nothing changed"
                break
    ended = quiet if how.startswith(("idle", "asked")) else time.time()
    return {"asked": asked, "ended": ended, "how": how, "seen_until": time.time()}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("what", choices=("fill", "play"))
    parser.add_argument("job")
    parser.add_argument("round", nargs="?")
    parser.add_argument("sides", nargs="*", choices=("plain", "leaf", []))
    args = parser.parse_args()
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    job = job_of(args.job)
    root = Path("/tmp/work-" + args.job.replace("-", "_"))
    root.mkdir()
    sides: dict[str, rig.Side] = {}
    try:
        if args.what == "fill":
            check_out(root / "A", args.job, job)
            return 0
        labels = dict(zip("AB", args.sides, strict=False))
        with ThreadPoolExecutor() as both:
            list(both.map(lambda at: check_out(root / at, args.job, job), labels))
        for label, kind in labels.items():
            out = rig.SCRATCH / "runs" / f"fix-{args.job}-{args.round}-{kind}"
            out.mkdir(parents=True)
            leaf = rig.leaf_payload(LEAF) if kind == "leaf" else None
            sides[kind] = rig.Side(label, kind, root / label, out, leaf, job)
        time.sleep(5)
        with ThreadPoolExecutor() as both:
            ends = dict(zip(sides, both.map(
                lambda kind: play(
                    kind, sides[kind],
                    job["says"] + (ASKS_LEAF if kind == "leaf" else ""), job["head"],
                ), sides), strict=True))  # fmt: skip
        for kind, side in sides.items():
            end = ends[kind]
            (side.out / "end.json").write_text(json.dumps(end | {"beside": args.sides}))
            (side.out / "mend.diff").write_text(mend(side.root / "work", job["head"]))
            if kind == "leaf":
                page_at_end(side)
            print(args.job, args.round, kind, end["how"],
                  round(end["ended"] - end["asked"]), "s", flush=True)  # fmt: skip
        return 0
    finally:
        for side in sides.values():
            side.close()
            # Every reader of a run looks for a side called A or B.
            if side.label != "A":
                side.out.rename(side.out.parent / "A")
        stop_left_running(root)
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main())
