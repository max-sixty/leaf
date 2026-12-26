"""Play the first review alone, on several sides at the same time, with nobody answering.

    uv run --frozen python dev/real-job/first.py ase-incar --round 1 --sides plain,today,none,checks

Each side is `run.py`'s own session in a checkout, home and state folder of its own. All are
sent the request at the same moment. A side ends once its agent has been idle for 20 seconds
with no background work left, or shows a menu, or 25 minutes after the request. What a run
leaves is under `.tmp/real-job/first/<job>-<round>/<side>-raw/`: `run.py`'s evidence, every
version of every page file in `saves/` named by its time, and `page.txt`, the page's words as
a browser holds them at the end, with its disclosures open.
"""

import argparse
import json
import os
import re
import shutil
import signal
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from run import HERE, REVIEW, SCRATCH, Side, check_out, leaf_payload, project
from score import at

from leaf_dev.browser import headless_shell
from leaf_dev.sandbox import stop_left_running
from leaf_dev.serving import STOP_SIGNALS, terminated

ARMS = {
    "plain": None,
    "today": "b0cf5fb815e379dec9f25aed22c633b90a490733",
    "none": "0a72098e1075565818871c214dff829d3c6d051d",
    "checks": "6b10344bd85e631ddcd18ccbaf849313d113a034",
}
LIMIT, QUIET = 25 * 60, 20
# Every word a page holds, in shadow roots and closed disclosures too.
WORDS = """() => {
  const out = [];
  const walk = (node) => {
    if (node.nodeType === 3) { if (node.data.trim()) out.push(node.data); return; }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/i.test(node.tagName || "")) return;
    const block = node.nodeType === 1
      && !/^(inline|contents)/.test(getComputedStyle(node).display);
    if (block) out.push("\\n");
    if (node.shadowRoot) walk(node.shadowRoot);
    else for (const kid of node.tagName === "SLOT" ? node.assignedNodes() : node.childNodes)
      walk(kid);
    if (block) out.push("\\n");
  };
  walk(document.body);
  return out.join("").replace(/[ \\t]+/g, " ").replace(/\\s*\\n\\s*/g, "\\n");
}"""


def waiting(home: Path) -> set[str]:
    """The background commands and agents the transcript says are still at work."""
    begun, ended = set(), ""
    for path in home.glob(".claude/projects/*/*.jsonl"):
        for line in path.read_bytes().split(b"\n")[:-1]:
            record = json.loads(line)
            result = record.get("toolUseResult")
            if isinstance(result, dict):
                if name := result.get("backgroundTaskId"):
                    begun.add(name)
                if result.get("status") == "async_launched" and result.get("agentId"):
                    begun.add(result["agentId"])
            text = line.decode()
            if "task-notification" in text or '"name":"TaskStop"' in text:
                ended += text
    return {name for name in begun if name not in ended}


def watch(side: Side, out: Path, asked: float) -> None:
    """Keep every version of the side's pages, and return when its review is over."""
    saves, held, quiet, why = out / "saves", {}, None, "the time limit"
    saves.mkdir()
    pages, work = side.root / "home/.local/state/leaf/pages", side.root / "work"
    while time.time() - asked < LIMIT:
        for file in (
            *pages.glob("*/index.html"),
            *work.glob(".leaf/*/index.html"),
            *work.glob("*.html"),
        ):
            try:
                saved = file.stat().st_mtime
                if held.get(file) != saved:
                    name = f"{saved - asked:07.1f}-{file.parent.name}.html"
                    shutil.copy(file, saves / name)
                    held[file] = saved
            except FileNotFoundError:
                continue
        status = json.loads((side.desk / "status.json").read_text())
        working = status["state"] not in ("idle", "exited") and not status["menu"]
        if working or time.time() - asked < 15 or waiting(side.root / "home"):
            quiet = None
        else:
            quiet = quiet or time.time()
            if time.time() - quiet > QUIET:
                why = "a menu" if status["menu"] else status["state"]
                break
        time.sleep(0.5)
    left = sorted(waiting(side.root / "home"))
    (out / "ended.json").write_text(
        json.dumps(
            {"why": why, "at": quiet or time.time(), "asked": asked, "left": left}
        )
    )


def read_pages(out: Path, desk: Path) -> None:
    """The words and a picture of each address the agent gave, as the page stands now."""
    said = (desk / "chat.jsonl").read_text()
    address = r"http://(?:127\.0\.0\.1|localhost):\d+/[^\s\"\\)>*`]+"
    texts = []
    with headless_shell() as browser:
        for number, found in enumerate(dict.fromkeys(re.findall(address, said))):
            tab = browser.new_page(viewport={"width": 1280, "height": 800})
            try:
                tab.goto(found, timeout=30000)
                tab.wait_for_timeout(2500)
                tab.screenshot(path=str(out / f"page-{number}.png"), full_page=True)
                texts.append(tab.evaluate(WORDS))
            except Exception as error:  # said in the evidence, so the run is kept
                texts.append(f"(could not be opened: {type(error).__name__})")
            tab.close()
    # Two addresses of one page hold the same words.
    (out / "page.txt").write_text("\n\n=====\n\n".join(dict.fromkeys(texts)))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job")
    parser.add_argument("--round", required=True)
    parser.add_argument("--sides", default=",".join(ARMS))
    args = parser.parse_args()
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    job = json.loads((HERE / "jobs.json").read_text())[args.job]
    out = SCRATCH / "first" / f"{args.job}-{args.round}"
    out.mkdir(parents=True, exist_ok=True)
    root = Path("/tmp/work-review")
    root.mkdir()
    kinds = dict(zip("ABCD", args.sides.split(","), strict=False))
    sides: dict[str, Side] = {}
    done = threading.Event()

    def load() -> None:
        with (out / f"load-{'-'.join(kinds.values())}.jsonl").open("w") as kept:
            while not done.wait(1):
                now = [round(time.time(), 1), os.getloadavg()[0]]
                kept.write(json.dumps(now) + "\n")

    def start(label: str) -> None:
        kind = kinds[label]
        arm = ARMS[kind]
        sides[label] = Side(
            f"{kind}-raw", "leaf" if arm else "plain", root / label, out,
            leaf_payload(arm) if arm else root, job,
        )  # fmt: skip

    def play(label: str) -> None:
        side = sides[label]
        words = REVIEW.format(target=job["target"])
        side.put(words if side.kind == "plain" else f"{words} Use Leaf.")
        first = json.loads((side.desk / "chat.jsonl").read_text().splitlines()[0])
        watch(side, side.out, at(first["at"]))

    try:
        for label in kinds:
            (root / label).mkdir()
        project(args.job, job)
        with ThreadPoolExecutor() as many:
            list(many.map(lambda label: check_out(root / label, args.job, job), kinds))
            list(many.map(start, kinds))
            time.sleep(3)
            threading.Thread(target=load, daemon=True).start()
            list(many.map(play, kinds))
        done.set()
        for side in sides.values():
            if side.kind == "leaf":
                read_pages(side.out, side.desk)
        return 0
    finally:
        done.set()
        for side in sides.values():
            side.close()
        stop_left_running(root)
        shutil.rmtree(root, ignore_errors=True)
        print("ended", args.job, args.round, args.sides)


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main())
