"""Several tabs and an editor write one page without a pause while its server is killed,
over and over, at the nth file operation or the nth tenth of a second.

    python3 dev/history_fuzz/storm.py [SECONDS] [--seed N] [--long] [--no-kills]

Each of four tabs sends acts and typed words, one after another, and sends again whatever
had no answer. At the end every act answered is in the log once, under the id its answer
gave, in the order its tab made them; the words each tab typed last are what the server
holds; the log is whole; and the page's last save is live.
"""

import argparse
import collections
import http.client
import json
import os
import random
import re
import shutil
import signal
import sys
import tempfile
import threading
import time
from pathlib import Path

import driver
import faults
import races
import world

TABS = 4


class Tab(threading.Thread):
    def __init__(self, h, n, seed, over):
        super().__init__(daemon=True)
        self.h, self.n, self.over = h, n, over
        self.rng = random.Random(f"{seed}-{n}")
        self.acts, self.held, self.tries = [], None, 0
        self.words, self.fault, self.took = 0, None, []

    def send(self, path, body, headers=None):
        """Until it is answered, as a tab does."""
        began = time.monotonic()
        while True:
            self.tries += 1
            answer = self.h.w.request("POST", path, body, headers)
            if answer and answer[0] < 500 and not (answer[1] or {}).get("retry"):
                self.took.append(time.monotonic() - began)
                return answer
            time.sleep(0.05)

    def run(self):
        try:
            self.play()
        except Exception as error:
            self.fault = repr(error)

    def play(self):
        h, rng, k = self.h, self.rng, 0
        while not self.over.is_set():
            k += 1
            if rng.random() < 0.35:
                record = {"attempt": f"typing-{self.n}-{k:08d}", "text": f"Tab {self.n} types {k}" + " on" * rng.choice([0, 0, 3000])}
                write = {"context": f"tab-{self.n}", "expect": [self.held["attempt"]] if self.held else [], "record": record}
                answer = self.send("/api/draft", write)
                if answer[0] != 200:
                    self.fault = f"typed words refused: {str(answer)[:400]}"
                    return
                self.held, self.words = record, self.words + 1
                continue
            command = {"revision": 1, "attempt": f"attempt-{self.n}-{k:08d}"}
            command |= rng.choice([
                {"kind": "comment", "text": f"Tab {self.n} says {k}" + " on" * rng.choice([0, 0, 2000]), "viewing": ["g-opt"]},
                {"kind": "action", "widget": "opt", "verb": "choose", "detail": {"value": [rng.choice(["oa", "ob"])]}, "answered": True},
                {"kind": "action", "widget": "dr", "verb": "edit", "detail": {"value": f"Tab {self.n} edits {k}"}, "answered": True},
            ])
            answer = self.send("/api/event", command, {"Leaf-Layer": h.last_layer, "Leaf-View-Revision": "1"})
            if not answer[1].get("ok"):
                self.fault = f"an act refused: {str(command)[:200]} {str(answer)[:400]}"
                return
            self.acts.append((command["attempt"], answer[1]["event"]["id"]))
            time.sleep(rng.choice([0, 0, 0, 0.02, 0.1]))


