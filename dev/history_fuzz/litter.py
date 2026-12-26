"""Does stopping a page's server leave a temporary file behind?

    python3 dev/history_fuzz/litter.py [STOPS]

Each round serves the page, saves it, and runs `leaf server stop` up to 1.5 s later, then
counts the `.leaf-*` files left in the page's folder and the state home. Nothing is
killed.
"""

import random
import shutil
import sys
import tempfile
import time
from pathlib import Path

import driver
import world


def main():
    stops = int(next(iter(sys.argv[1:]), 12))
    waits = random.Random(90000000)
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    had, began = set(), 0
    try:
        h.w.leaf("page", "init", h.w.page)
        for n in range(stops):
            ran = h.w.leaf("server", "start", h.w.page)
            assert ran.code == 0, ran
            source = h.source.copy()
            source.paras["p0"] = [f"save {n}", "words"]
            for name, data in source.files().items():
                (h.w.page / name).parent.mkdir(parents=True, exist_ok=True)
                (h.w.page / name).write_bytes(data)
            time.sleep(waits.random() * 1.5)
            ran = h.w.leaf("server", "stop", h.w.page)
            assert ran.code == 0, ran
            while h.w.server_pid():
                time.sleep(0.05)
            left = {*world.staged(h.w.page), *world.staged(h.w.root / "state")} - had
            had |= left
            began += bool(left)
            print(f"stop {n}: {sorted(left) or 'nothing left'}", flush=True)
    finally:
        h.w.close()
        shutil.rmtree(root, ignore_errors=True)
    print(f"{began} of {stops} stops left a temporary file")


if __name__ == "__main__":
    world.preload()
    main()
