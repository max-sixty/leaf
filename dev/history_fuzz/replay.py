"""Plays every saved history once, several at a time, and says how each ended.

    python dev/history_fuzz/replay.py [--jobs 4] [--out DIR] [FILE ...]"""

import argparse
import json
import subprocess
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent


def play(path):
    history = json.loads(path.read_text())
    setup = history.get("setup", {})
    player = "reader.py" if "window" in setup else "driver.py"
    command = [sys.executable, str(HERE / player), "--replay", str(path)]
    try:
        ran = subprocess.run(command, capture_output=True, text=True, timeout=400)
        return path, player, ran.returncode, ran.stdout + ran.stderr[-1500:]
    except subprocess.TimeoutExpired as late:
        return path, player, "late", str(late.stdout)[-3000:]


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("files", nargs="*", type=Path)
    ask.add_argument("--jobs", type=int, default=4)
    ask.add_argument("--out", type=Path, default=Path("/tmp/replayed"))
    a = ask.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    ended = Counter()
    with ThreadPoolExecutor(a.jobs) as pool:
        for path, player, code, said in pool.map(play, a.files or sorted((HERE / "cases").rglob("*.json"))):
            ended[player, code] += 1
            (a.out / f"{path.stem}.txt").write_text(said)
            if code:
                print(path.stem, player, code, " | ".join(said.splitlines()[1:2])[:200], flush=True)
    print(dict(ended))


if __name__ == "__main__":
    main()