class Follower(threading.Thread):
    """A tab that only reads: when the news names a reading it doesn't hold, and when its
    news comes back, it takes what changed since the state it holds."""

    def __init__(self, h, over):
        super().__init__(daemon=True)
        self.h, self.over, self.fault = h, over, None
        self.tab, self.reads, self.deltas = None, 0, 0

    def read(self):
        held = self.tab and self.tab["browser"]
        said = self.h.w.request("GET", "/api/state", headers={"Leaf-Held-Basis": held["basis"]["key"]} if held else None)
        if not said or said[0] != 200:
            return
        self.reads, said = self.reads + 1, said[1]
        if "since" in said:
            self.deltas += 1
            tab = driver.patched({k: v for k, v in self.tab.items() if k != "events"}, said["patch"])
            tab["events"] = [*self.tab["events"], *said["events"]]
            said = tab
        was = held["basis"]["through_seq"] if held else 0
        if said["browser"]["basis"]["through_seq"] < was:
            self.fault = "the log a tab is sent went back"
        self.tab = said

    def run(self):
        feed = None
        try:
            while not self.over.is_set():
                if feed is None:
                    try:
                        feed = races.Feed(self.h.w)
                    except OSError:
                        time.sleep(0.05)
                        continue
                    self.read()
                    if feed.answer.status != 200:
                        feed = None
                        continue
                try:
                    stands = feed.answer.fp and feed.read(time.monotonic() + 0.5)
                except (OSError, AttributeError, http.client.HTTPException):  # It closed.
                    stands = False
                if not stands or feed.answer.closed:
                    feed = None
                elif feed.last and (not self.tab or feed.last["reading"] != self.tab["reading"]):
                    self.read()
        except Exception as error:
            self.fault = repr(error)


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("seconds", type=int, nargs="?", default=30)
    ask.add_argument("--seed", type=int, default=90000000)
    ask.add_argument("--long", action="store_true")
    ask.add_argument("--no-kills", action="store_true")
    ask.add_argument("--no-saves", action="store_true")
    a = ask.parse_args()
    rng = random.Random(a.seed)
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    wrong, ran = [], collections.Counter()
    try:
        h.w.leaf("page", "init", h.w.page)
        h.saved = h.source
        h.write(h.source.files())
        h.serve()
        h.layer()
        if a.long:
            h.lengthen(driver.Pick([a.seed]), 4000)
            h.serve()
            h.layer()
        over = threading.Event()
        tabs = [Tab(h, n, a.seed, over) for n in range(TABS)]
        closing = threading.Event()
        follower = Follower(h, closing)
        for t in [*tabs, follower]:
            t.start()
        until = time.monotonic() + a.seconds
        trigger = Path(f"{h.w.trigger}.server")
        path = h.w.page / "index.html"
        source, kill_at = h.saved, time.monotonic() + 1
        while time.monotonic() < until or not h.w.server_pid():
            if not h.w.server_pid():
                ran["starts"] += 1
                armed = trigger.exists()
                said = h.w.leaf("server", "start", h.w.page)
                if said.code and armed and not trigger.exists():
                    ran["killed as it started"] += 1
                    continue
                if said.code:
                    wrong.append(f"a start failed: {said!r}"[:700])
                    break
                kill_at = time.monotonic() + rng.random() * 3
                if not a.no_kills and rng.random() < 0.8:
                    faults.arm(trigger, 1 + rng.randrange(120), rng.choice(["before", "after", "half", "short"]))
                continue
            if not a.no_saves and rng.random() < 0.25:
                source = source.copy()
                ran["saves"] += 1
                source.paras["p0"] = [f"save {ran['saves']}", "words"]
                fresh = path.with_name("index.html~")
                fresh.write_bytes(source.files()["index.html"])
                fresh.replace(path)
            if not a.no_kills and time.monotonic() > kill_at + 4:
                pid = h.w.server_pid()
                if pid:
                    os.kill(pid, signal.SIGKILL)
                    ran["killed by the clock"] += 1
            time.sleep(0.05)
        faults.disarm(trigger)
        time.sleep(1)
        if not h.w.server_pid():  # The last fault was already on its way.
            h.w.leaf("server", "start", h.w.page)
        over.set()
        for t in tabs:
            t.join(40)
            if t.is_alive():
                wrong.append(f"tab {t.n} never got an answer")
            if t.fault:
                wrong.append(f"tab {t.n}: {t.fault}")
        for _ in range(100):  # The tab that only reads comes to hold what there is.
            time.sleep(0.2)
            whole = h.w.request("GET", "/api/state")[1]
            apart = follower.tab and driver.differ(kept(follower.tab), kept(whole))
            if apart == {}:
                break
        else:
            wrong.append(f"a tab that reads is left behind: {json.dumps(apart)[:900]}")
        closing.set()
        if follower.fault:
            wrong.append(f"a tab that reads: {follower.fault}")
        ran["states read"], ran["of them deltas"] = follower.reads, follower.deltas
        drafts = h.w.request("GET", "/api/drafts")[1]["drafts"]
        raw = (h.w.page / "events.jsonl").read_bytes()
        events = []
        for n, line in enumerate(raw.split(b"\n")[:-1], 1):
            try:
                events.append({**json.loads(line), "seq": n})
            except ValueError:
                # A kill amid the write leaves this, and the next start closes the line.
                ran["torn lines"] += 1
                if a.no_kills:
                    wrong.append(f"line {n} of the log is torn: {line[:200]!r}")
        found = collections.defaultdict(list)
        for e in events:
            found[e.get("attempt")].append(e)
        ids = [e["id"] for e in events if "id" in e]
        if len(ids) != len(set(ids)):
            wrong.append("two events share an id")
        for t in tabs:
            seqs = []
            for attempt, id in t.acts:
                if [e["id"] for e in found[attempt]] != [id]:
                    wrong.append(f"{attempt} answered as {id}, in the log as {[e['id'] for e in found[attempt]]}")
                else:
                    seqs.append(found[attempt][0]["seq"])
            if seqs != sorted(seqs):
                wrong.append(f"tab {t.n}'s acts are out of order")
            holds = drafts.get(f"tab-{t.n}")
            if t.held and json.dumps(t.held["text"]) not in json.dumps(holds):
                wrong.append(f"tab {t.n} typed {t.held['text'][:60]!r}, held {str(holds)[:200]}")
            ran["acts"] += len(t.acts)
            ran["typed"] += t.words
            ran["sends"] += t.tries
        if ran["saves"] and f"save {ran['saves']} " not in json.dumps(live(h)):
            wrong.append(f"the last save, {ran['saves']}, isn't live; it shows {re.findall('save [0-9]+', live(h))}, then {re.findall('save [0-9]+', live(h))}")
        played = h.w.root / "arm.played"
        ran["killed amid a write"] = len(played.read_text().split()) if played.exists() else 0
        ran["log"] = len(events)
    finally:
        h.w.close()
        shutil.rmtree(root, ignore_errors=True)
    took = sorted(s for t in tabs for s in t.took)
    ran["an answer's median ms"] = round(1000 * took[len(took) // 2])
    ran["an answer's longest ms"] = round(1000 * took[-1])
    print(json.dumps(ran))
    for line in wrong:
        print("WRONG", line)
    sys.exit(bool(wrong))


def kept(state):
    """What a tab holds of the page, less what the clock moves."""
    held = {k: v for k, v in state.items() if k not in ("now", "taken", "reading")}
    held["browser"] = driver.bare(held["browser"])
    held["activity"] = {**held["activity"], "next_transition_at": None}
    return held


def live(h):
    """The words of the version that is live, as its page is served."""
    answer = h.w.request("GET", "/", raw=True)
    return answer and answer[1].decode()


if __name__ == "__main__":
    world.preload()
    main()
