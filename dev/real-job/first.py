"""The first review only: one change, asked of several sides at once, and nobody answers.

    uv run --frozen python dev/real-job/first.py lsp-direct-proxy 1 plain today

A side is `plain`, or a version of Leaf in `LEAVES`. Each gets the rig's own request in a
session of its own (`side.py`), at the same moment, on a checkout, home and Leaf state made
for it. A side ends when its agent has been idle for `QUIET` seconds with no shell of its
own running, when it shows its user a menu, or `LIMIT` seconds after the request.

A run leaves `.tmp/real-job/runs/first-JOB-ROUND-SIDE/A`, laid out as `run.py` leaves a
side, so `score.py`, `review.py` and `costs.py` read it. `page-end.txt` is the page's words
with every disclosure open, and `end.json` says how the side ended.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import run as rig
from review import spoken
from score import at, lines

from leaf_dev.browser import headless_shell
from leaf_dev.sandbox import stop_left_running

LEAVES = {
    "today": "b0cf5fb815e379dec9f25aed22c633b90a490733",
    "none": "0a72098e1075565818871c214dff829d3c6d051d",
    "checks": "6b10344bd85e631ddcd18ccbaf849313d113a034",
    "half": "c59d0d6fe41079fb48be5fa0915f5a94fdc526c4",
    "apart": "026bad92e0b4b4053edf609cf0428bb0ce4752a2",
    "author": "994257a2b8627dbadf3d5e09570c94967fdf9b43",
    "live": "72f91d077fcb4876bdf19681928807949d06f2b2",
}
QUIET, LIMIT = 60, 25 * 60
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)")
# What Claude Code's status lines say while something it started still runs.
RUNNING = re.compile(
    r"\b\d+ (?:background )?(?:shell|monitor|agent|task|command|workflow)s?\b"
    r"(?: still)?(?: running)?"
)
ADDRESS = re.compile(r"http://(?:127\.0\.0\.1|localhost):\d+/[\w/?=&#.-]*")


def last_screen(side: rig.Side) -> str:
    screens = side.evidence / "screens.jsonl"
    if not screens.exists():
        return ""
    whole = [x for x in screens.read_text().split("\n")[:-1] if x]
    return ANSI.sub("", json.loads(whole[-1])["screen"]) if whole else ""


def left_running(side: rig.Side) -> bool:
    foot = [x for x in last_screen(side).splitlines() if x.strip()][-2:]
    return any(RUNNING.search(line) for line in foot)


def page_at_end(side: rig.Side) -> None:
    """The words and a picture of each page whose address the terminal showed."""
    found = []
    for screen in lines(side.evidence / "screens.jsonl"):
        found += ADDRESS.findall(ANSI.sub("", screen["screen"]))
    for entry in lines(side.desk / "chat.jsonl"):
        found += ADDRESS.findall(entry["text"])
    seen, text = set(), []
    with headless_shell() as browser:
        for address in sorted(set(found), key=len, reverse=True):
            port = re.search(r":(\d+)", address)[1]
            if port in seen:
                continue
            tab = browser.new_page(viewport={"width": 1280, "height": 800})
            try:
                answer = tab.goto(address, timeout=30_000)
                if not answer or not answer.ok:
                    continue
                tab.wait_for_timeout(3000)
                seen.add(port)
                tab.screenshot(path=str(side.out / f"page-{len(seen)}.png"),
                               full_page=True)  # fmt: skip
                tab.evaluate(
                    "document.querySelectorAll('details').forEach(d => d.open = true)"
                )
                tab.wait_for_timeout(800)
                text.append(tab.evaluate("document.body.innerText"))
            except Exception as error:
                text.append(f"[{type(error).__name__}]")
            finally:
                tab.close()
    (side.out / "page-end.txt").write_text("\n\n=====\n\n".join(text))
    (side.out / "ports.json").write_text(json.dumps(sorted(seen)))


def play(side: rig.Side, words: str) -> dict:
    # Renamed into place, since `side.py` reads a request as soon as it sees one.
    request = side.desk / "in" / "request.json"
    draft = side.desk / "request.draft"
    draft.write_text(json.dumps({"say": words}))
    draft.rename(request)
    asked = time.time()
    quiet = None
    how = "limit"
    began = False
    while time.time() - asked < LIMIT:
        time.sleep(1)
        if side.process.poll() is not None:
            how = "rig failed"
            break
        status = json.loads((side.desk / "status.json").read_text())
        if status["menu"]:
            (side.out / "menu.txt").write_text(status["menu"])
            how = "asked"
            break
        if status["state"] == "exited":
            how = "exited"
            break
        began = began or status["state"] not in ("idle", None)
        if status["state"] != "idle" or not began or left_running(side):
            quiet = None
            continue
        quiet = quiet or time.time()
        if time.time() - quiet > QUIET:
            how = "idle"
            break
    ended = quiet if how == "idle" else time.time()
    return {"asked": asked, "ended": ended, "how": how, "seen_until": time.time()}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job")
    parser.add_argument("round")
    parser.add_argument("sides", nargs="*", help="none only fills the job's cache")
    args = parser.parse_args()
    job = json.loads((rig.HERE / "jobs.json").read_text())[args.job]
    words = rig.request(args.job)
    root = Path("/tmp/work-review")
    root.mkdir()
    sides: dict[str, rig.Side] = {}
    mounted: list[Path] = []
    try:
        rig.project(args.job, job)
        labels = dict(zip("ABCD", args.sides or ["fill"], strict=False))
        for label in labels:
            (root / label).mkdir()
        # A build folder too big to copy for each side: each writes to a layer of its own.
        built = rig.SCRATCH / "cache" / args.job / "target"
        for label in labels if built.exists() else ():
            over = {n: root / label / n for n in ("upper", "layer", "work/target")}
            for made in over.values():
                made.mkdir(parents=True)
            subprocess.run(
                ["mount", "-t", "overlay", "overlay", "-o",
                 f"lowerdir={built},upperdir={over['upper']},workdir={over['layer']}",
                 str(over["work/target"])], check=True, timeout=60,
            )  # fmt: skip
            mounted.append(over["work/target"])
        with ThreadPoolExecutor() as all_of_them:
            list(all_of_them.map(
                lambda label: rig.check_out(root / label, args.job, job), labels
            ))  # fmt: skip
        if not args.sides:
            return 0
        for label, name in labels.items():
            out = rig.SCRATCH / "runs" / f"first-{args.job}-{args.round}-{name}"
            out.mkdir(parents=True)
            leaf = None if name == "plain" else rig.leaf_payload(LEAVES[name])
            kind = "plain" if name == "plain" else "leaf"
            side = rig.Side(label, kind, root / label, out, leaf, job)
            sides[name] = side
        time.sleep(5)
        with ThreadPoolExecutor() as all_of_them:
            ends = dict(zip(sides, all_of_them.map(
                lambda name: play(
                    sides[name], words if name == "plain" else f"{words} Use Leaf."
                ), sides), strict=True))  # fmt: skip
        for name, side in sides.items():
            end = ends[name]
            (side.out / "end.json").write_text(json.dumps(end | {"beside": args.sides}))
            if name != "plain":
                page_at_end(side)
            print(name, end["how"], round(end["ended"] - end["asked"]), "s")
        return 0
    finally:
        for side in sides.values():
            side.close()
            # Every reader of a run looks for a side called A or B.
            if side.label != "A":
                side.out.rename(side.out.parent / "A")
        stop_left_running(root)
        for place in mounted:
            subprocess.run(["umount", "-l", str(place)], check=True, timeout=60)
        shutil.rmtree(root, ignore_errors=True)


def reviewed(at_run: Path) -> tuple[float, float]:
    end = json.loads((at_run / "A/end.json").read_text())
    said = next(e for e in spoken(at_run, "A") if e["from"] == "person")
    return at(said["at"]), end["ended"]


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main())
