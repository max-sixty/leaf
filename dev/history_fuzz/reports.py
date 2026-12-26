"""Does the agent hear each report its workers make, and does the page keep it?

    python3 dev/history_fuzz/reports.py [ROUNDS] [--seed N]

Each round, some workers run `leaf page report` on tasks of the page at the same moment as
the agent waits, stamps a version that writes the reports it has read into the markup, and
the page's server is killed. Bundled packages have no widget that takes a report, so the
page uses the tests' `work` package."""

import argparse
import collections
import json
import os
import random
import re
import shutil
import signal
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import driver
import world

WORK = HERE.parents[1] / "tests" / "fixtures" / "packages" / "work"
STATES = ["planned", "active", "blocked", "review", "stalled", "done"]


def markup(status):
    tasks = "".join(f'<lf-test-task id="{i}" label="{i}" status="{s}"></lf-test-task>' for i, s in status.items())
    return (
        '<!doctype html><html lang="en"><head><title>Work</title></head><body><main><h1>Work</h1>'
        f'<lf-test-tasks id="all">{tasks}</lf-test-tasks></main></body></html>'
    )


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("rounds", type=int, nargs="?", default=15)
    ask.add_argument("--seed", type=int, default=120000000)
    a = ask.parse_args()
    rng, ran, wrong = random.Random(a.seed), collections.Counter(), []
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    w, handed, count = h.w, collections.Counter(), 0
    saved = {f"t{n}": "planned" for n in range(5)}
    said, unsure = {}, set()

    def log():
        return [json.loads(line) for line in (w.page / "events.jsonl").read_text().splitlines()]

    def waited(ran_wait, killed):
        if ran_wait.code:
            ran["waits ended"] += 1
            if killed:
                unsure.update(e["id"] for e in log() if e["kind"] == "report")
            return
        ran["waits"] += 1
        for batch in ran_wait.json["batches"]:
            for e in batch["events"]:
                if e["kind"] == "report":
                    handed[e["id"]] += 1
                    told[e["widget"]] = e["id"], e["detail"]["value"]
        ack = w.leaf("delivery", "ack", ran_wait.json["id"])
        if ack.code:
            wrong.append(f"an acknowledgement failed: {ack!r}"[:400])

    told = {}
    try:
        shutil.copytree(WORK, w.root / "work")
        made = w.leaf("page", "init", w.page, "--package", "./work")
        if made.code:
            sys.exit(repr(made))
        (w.page / "index.html").write_text(markup(saved))
        w.leaf("server", "start", w.page)
        for turn in range(a.rounds):
            if not w.server_pid():
                w.leaf("server", "start", w.page)
            begun = []
            for _ in range(1 + rng.randrange(4)):
                count += 1
                task, value = rng.choice([*saved]), rng.choice(STATES)
                begun.append((task, value, w.begin("page", "report", w.page, task, "status", f"value={value}")))
            wait = w.begin("wait", w.page) if rng.random() < 0.7 else None
            if rng.random() < 0.3 and (pid := w.server_pid()):
                time.sleep(rng.random())
                try:
                    os.kill(pid, signal.SIGKILL)
                    ran["servers killed"] += 1
                except ProcessLookupError:
                    pass
            for task, value, one in begun:
                killed = rng.random() < 0.15
                done = w.finish(one, kill_after=rng.random() * 0.5 if killed else None)
                ran["reports killed" if done.code < 0 else "reports"] += 1
                if done.code == 0:
                    said[done.json["id"]] = task, value
                elif done.code > 0:
                    wrong.append(f"a report was refused: {done!r}"[:600])
            if wait:
                killed = rng.random() < 0.3
                try:
                    waited(w.finish(wait, timeout=20, kill_after=rng.random() if killed else None), killed)
                except AssertionError:
                    ran["waits with nothing due"] += 1
            if told and rng.random() < 0.5:
                # The agent writes into the markup what it has read, and stamps it.
                saved |= {task: value for task, (_, value) in told.items()}
                (w.page / "index.html").write_text(markup(saved))
                stamp = w.leaf("page", "stamp", w.page, "--text", f"Round {turn}")
                ran["stamps"] += stamp.code == 0
                ran["stamps refused"] += stamp.code != 0
            events = log()
            settled = {i for e in events if e["kind"] == "version" for i in e.get("settles", [])}
            newest = {e["widget"]: e for e in events if e["kind"] == "report"}
            versions = [e for e in events if e["kind"] == "version"]
            for e in versions[-1:]:
                for task, r in newest.items():
                    if r["id"] in e.get("settles", []) and saved[task] != r["detail"]["value"]:
                        wrong.append(f"round {turn}: a version of {saved} settled {r['detail']} of {task}")
            state = w.leaf("page", "state", w.page, "--all").json
            shown = {r["target"]["id"]: r["detail"]["value"] for r in state["reports"] if r["disposition"] == "effective"}
            want = {e["widget"]: e["detail"]["value"] for e in events if e["kind"] == "report" and e["id"] not in settled}
            ran["states read"] += 1
            if shown != want:
                wrong.append(f"round {turn}: page state says {shown}, the log {want}")
            missing = [i for i in said if i not in {e["id"] for e in events}]
            if missing:
                wrong.append(f"round {turn}: reports that were taken and are gone: {missing}")
            unread = {i for i in settled if not handed[i] and i in said}
            if unread:
                ran["reports a version settled before the agent read them"] += len(unread)
        for _ in range(4):
            if not w.server_pid():
                w.leaf("server", "start", w.page)
            if all(handed[i] for i in said):
                break
            try:
                waited(w.finish(w.begin("wait", w.page), timeout=20), False)
            except AssertionError:
                break
        events = log()
        settled = {i for e in events if e["kind"] == "version" for i in e.get("settles", [])}
        # One that a version already says is settled, and may not be told again.
        if lost := [said[i] for i in said if not handed[i] and i not in settled]:
            wrong.append(f"{len(lost)} never reached the agent: {lost[:5]}")
        if twice := [i for i in said if handed[i] > 1 and i not in unsure]:
            wrong.append(f"{len(twice)} reached it twice: {[said[i] for i in twice][:5]}")
        ran["settled by a version"] = len(settled)
    finally:
        w.close()
        shutil.rmtree(root, ignore_errors=True)
    print(json.dumps(ran))
    for line in wrong:
        print("WRONG", line)
    sys.exit(bool(wrong))


if __name__ == "__main__":
    world.preload()
    main()
