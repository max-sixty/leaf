"""An agent's editor saves a page several times in a second. Does the last save go live?

    python3 dev/history_fuzz/flurry.py [ROUNDS] [--tab] [--pairs]

Each round saves `index.html` five times, each in one move, 0 to 300 ms apart, and then
waits up to 15 seconds with nothing more written. `--tab` keeps a tab open, which reads
the page's state each time the page's news moves. The seed is fixed, so both sides are
given the same waits. `--pairs` saves twice a round, up to a quarter of a second apart, and
waits five.
"""

import json
import random
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path

import driver
import races
import world

WAIT = 15


def tab(h, over):
    """A tab: it reads the page's state when the news names a reading it doesn't hold."""
    feed = races.Feed(h.w)
    holds = None
    while not over.is_set():
        feed.read(time.monotonic() + 0.5)
        if feed.last and feed.last["reading"] != holds:
            holds = h.get("/api/state")[1]["reading"]


def main():
    rounds = int(next((a for a in sys.argv[1:] if a.isdigit()), 6))
    waits = random.Random(90000000)
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    stuck, pairs = 0, "--pairs" in sys.argv
    over = threading.Event()
    try:
        h.w.leaf("page", "init", h.w.page)
        h.saved = h.source
        h.write(h.source.files())
        h.serve()
        h.layer()
        h.state()
        if "--tab" in sys.argv:
            threading.Thread(target=tab, args=(h, over), daemon=True).start()
        for n in range(rounds):
            for i in range(2 if pairs else 5):
                source = h.saved.copy()
                source.paras["p0"] = [f"round {n}, save {i}", "words"]
                files = source.files()
                path = h.w.page / "index.html"
                fresh = path.with_name("index.html~")
                fresh.write_bytes(files["index.html"])
                fresh.replace(path)
                h.written, h.saved = files, source
                h.saves.append(source)
                time.sleep(waits.random() * 0.25 if pairs else waits.choice([0, 0, 0.02, 0.05, 0.1, 0.2, 0.3]))
            began = time.monotonic()
            while h.pending() is not None and time.monotonic() < began + (5 if pairs else WAIT):
                time.sleep(0.05)
                h.explain(())
            took = time.monotonic() - began
            if h.pending() is None:
                print(f"round {n}: live after {took:.1f} s", flush=True)
            else:
                stuck += 1
                then = "nor once the page is read"
                for after in ["PostToolBatch", "Stop", "the page is read"]:
                    if after == "the page is read":
                        h.state()
                    else:
                        payload = {"hook_event_name": after, "session_id": h.w.session, "prompt_id": "p1",
                                   "transcript_path": str(h.w.root / "transcript.jsonl"), "cwd": str(h.w.root)}
                        h.w.leaf("hook", "--harness", "claude-code", stdin=json.dumps(payload))
                    h.explain(())
                    if h.pending() is None:
                        then = f"it does once {after if ' ' in after else f'the {after} hook runs'}"
                        break
                print(f"round {n}: not live after {took:.1f} s; {then}", flush=True)
    finally:
        over.set()
        h.w.close()
        shutil.rmtree(root, ignore_errors=True)
    print(f"{stuck} of {rounds} last saves did not go live by themselves")
    sys.exit(bool(stuck))


if __name__ == "__main__":
    world.preload()
    main()
