"""Plays the saved histories on every core, and says which hold.

    uv run python dev/history_fuzz/saved.py [--jobs 4] [--out FILE] [--times N] [FILE ...]

Each line of `--out` is one play: the file, whether it held, the rule it broke and the
steps that really ran."""

import argparse
import json
import os
import re
import sys
import time
from collections import Counter
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import driver
import world


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--out", type=Path, default=Path("/tmp/history-fuzz-saved.jsonl"))
    parser.add_argument("--times", type=int, default=1)
    parser.add_argument("files", type=Path, nargs="*")
    options = parser.parse_args()
    files = options.files or sorted((HERE / "cases").glob("*.json"))
    work = [f for f in files for _ in range(options.times)]
    world.preload()
    options.out.write_text("")
    for job in range(options.jobs):
        if not os.fork():
            for file in work[job :: options.jobs]:
                began = time.monotonic()
                result = driver.play(json.loads(file.read_text()))
                row = {
                    "file": file.name,
                    "ok": result["ok"],
                    "rule": result.get("rule"),
                    "steps": result["steps"],
                    "took": round(time.monotonic() - began, 1),
                    "said": result.get("said", "")[:3000],
                    "really": dict(driver.REALLY),
                }
                with options.out.open("a") as f:
                    f.write(json.dumps(row) + "\n")
            os._exit(0)
    for _ in range(options.jobs):
        os.wait()
    rows = [json.loads(line) for line in options.out.read_text().splitlines()]
    really: Counter = Counter()
    for row in rows:
        really.update(row["really"])
        if not row["ok"]:
            said = re.sub(r"\s+", " ", row["said"])[:200]
            print(row["file"], row["rule"], "at", row["steps"], said)
    print(len(rows), "played", sum(r["ok"] for r in rows), "held", sum(r["steps"] for r in rows), "steps")
    print("really ran", dict(sorted(really.items())))


main()
