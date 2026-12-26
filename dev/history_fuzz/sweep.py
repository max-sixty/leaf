"""Ends one command, or the page's server, at each of its file operations in turn, on a
page with a history behind it, and holds what follows to the driver's rules.

    uv run python dev/history_fuzz/sweep.py [--jobs 4] [--seconds 55] [STEP ...]"""

import argparse
import json
import os
import random
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import driver
import world

BEHIND = ["comment", "pick", "save", "reply", "ask", "task", "comment", "save"]
# Each step whose command, or whose server's answer, is ended partway.
COMMANDS = [
    "stamp",
    "replace",
    "state",
    "media",
    "layer",
    "ask",
    "add_to_thread",
    "agent_thread",
    "task",
    "answer",
    "wait",
    "replace_server",
    "stop",
]
SERVED = ["comment", "edit", "resolve", "pick", "undo", "draft", "type"]


def sweep(step, n, how, seed, session):
    rng = random.Random(seed)
    numbers = lambda: [rng.randrange(10**6) for _ in range(12)]
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": session, "pi": False, "kills": 0})
    armed = []
    try:
        h.w.leaf("page", "init", h.w.page)
        h.saved = h.source
        h.write(h.source.files())
        for name in BEHIND + (["wait"] if step == "answer" else []):
            getattr(h, f"step_{name}")(driver.Pick(numbers()))

        def once(p):
            armed.append(1)
            return len(armed) == 1

        h.kill_of = lambda p: {"kill": (n, how)} if once(p) else {}
        if step in SERVED:
            h.arm = lambda p: (n, how) if once(p) else None
        before = h.kills
        getattr(h, f"step_{step}")(driver.Pick(numbers()))
        fired = h.kills > before
        h.kill_of, h.arm = lambda p: {}, lambda p: None
        h.check()
        for name in ("save", "comment", "stamp"):
            getattr(h, f"step_{name}")(driver.Pick(numbers()))
        left = h.end()
        if h.noted:
            raise h.noted[0]
        return fired, left, None
    except driver.Fault as fault:
        return True, [], str(fault)[:1500]
    except Exception as error:
        return True, [], f"driver: {error!r}"[:1500]
    finally:
        h.close_tab()
        h.w.close()
        import shutil

        shutil.rmtree(root, ignore_errors=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--seconds", type=float, default=55)
    parser.add_argument("--operations", type=int, default=80)
    parser.add_argument("steps", nargs="*", default=COMMANDS + SERVED)
    options = parser.parse_args()
    world.preload()
    work = [
        (step, how, seed, session)
        for step in options.steps
        for seed, session in ((1, False), (2, True))
        for how in ("after", "half", "short")
    ]
    random.Random(0).shuffle(work)
    until = time.monotonic() + options.seconds
    for job in range(options.jobs):
        if not os.fork():
            for step, how, seed, session in work[job :: options.jobs]:
                for n in range(1, options.operations + 1):
                    if time.monotonic() > until:
                        break
                    fired, left, fault = sweep(step, n, how, seed, session)
                    print(
                        json.dumps([[step, n, how, seed, session], fired, left, fault]),
                        flush=True,
                    )
                    if not fired:
                        break
            os._exit(0)
    for _ in range(options.jobs):
        os.wait()


main()
