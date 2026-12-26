"""Runs random ordinary histories against real `leaf` commands and a real page server,
and checks each step against `page_model.py`.

    uv run python dev/history_fuzz/driver.py --histories 200 --jobs 4 [--seed N]
    uv run python dev/history_fuzz/driver.py --replay FILE

A history is a list of steps, each a name and the numbers it chooses by, so a failing
one shrinks by leaving steps out. A failure is written beside `--out` as JSON."""

import argparse
import http.client
import json
import os
import random
import re
import signal
import socket
import sys
import tempfile
import time
import traceback
from collections import Counter
from functools import partial
from itertools import pairwise
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import faults
import world
from hands import SIZES, Hands
from marks import Marks
from page_model import (
    BASE,
    LOOKS,
    PICTURES,
    WORDS,
    Page,
    Source,
    paragraphs,
    restated_by,
)
from person import LETTER
from races import KNOWN, Races
from rules import Fault, differ, hold, note

# Whether Done's record says what it sent, as it does since #11303.
DONE_SAYS = "value" in (
    json.loads((HERE.parents[1] / "packages/default/registry.json").read_text())[
        "lf-options"
    ]["verbs"]["answer"]["detail"].get("properties", {})
)
KILL_HOW = ("before", "after", "half", "short")
ENDS = ("done", "failed", "dropped")


class Pick:
    """The numbers one step chooses by, taken in order."""

    def __init__(self, numbers):
        self.numbers = list(numbers)

    def of(self, items):
        items = list(items)
        return items[self.below(len(items))]

    def below(self, n):
        return (self.numbers.pop(0) if self.numbers else 0) % n

    def chance(self, percent):
        return self.below(100) < percent


def item_name(by, item):
    """What a state answer's patch calls one item of a list."""
    return item if by == "self" else item["id"] if by == "id" else item["event"]["id"]


def patched(held, patch):
    """`held` with a state answer's `patch` applied, as `served_state/tail.py` states it."""
    held = json.loads(json.dumps(held))
    for change in patch:
        *path, last = change["at"] or [None]
        if last is None:
            raise AssertionError(change)
        at = held
        for key in path:
            at = at[key]
        if "by" not in change:
            if "value" in change:
                at[last] = change["value"]
            else:
                del at[last]
            continue
        by = change["by"]
        name = partial(item_name, by)
        inner = dict(change.get("changed", []))
        moved = [name for name, _ in change.get("after", [])]
        items = {name(i): i for i in at[last]} | {
            name(i): i for i in change.get("items", [])
        }
        order = [
            name(i)
            for i in at[last]
            if name(i) not in change.get("dropped", []) and name(i) not in moved
        ]
        for item, before in change.get("after", []):
            order.insert(0 if before is None else order.index(before) + 1, item)
        at[last] = [
            patched({"": items[i]}, [{**c, "at": ["", *c["at"]]} for c in inner[i]])[""]
            if i in inner
            else items[i]
            for i in order
        ]
    return held


def strings(value):
    """Every string within a JSON value."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict | list):
        for v in value.values() if isinstance(value, dict) else value:
            yield from strings(v)


def bare(browser):
    """A browser reading without the key that names it, which the clock moves."""
    return browser and {**browser, "basis": {**browser["basis"], "key": None}}


class History(Races, Hands):
    def __getattribute__(self, name):
        if name.startswith("step_"):
            # A step may fall back to another, so count those that really ran.
            self.really[name[5:]] += 1
        return super().__getattribute__(name)

    def __init__(self, root: Path, setup: dict):
        self.really: Counter = Counter()
        super().__init__()
        self.w = world.World(root, "s1" if setup["session"] else None, setup.get("pi"))
        self.setup = setup
        self.source = Source()
        # The file a diff shows from data, which changes without a version.
        self.shown_code: Any = None
        if setup.get("marks"):
            self.source.rows = {f"r{n}": [f"row{n}", f"cell{n}"] for n in range(1, 4)}
            self.source.layer = ["diff"]
            if setup["marks"] == "inline":
                self.source.code = [*BASE[:3], "    added(0)", *BASE[3:]]
        if setup.get("hands"):
            self.source.look = setup["look"]
            self.size = tuple(setup["size"])
        self.live: list[Source] = []
        self.saved: Any = None
        self.written = {}
        self.sent: list[dict] = []
        self.raw = b""
        self.events: list[dict] = []
        self.count = 0
        self.up = False
        self.documents = {}
        self.delivered: Counter = Counter()
        # Where the log stood as the agent was last told of each event.
        self.told_at = {}
        self.read_saves = set()
        self.refs = {}
        self.kills = 0
        self.expecting = ()
        self.tab_acts = False
        self.saves = []
        self.tab: Any = None
        self.sessions = 1
        self.taken_over = False
        self.again = set()
        # Once its hooks deliver, nobody waits by hand.
        self.hooked = False
        self.feed: Any = None
        # Faults settled already, counted as they are met again.
        self.known: Counter = Counter()

    # What the page holds

    def read_log(self):
        """The log only grows, and the driver knows of every event in it."""
        raw = (self.w.page / "events.jsonl").read_bytes()
        whole = raw[: raw.rfind(b"\n") + 1]
        hold(raw.startswith(self.raw.rstrip(b"\n")), "log-append-only")
        self.raw = whole
        events, seq = [], 0
        for line in whole.split(b"\n")[:-1]:
            seq += 1
            try:
                event = json.loads(line)
            except ValueError:
                hold(
                    self.kills,
                    "torn-line-without-a-kill",
                    line.decode(errors="replace"),
                )
                continue
            events.append({**event, "seq": seq})
        fresh = events[len(self.events) :]
        self.events = events
        return fresh

    def valid(self):
        return self.saved is not None and self.saved.bad is None

    def pending(self):
        """The save waiting to go live, or None."""
        if not self.valid():
            return None
        if self.live and self.live[-1].same(self.saved):
            return None
        return self.saved

    def explain(self, kinds, *, activates=None, whole=None):
        """Read what the step added to the log: `kinds` it may add besides Leaf's own
        bookkeeping, and the pending save, which must be live now where `activates`."""
        fresh = self.read_log()
        own = {"handover", "pickup", "ack", "thread_title", "read", "seen"}
        brought = [e for e in fresh if "activation" in e]
        for e in brought:
            hold(e["revision"] == len(self.live) + 1, "version-order", e)
            # The saves since the last version, of which one made and replaced before
            # anything read the page went live as nothing.
            # `write` can stop a server that has read one save's document but not the files
            # beside it, so a version may hold the notes of a save made since.
            for i, older in enumerate(self.saves[:-1]):
                mixed = older.copy()
                mixed.notes = self.saves[-1].notes
                if not mixed.same(older) and self.holds(e["activation"], mixed):
                    self.really["version holding a later save's notes"] += 1
                    self.saves[i] = mixed
                    break
            while self.saves and not self.holds(e["activation"], self.saves[0]):
                self.saves.pop(0)
            if not self.saves:
                made = self.w.page / "revisions" / f"{e['activation'].split('-', 1)[1]}.json"
                hold(False, "version-holds-what-was-saved", [e, made.read_text()[:1500], self.saved.layer, self.saved.digest()])
            hold(
                not self.live or not self.live[-1].same(self.saves[0]),
                "one-save-one-version",
                e,
            )
            self.live.append(self.saves.pop(0))
            self.check_stored(len(self.live), e["activation"])
        if activates:
            hold(self.pending() is None, "a-valid-save-goes-live", fresh)
        rest = [e for e in fresh if e["kind"] not in own | {"activation"}]
        for e in rest:
            hold(e["kind"] in (*kinds, *self.expecting), "unexplained-event", e)
        if self.tab_acts:
            # What an open tab sends meanwhile isn't the command's.
            rest = [e for e in rest if e["author"] != "user"]
        if whole is not None and rest:
            hold([e["kind"] for e in rest] == whole, "all-or-nothing", [rest, whole])
        return rest

    def holds(self, name, source):
        folder = self.w.page / "revisions"
        manifest = (folder / f"{name.split('-', 1)[1]}.json").read_text()
        digests = source.digest()
        if json.loads(manifest)["layer"]["packages"] != source.layer:
            return False
        found = set(re.findall(r'"/?(page/[^"]+)"', manifest))
        return found == digests.keys() - {"index.html"} and all(
            digest in manifest for digest in digests.values()
        )

    def check_stored(self, revision, name):
        folder = self.w.page / "revisions"
        manifest = json.loads((folder / f"{name.split('-', 1)[1]}.json").read_bytes())
        files = self.live[revision - 1].files()
        text = json.dumps(manifest)
        import hashlib

        for path, data in files.items():
            digest = hashlib.sha256(data).hexdigest()
            hold(
                digest in text,
                "version-holds-what-was-saved",
                [revision, path, manifest],
            )
            stored = [p for p in folder.iterdir() if p.name.startswith(digest)]
            hold(
                stored and stored[0].read_bytes() == data,
                "version-bytes",
                [revision, path],
            )

    # Commands and requests

    def run(
        self,
        *args,
        kinds=(),
        activates=None,
        whole=None,
        kill=None,
        kill_after=None,
        **options,
    ):
        ran = self.w.leaf(*args, kill=kill, kill_after=kill_after, **options)
        if ran.killed:
            self.kills += 1
        hold(
            ran.code != 71 and "Traceback" not in ran.err, "command-crashed", repr(ran)
        )
        hold(ran.killed or ran.code in (0, 1, 2), "command-exit", repr(ran))
        if ran.killed and self.untold_record():
            # A record whole but for its newline landed, and the next command ends it.
            self.w.leaf("page", "state", self.w.page)
        # An append cut short in the middle keeps the records before the cut.
        torn = ran.killed and kill and kill[1] == "half"
        rest = self.explain(
            kinds, activates=activates and ran.code == 0, whole=None if torn else whole
        )
        self.really[f"command {ran.args[0]} {ran.args[1]}"[:40]] += len(ran.args[1]) < 12
        return ran, rest

    def point(self, p, operations=30):
        """An operation to end a process at, and how."""
        how = p.of(KILL_HOW)
        if world.BUN:
            # A command on Bun makes about a third as many.
            operations = max(8, operations // 3)
        return 1 + p.below(2 if how in ("half", "short") else operations), how

    def untold_record(self):
        raw = (self.w.page / "events.jsonl").read_bytes()
        try:
            return bool(json.loads(raw[raw.rfind(b"\n") + 1 :]))
        except ValueError:
            return False

    def kill_of(self, p):
        """None mostly; else how to end the command: at an operation or a moment."""
        if not self.setup["kills"] or not p.chance(self.setup["kills"]):
            return {}
        if p.chance(75):
            return {"kill": self.point(p)}
        return {"kill_after": p.below(150) / 1000}

    def serve(self, *flags):
        for _ in range(30):
            ran, _ = self.run("server", "start", self.w.page, *flags)
            if "Address already in use" not in ran.out or self.w.server_pid():
                break
            # Another history's connection has the port for a moment.
            time.sleep(1)
        hold(ran.code == 0, "server-starts", repr(ran))
        self.w.url = ran.json["url"]
        self.up = True

    def get(self, path, **options):
        answer = self.w.request("GET", path, **options)
        if answer is None:
            hold(not self.w.server_pid() or self.kills, "server-answers", self.w.unanswered)
            self.up = False
        return answer

    def ensure(self):
        if not self.up:
            self.serve()

    def state(self):
        """The served state, bringing a pending save live."""
        self.ensure()
        answer = self.get("/api/state")
        if answer is None:
            self.serve()
            answer = self.get("/api/state")
        hold(answer and answer[0] == 200, "state-answers", answer)
        self.explain((), activates=True)
        return answer[1]

    def follow(self, whole):
        """An open tab, sent only what changed, holds what a new tab is sent whole."""
        if self.tab is None:
            self.tab = whole
            return
        key = self.tab["browser"]["basis"]["key"]
        said = self.get("/api/state", headers={"Leaf-Held-Basis": key})
        if said is None:
            return
        said = said[1]
        if "since" in said:
            rest = {k: v for k, v in self.tab.items() if k != "events"}
            tab = patched(rest, said["patch"])
            tab["events"] = [*self.tab["events"], *said["events"]]
        else:
            tab = said
        through = tab["browser"]["basis"]["through_seq"]
        held = whole["browser"]["basis"]["through_seq"]
        if through > held:
            # The server, or the browser's own tab, added something between the answers.
            self.tab = tab
            return
        hold(through == held, "an-open-tab-holds-what-a-new-one-is-sent", through)
        for key, value in whole.items():
            if key not in ("now", "taken", "reading"):
                same = (
                    bare(tab.get(key)) == bare(value)
                    if key == "browser"
                    # When a turn next ages is worked out from now.
                    else not {
                        at
                        for at in differ(tab.get(key), value, key)
                        if at != "activity/next_transition_at"
                    }
                )
                hold(
                    same,
                    "an-open-tab-holds-what-a-new-one-is-sent",
                    differ(tab.get(key), value, key)
                    if key != "browser"
                    else {
                        k: [tab[key].get(k), v]
                        for k, v in value.items()
                        if k != "basis" and tab[key].get(k) != v
                    },
                )
        self.tab = tab

    def post(self, command, *, valid=True, arm=None, attempt=None):
        """The user's gesture: sent as a tab sends it, again under the same attempt
        where no answer came, and then in the log once, or refused and not in it."""
        self.ensure()
        self.count += 1
        command = {**command, "attempt": attempt or f"attempt-{self.count:012d}"}
        layer = {"Leaf-Layer": self.layer()}
        self.expecting = (command["kind"],)
        landed = len(self.events)
        if arm:
            faults.arm(Path(f"{self.w.trigger}.server"), *arm)
        for turn in range(4):
            self.ensure()
            answer = self.w.request("POST", "/api/event", command, layer)
            if answer is None:
                self.up = False
                self.kills += 1
                # What landed is read with the retry's answer.
                continue
            if answer[1].get("final") or answer[1].get("ok"):
                break
            if not arm or turn == 3:
                hold(False, "gesture-answered", [command, answer])
        faults.disarm(Path(f"{self.w.trigger}.server"))
        _status, said = answer
        if said.get("ok"):
            self.sent.append({"command": command, "id": said["event"]["id"]})
        else:
            hold(said.get("final"), "gesture-answered", [command, said])
            hold(not valid, "ordinary-gesture-refused", [command, said.get("error")])
        self.explain((), activates=True)
        self.expecting = ()
        fresh = [e for e in self.events[landed:] if e["kind"] == command["kind"]]
        hold(
            len(fresh) == bool(said.get("ok")), "gesture-in-log-once", [command, fresh]
        )
        return said["event"] if said.get("ok") else None

    def layer(self):
        self.ensure()
        answer = self.get("/api/state")
        if answer is None:
            self.serve()
            answer = self.get("/api/state")
        self.explain((), activates=True)
        self.last_layer = answer[1]["layer"]["identity"]
        return self.last_layer

    def page(self):
        return Page(self.events, self.live)

    # Steps by the author

    def write(self, files, source=None):
        """Save as an author's editor does, each file in turn, the document last."""
        # A server puts the page live as each file lands, with a tab open or not, so the
        # several files of one save land while it is stopped.
        paused = self.w.server_pid()
        if paused:
            os.kill(paused, signal.SIGSTOP)
            self.explain(())
        self.saved = source or self.saved
        if self.saved.bad is None:
            self.saves.append(self.saved)
        try:
            self.write_each(files)
        finally:
            if paused:
                os.kill(paused, signal.SIGCONT)

    def write_each(self, files):
        for name in self.written.keys() - files.keys():
            (self.w.page / name).unlink()
        names = [n for n in files if files[n] != self.written.get(n)]
        for name in sorted(names, key=lambda n: (n == "index.html", n)):
            path = self.w.page / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(files[name])
        self.written = files

    def change(self, p, source):
        """One ordinary edit of the page."""
        kind = p.below(12)
        source.restated = set()
        if kind <= 2:
            i = p.of(source.paras) if source.paras else None
            if i:
                n = i[1:]
                source.paras[i] = [
                    f"{WORDS[p.below(8)]}{n}" for _ in range(1 + p.below(3))
                ]
        elif kind == 3:
            i = f"p{p.below(4)}"
            if i in source.paras and len(source.paras) > 1:
                del source.paras[i]
            else:
                source.paras[i] = [f"{WORDS[p.below(8)]}{i[1:]}"]
        elif kind == 4:
            group = p.of(source.options)
            option = p.of(source.options[group])
            source.words[option] = f"{option} {WORDS[p.below(8)]}"
            source.restated = {option}
        elif kind == 5:
            source.restated = {p.of(["opt", "optm", "dr", "ca", "cb", "cc"])}
            if "dr" in source.restated:
                source.letter = {"d4": f"d4: Rewritten {p.below(9)}."}
        elif kind == 6:
            group = p.of(source.options)
            option = f"{group[-1]}{'xyz'[p.below(3)]}"
            if option not in source.options[group]:
                source.options[group].append(option)
            else:
                source.options[group].remove(option)
        elif kind == 7:
            source.picture = p.of([None, 0, 1, 2])
        elif kind == 8:
            source.script = p.of([None, 1, 2])
        elif kind == 9:
            source.notes = p.of([None, 1, 2, 3])
        elif kind == 10:
            for cards in source.columns.values():
                cards.reverse()
        else:
            option = p.of(source.options["opt"])
            source.words[option] = f"{option} {WORDS[p.below(8)]}"

    def settle(self):
        """Take in the last save, where the page's server put it live by itself."""
        if self.live or self.saved:
            self.explain(())

    def step_save(self, p):
        self.settle()
        source = (self.saved or self.source).copy()
        source.bad = None
        for _ in range(1 + p.below(2)):
            self.change(p, source)
        self.write(source.files(), source)

    def step_save_bad(self, p):
        self.settle()
        source = (self.saved or self.source).copy()
        self.change(p, source)
        source.bad = p.of(["duplicate", "missing", "import"])
        self.write(source.files(), source)
        if p.chance(60):
            ran, _ = self.run("page", "state", self.w.page)
            said = ran.json
            # The save before this one may have been going live as it was written.
            before = len(self.live)
            hold(said["source"]["error"], "a-refused-save-says-why", source.bad)
            hold(
                (said["active"] or {}).get("revision", 0) == before,
                "a-refused-save-stays-out",
            )

    def step_media(self, p):
        path = self.w.root / "shot.svg"
        path.write_bytes(PICTURES[p.below(3)])
        ran, _ = self.run("page", "media", self.w.page, path, **self.kill_of(p))
        if ran.killed:
            return
        hold(ran.code == 0, "media-added", repr(ran))
        self.settle()
        [name] = re.findall(r"/media/[\w.-]+", ran.out)[:1]
        source = (self.saved or self.source).copy()
        source.media, source.bad, source.restated = name, None, set()
        self.write(source.files(), source)

    def step_stamp(self, p):
        kill = self.kill_of(p)
        stamped = {e["revision"] for e in self.events if e["kind"] == "version"}
        ran, rest = self.run(
            "page",
            "stamp",
            self.w.page,
            "--text",
            f"Note {len(self.events)}",
            kinds=("version",),
            activates=True,
            whole=["version"],
            **kill,
        )
        if ran.killed:
            return
        may = self.valid() and len(self.live) not in stamped
        hold((ran.code == 0) == may, "stamp-lands-or-says-why", [repr(ran), may])
        hold(bool(rest) == may, "stamp-in-log", rest)

    def step_replace(self, p):
        source = (self.saved or self.source).copy()
        source.bad = p.of([None, None, None, "duplicate"])
        self.change(p, source)
        candidate = self.w.root / "candidate"
        for name, data in source.files().items():
            (candidate / name).parent.mkdir(parents=True, exist_ok=True)
            (candidate / name).write_bytes(data)
        (candidate / "page").mkdir(exist_ok=True)
        ran, _ = self.run("page", "state", self.w.page, activates=True)
        digest = ran.json["source"]["digest"]
        previous, was = self.saved, self.written
        kill = self.kill_of(p)
        self.saved = source
        if source.bad is None:
            self.saves.append(source)
        stamped = {e["revision"] for e in self.events if e["kind"] == "version"}
        same = bool(self.live) and source.same(self.live[-1])
        try:
            ran, _rest = self.run(
                "page",
                "stamp",
                self.w.page,
                "--text",
                "Replaced",
                "--replace",
                candidate,
                digest,
                kinds=("version",),
                activates=True,
                whole=["version"],
                **kill,
            )
        finally:
            for path in sorted(candidate.rglob("*"), reverse=True):
                path.rmdir() if path.is_dir() else path.unlink()
            candidate.rmdir()
        found = self.on_disk()
        if ran.killed:
            # The author's files may be part of each; the author saves again.
            if found != source.files():
                self.saved = previous
                self.write_over(found, previous.files())
            else:
                self.written = found
            return
        may = source.bad is None and not (same and len(self.live) in stamped)
        hold((ran.code == 0) == may, "replace-lands-or-says-why", [repr(ran), may])
        if ran.code:
            self.saved, self.written = previous, was
            hold(
                found == was,
                "a-refused-replacement-is-put-back",
                [sorted(found), sorted(was)],
            )
        else:
            hold(found == source.files(), "a-replacement-is-the-source", sorted(found))
            self.written = found

    def on_disk(self):
        page = self.w.page
        paths = [page / "index.html", *(page / "page").rglob("*")]
        return {
            p.relative_to(page).as_posix(): p.read_bytes() for p in paths if p.is_file()
        }

    def write_over(self, found, files):
        self.written = found
        self.write(files)

    def step_state(self, p):
        ran, _ = self.run("page", "state", self.w.page, activates=True, **self.kill_of(p))
        if ran.killed or not self.live:
            return
        widget = p.of(["", "opt", "optm", "dr"])
        ran, _ = self.run("page", "state", self.w.page, "--all", activates=True)
        hold(ran.code == 0, "state-answers", repr(ran))
        part = None
        if widget:
            part, _ = self.run("page", "state", self.w.page, widget)
            hold(part.code == 0, "state-answers", repr(part))
        self.check_printed(ran.json, widget, part and part.json)
        shown = self.page().shown
        if shown and p.chance(60):
            root = p.of([*shown])
            named = p.of([m["id"] for m in shown[root]])
            one, _ = self.run("page", "state", self.w.page, named)
            hold(one.code == 0, "state-answers", repr(one))
            self.check_thread_printed(one.json, root)
        if p.chance(50):
            self.check_listed()

    def check_listed(self):
        """`leaf page list` counts what waits on the user and the threads that are open."""
        if not self.w.server_pid():
            return
        page = self.page()
        want = sum(not page.threads[r]["closed"] for r in page.shown)
        until = time.monotonic() + 12
        while True:
            ran = self.w.leaf("page", "list")
            hold(ran.code == 0, "a-page-is-listed", repr(ran))
            [row] = [r for r in ran.json["pages"] if r["page"] == str(self.w.page)] or [None]
            if row and row["threads"]["open"] == want:
                break
            hold(time.monotonic() < until, "a-page-is-listed", [row, want])
            time.sleep(0.2)
        self.really["the list of pages read"] += 1
        view = self.state()["browser"]["views"][str(len(self.live))]
        asks = len(view["work_lists"]["questions"])
        while row["questions"] != asks and time.monotonic() < until:
            time.sleep(0.2)
            [row] = [r for r in self.w.leaf("page", "list").json["pages"] if r["page"] == str(self.w.page)]
        hold(row["questions"] == asks, "a-page-is-listed", [row, "questions", asks])

    def check_thread_printed(self, said, root):
        """What `leaf page state` prints of a thread is what the page shows of it."""
        rule = "page-state-says-what-a-thread-shows"
        page, thread = self.page(), said["thread"]
        self.really["a thread's state read"] += 1
        hold(thread["id"] == root, rule, [thread, root])
        hold(bool(thread["resolved"]) == bool(page.threads[root]["closed"]), rule, [thread, page.threads[root]["closed"]])
        got = {m["message"]: m.get("text") for m in said["content"] if m["source"]["kind"] == "message" and not m.get("ephemeral")}
        want = {m["id"]: m["text"] for m in page.shown[root] if not m["ephemeral"] and m["id"] not in page.withdrawn}
        if said["history"]["next_after"] is None:
            hold({i: t for i, t in got.items() if i in want or i not in page.withdrawn} == want, rule, [got, want])
        for a in said["state"]:
            hold(self.events[a["seq"] - 1]["id"] not in page.withdrawn, rule, a)
        asks = {w for w, r in page.asks.items() if r == root}
        told = {q["source"]["id"] for q in said["questions"] if q["source"]["kind"] == "widget"}
        gone = {w for w in asks if any(w in m["holds"] and m["id"] in page.withdrawn for m in page.messages.values())}
        hold(asks - gone <= told and told <= asks, rule, ["asks", sorted(asks), sorted(told)])
        owes = page.threads[root]["owed"] and page.threads[root]["closed"] != "agent"
        hold(bool(said["activity"]["answers"]) == bool(owes), rule, [said["activity"], page.threads[root]["owed"]])

    def check_printed(self, said, widget, part):
        """What `leaf page state` prints is what the page shows and the log says."""
        rule = "page-state-says-what-the-page-shows"
        page, source, n = self.page(), self.live[-1], len(self.live)
        self.really["page state read"] += 1
        hold(said["active"]["revision"] == n, rule, [said["active"], n])
        # A command says why a save was refused whether or not the agent handed over.
        hold(bool(said["source"]["error"]) == bool(self.saved.bad), rule, [said["source"], self.saved.bad])
        hold(said["source"]["live"] == (not self.saved.bad), rule, [said["source"], self.saved.bad])
        by_seq = {e["seq"]: e for e in self.events}
        got = {(a["widget"], a["unit"], a["verb"]): a for a in said["state"]}
        want = {k: a for k, a in page.standing.winners().items()
                if k[2] not in ("move", "decide") or k[1] in source.ids()}
        mine = {k for k in want if k[0] in source.ids()}
        theirs = {k for k in got if k[0] in source.ids()}
        hold(mine == theirs, rule, ["in force", sorted(mine ^ theirs), sorted(theirs)])
        for key in mine:
            a, e = want[key], by_seq[got[key]["seq"]]
            hold(a["id"] == e["id"], rule, ["in force", key, a, got[key]])
            detail = got[key]["detail"]
            if key[2] in ("choose", "answer"):
                hold(sorted(detail.get("value") or []) == sorted(a["value"] or []), rule, [key, a, got[key]])
                hold(detail.get("words", []) == a["words"], rule, [key, a, got[key]])
            if key[2] == "choose":
                there = self.live[e["revision"] - 1]
                named = {v: there.words.get(v, v.upper()) for v in a["value"]}
                hold(got[key].get("says", {}) == named, rule, ["the option's words", named, got[key]])
        for w in ("opt", "optm"):
            found = [q for q in said["questions"] if q["id"] == f"widget:{w}"]
            if not found and w in source.settled:
                continue  # Settled before it was asked, or again since (`onceAsked`).
            [q] = found
            stands = page.standing.said.get(w, False)
            hold(q["answered"] == stands, rule, [q, stands])
            held = page.standing.winners().get((w, w, "answer" if w == "optm" else "choose"))
            marked = [o for o in source.options[w] if o in source.chosen]
            if (marked or w == "optm" and held) and not page.standing.at.get((w, w, "choose")):
                # What the agent marked as chosen in chat shows, though Done sent no pick, or
                # one the user has since taken back from under it.
                hold(((q["answer"] or {}).get("value") or []) == marked, rule, [q, "marked", marked])
            elif stands and held and held["value"] is not None:
                hold(q["answer"] and sorted(q["answer"].get("value") or []) == sorted(held["value"])
                     and q["answer"].get("words", []) == held["words"], rule, [q, held])
            hold(not (w in source.settled and q["state"] == "waiting"), rule, [q, "settled"])
            if not stands:
                # A question asked again keeps the pick it had, which no longer answers it.
                kept = (q["answer"] or {}).get("event")
                # So does one whose Done was taken back, where a pick had answered it again.
                stand = {a["id"] for k, all in page.standing.at.items() if k[0] == w for a in all}
                hold(not kept or kept["id"] in stand, rule, [q, held])
        shown = {t["id"]: bool(t["resolved"]) for t in said["threads"]}
        hold(shown == {r: bool(page.threads[r]["closed"]) for r in page.shown}, rule, ["threads", shown])
        served = self.state()
        hold({a["id"] for a in said["activity"]["answers"]} == {*served["activity"]["answers"]}, rule,
             ["answers", said["activity"]["answers"], served["activity"]["answers"]])
        if part:
            whole = [a for a in said["state"] if a["widget"] == widget]
            hold(part["state"] == whole, rule, ["one widget", part["state"], whole])
            hold(part["questions"] == [q for q in said["questions"] if q["source"]["id"] == widget], rule,
                 ["one widget", part["questions"]])

    def step_check(self, p):
        if not p.chance(20):
            return self.step_state(p)
        before = len(self.live)
        self.run("page", "check", self.w.page, **self.kill_of(p))
        # A server that serves the page puts a save live by itself.
        hold(self.up or len(self.live) == before, "a-check-makes-nothing-live")

    def step_export(self, p):
        if not p.chance(30) or not self.live:
            return self.step_state(p)
        out = self.w.root / "out.html"
        draft = p.chance(60)
        versions = [e for e in self.events if e["kind"] == "version"]
        ran, _ = self.run(
            "page",
            "export",
            self.w.page,
            "--runtime",
            "-o",
            out,
            *(["--draft"] if draft else []),
            activates=draft and self.valid(),
            **self.kill_of(p),
        )
        if not ran.killed:
            if (draft and self.valid()) or (not draft and versions):
                hold(ran.code == 0, "exports", repr(ran))
                n = len(self.live) if draft else versions[-1]["revision"]
                hold(ran.json["revision"] == n, "exports-the-version", repr(ran))
                text = out.read_text()
                for words in self.live[n - 1].paras.values():
                    hold(" ".join(words) in text, "exports-the-version", words)
        out.unlink(missing_ok=True)

    # Steps by the user

    def shown(self, p):
        """The version a tab shows as it acts: the live one, or an earlier one."""
        self.layer()
        if not self.live:
            self.step_save(p)
            self.layer()
        n = len(self.live)
        if n > 1 and p.chance(12):
            return n - 1, True
        return n, False

    def arm(self, p):
        if self.setup["kills"] and p.chance(self.setup["kills"] // 2):
            return self.point(p, 8)
        return None

    def step_comment(self, p):
        n, _ = self.shown(p)
        source = self.live[n - 1]
        command = {"kind": "comment", "revision": n, "text": f"Remark {self.count}"}
        command["text"] += p.of(
            [
                "",
                "",
                "",
                "\u2028two lines\n\nand \u0085 more",
                " <b>bold</b> & `code` 🐝",
                " at length" * 6000,
                '\n```html\n<lf-options id="opt">\n```',
            ]
        )
        kind = p.below(4)
        if kind < 2:
            i = p.of(source.paras)
            words = source.paras[i]
            at = p.below(len(words))
            before, after = " ".join(words[:at]), " ".join(words[at + 1 :])
            command["anchor"] = {
                "element": i,
                "quote": words[at],
                "prefix": before + " " * bool(before),
                "suffix": " " * bool(after) + after,
            }
        elif kind == 2:
            command["anchor"] = {"element": p.of(["opt", "dr", "ob", "p0", "ca"])}
            if command["anchor"]["element"] not in source.ids():
                del command["anchor"]
        if "anchor" not in command:
            command["viewing"] = sorted(source.paras)
        # Two gestures at once with a save under them, as a save lands mid-comment.
        if p.chance(20):
            self.step_save(p)
        attempt = None
        mine = [c for c, d in self.typed.items() if d["attempt"]]
        if mine and p.chance(50):
            context = p.of(mine)
            attempt = self.typed.pop(context)["attempt"]
        self.post(command, arm=self.arm(p), attempt=attempt)

    def step_type(self, p):
        """The user types words they don't send yet, or puts a draft away."""
        self.ensure()
        self.layer()
        context = p.of(["general", "second"])
        held = self.typed.get(context)
        if held and not held["attempt"]:
            # The open tab's own words.
            return
        self.count += 1
        record = {
            "attempt": f"typing-{self.count:012d}",
            "text": f"Half a thought {self.count}",
        }
        if held and p.chance(25):
            record = {"attempt": held["attempt"], "settled": True}
        write = {
            "context": context,
            "expect": [held["attempt"]] if held else [],
            "record": record,
        }
        arm = self.arm(p)
        if arm:
            faults.arm(Path(f"{self.w.trigger}.server"), *arm)
        for _ in range(4):
            self.ensure()
            answer = self.w.request("POST", "/api/draft", write)
            if answer is not None and answer[0] == 200:
                break
            self.up = answer is not None
            self.kills += answer is None
        faults.disarm(Path(f"{self.w.trigger}.server"))
        hold(answer and answer[0] == 200, "typed-words-are-taken", str(answer)[:900])
        if "settled" in record:
            self.typed.pop(context, None)
        else:
            self.typed[context] = record

    def step_other_session(self, p):
        """Another session takes the page, and what the last one left unanswered."""
        if not self.w.session:
            return self.step_kill_server(p)
        self.ensure()
        before = self.w.holder
        self.sessions += 1
        self.w.session = f"s{self.sessions}"
        self.w.hold()
        if p.chance(50):
            os.kill(before, signal.SIGTERM)
        self.run("page", "claim", self.w.page, activates=True)
        self.serve()
        if self.w.pid_alive(before):
            os.kill(before, signal.SIGTERM)
        os.waitpid(before, 0)
        self.refs = {}
        self.taken_over = True
        self.again = {i for i, n in self.delivered.items() if n}
        self.hooked = False

    def step_close(self, p):
        """The agent closes the page, or lets it go. A close is refused while anything the
        user sent is unread or unanswered. The user comments once it is let go, and the
        session that takes the page up again hears it."""
        if not self.w.session:
            return self.step_kill_server(p)
        self.state()
        page, verb = self.page(), p.of(["close", "close", "release"])
        unread = [e["id"] for e in self.stirring() if e["seq"] > self.cursor()]
        owed, tasks = self.owed(page), [i for i, t in page.tasks.items() if t["open"]]
        n, _ = self.shown(p)
        ran, _ = self.run("page", verb, self.w.page)
        if verb == "close":
            left = [unread, owed]
            hold(ran.code != 0 or not (unread or owed), "a-closed-page-owes-nothing", [left, repr(ran)])
            said = [left, tasks, self.source.bad, repr(ran)]
            hold(ran.code == 0 or unread or owed or tasks or self.source.bad, "a-close-says-why-not", said)
        self.really[f"page {verb} {'done' if ran.code == 0 else 'refused'}"] += 1
        if ran.code:
            return
        self.up = bool(self.w.server_pid())
        self.run("page", "claim", self.w.page, activates=True)
        self.serve()
        self.again = {i for i, count in self.delivered.items() if count}
        self.hooked = False
        self.state()

    def step_react(self, p):
        """The agent answers an update with one emoji."""
        page = self.page()
        waiting = [(i, self.refs[i][1]) for i in self.owed(page) if i in self.refs]
        waiting = [w for w in waiting if self.refs[w[0]][0] == self.w.page]
        if not waiting:
            return self.step_answer(p)
        item, ref = p.of(waiting)
        close = ["--resolve"] if p.chance(30) else []
        self.agent_does(
            p, "thread", "reply", ref, "--done", *close, "--emoji", p.of(["\U0001f44d", "\u2705"]),
            whole=["reply", *(["resolve"] if close else [])], may=None, activates=True,
        )

    def step_background(self, p):
        """The user moves the conversation to the background, which ends its session and
        carries it on under a new id, with the page still served."""
        if not self.w.session or self.w.pi:
            return self.step_kill_server(p)
        self.ensure()
        before, moved, job = self.w.holder, self.w.session, self.w.job
        self.sessions += 1

        def told(event, session, **said):
            payload = {
                "hook_event_name": event,
                "session_id": session,
                "cwd": str(self.w.root),
                "transcript_path": None,
                **said,
            }
            now = self.w.session, self.w.job
            if event == "SessionEnd":
                self.w.session, self.w.job = moved, job
            ran, _ = self.run(
                "hook", "--harness", "claude-code", stdin=json.dumps(payload)
            )
            self.w.session, self.w.job = now
            hold(ran.code == 0, "hook-answers", repr(ran))

        order = p.below(3)
        if order == 0:
            told("SessionEnd", moved, reason="other")
        self.w.session = f"s{self.sessions}"
        self.w.job = self.w.root / f"job{self.sessions}"
        self.w.job.mkdir()
        (self.w.job / "state.json").write_text(
            json.dumps({"sessionId": self.w.session, "movedFromSessionId": moved})
        )
        self.w.hold()
        told("SessionStart", self.w.session, source="fork")
        if order == 1:
            told("SessionEnd", moved, reason="other")
        os.kill(before, signal.SIGTERM)
        os.waitpid(before, 0)
        ran, _ = self.run("page", "state", self.w.page)
        hold(ran.code == 0, "a-moved-session-keeps-its-page", repr(ran))
        activity = json.loads(ran.out)["activity"]
        hold(
            activity["presence"] != "gone",
            "a-moved-session-keeps-its-page",
            [activity, order],
        )
        self.serve()
        self.taken_over = True
        self.again = {i for i, n in self.delivered.items() if n}

    def step_strangers(self, p):
        """A reply whose thread is gone, and a page opened without its key."""
        self.ensure()
        self.layer()
        split = urlsplit(self.w.url)
        path = split.path.rstrip("/")
        self.count += 1
        reply = {
            "kind": "reply",
            "revision": max(1, len(self.live)),
            "parent": "0" * 8,
            "text": "Lost",
            "attempt": f"{self.count:032d}",
        }
        said = self.w.request("POST", "/api/event", reply)
        found = [e for e in self.explain(("comment",)) if e["text"] == "Lost"]
        hold(said and said[0] == 200 and found, "a-reply-to-no-thread-is-heard", said)
        del reply["parent"]
        command = {**reply, "kind": "comment"}
        self.sent.append({"command": command, "id": found[0]["id"]})
        connection = http.client.HTTPConnection(split.hostname, split.port, timeout=60)
        connection.request("GET", f"{path}/")
        answer = connection.getresponse()
        words = answer.read().decode()
        connection.close()
        rule = "a-page-asks-for-its-key"
        hold(
            answer.status in (401, 403, 404) and "amber0" not in words,
            rule,
            words[:300],
        )

    def step_resume(self, p):
        """The session's process ends and a new one takes the session up."""
        if not self.w.session:
            return self.step_kill_server(p)
        self.w.end_session()
        if p.chance(30):
            time.sleep(p.below(30) / 10)
        self.w.hold()
        self.serve()

    def thread(self, p, page=None):
        page = page or self.page()
        return page, (p.of(page.shown) if page.shown else None)

    def step_reply(self, p):
        n, _ = self.shown(p)
        page, root = self.thread(p)
        if not root:
            return self.step_comment(p)
        shown = [m for m in page.shown[root] if not m["ephemeral"]]
        if not shown:
            return
        command = {
            "kind": "reply",
            "revision": n,
            "parent": p.of([root, shown[-1]["id"]]),
        }
        if p.chance(25):
            theirs = [m["id"] for m in shown if m["author"] == "agent"]
            if theirs:
                command |= {"parent": p.of(theirs), "emoji": "👍"}
        if "emoji" not in command:
            command["text"] = f"And {self.count}"
        self.post(command, arm=self.arm(p))

    def step_edit(self, p):
        n, _ = self.shown(p)
        page = self.page()
        mine = [
            m
            for m in page.messages.values()
            if m["author"] == "user" and m["text"] and m["id"] not in page.withdrawn
        ]
        if not mine:
            return self.step_comment(p)
        message = p.of(mine)["id"]
        edits = [
            e["id"]
            for e in self.events
            if e["kind"] == "edit"
            and e["message"] == message
            and e["id"] not in page.withdrawn
        ]
        self.post(
            {
                "kind": "edit",
                "message": message,
                "text": f"Reworded {self.count}",
                "base": [message, *edits][-1],
                "revision": n,
            },
            arm=self.arm(p),
        )

    def step_resolve(self, p):
        self.shown(p)
        page, root = self.thread(p)
        if not root:
            return self.step_comment(p)
        kind = "reopen" if page.threads[root]["closed"] else "resolve"
        self.post({"kind": kind, "thread": root}, arm=self.arm(p))

    def act(self, n, widget, verb, detail, arm=None, valid=True, answered=None):
        command = {
            "kind": "action",
            "revision": n,
            "widget": widget,
            "verb": verb,
            "detail": detail,
        }
        if answered is not None:
            command["answered"] = answered
        landed = self.post(command, arm=arm, valid=valid)
        if landed is None:
            # Refused from a tab on an older version, where a version since rewrote
            # or reordered what the act rests on.
            # Done rests on all in the list.
            # A pick outlasts a rewrite of the list, and not of all it holds (#11775).
            rests = set() if verb == "choose" else {widget}
            if verb == "choose" and detail["value"] and not detail.get("words"):
                gone = set()
                for m in range(n + 1, len(self.live) + 1):
                    gone |= restated_by(self.live, m)
                if {*detail["value"]} <= gone:
                    rests = {*detail["value"]}
            if verb == "answer":
                rests |= {*self.live[-1].options[widget]}
            if verb == "move":
                rests = {detail["unit"], detail["value"]}
            was = self.live[n - 1]
            hold(
                any(
                    restated_by(self.live, m) & rests
                    or (
                        verb == "move"
                        and self.live[m - 1].columns.get(detail["value"])
                        != was.columns.get(detail["value"])
                    )
                    for m in range(n + 1, len(self.live) + 1)
                ),
                "a-late-act-is-refused-for-a-reason",
                command,
            )
        return landed

    def step_pick(self, p):
        n, stale = self.shown(p)
        page, source = self.page(), self.live[n - 1]
        if p.chance(60):
            value = [p.of(source.options["opt"])]
            self.act(n, "opt", "choose", {"value": value}, self.arm(p), not stale, True)
        else:
            held = page.standing.value("optm", "optm", "choose") or []
            option = p.of(source.options["optm"])
            offered = source.options["optm"]
            value = [v for v in held if v != option and v in offered]
            if option not in held:
                value.append(option)
            said = page.standing.words("optm")
            done = page.standing.answered_after("optm", pick=(value, said))
            detail = {"value": value, **({"words": said} if said else {})}
            self.act(n, "optm", "choose", detail, self.arm(p), not stale, done)

    def step_done(self, p):
        n, stale = self.shown(p)
        page = self.page()
        held = page.standing.at.get(("optm", "optm", "answer"))
        if page.standing.done_stands():
            return self.undo(p, held[-1]["id"], page)
        picks = {}
        if DONE_SAYS:
            offered = self.live[n - 1].options["optm"]
            chose = page.standing.value("optm", "optm", "choose") or []
            picks = {"value": [v for v in chose if v in offered]}
            if words := page.standing.words("optm"):
                picks["words"] = words
        self.act(n, "optm", "answer", picks, self.arm(p), not stale, True)

    def step_words(self, p):
        """The user answers a question in words of their own."""
        n, stale = self.shown(p)
        page, widget = self.page(), p.of(["opt", "optm"])
        words, value, done = [f"Mine {self.count}"], [], True
        if widget == "optm":
            offered = self.live[n - 1].options[widget]
            held = page.standing.value(widget, widget, "choose") or []
            value = [v for v in held if v in offered]
            words = [*page.standing.words(widget), *words]
            done = page.standing.answered_after(widget, pick=(value, words))
        detail = {"value": value, "words": words}
        self.act(n, widget, "choose", detail, self.arm(p), not stale, done)

    def reworded(self, p, letter):
        """The letter with one paragraph of it changed, added or taken out."""
        self.count += 1
        parts = letter.split("\n\n")
        at, kind = p.below(len(parts)), p.below(6)
        if kind == 0 and len(parts) > 1:
            del parts[at]
        elif kind == 1:
            parts.append(f"u{self.count}: Added.")
        else:
            parts[at] += f" And w{self.count}."
        return "\n\n".join(parts)

    def step_draft(self, p):
        """The user saves a change to the letter, from a tab of their own."""
        n, stale = self.shown(p)
        stands = self.page().standing
        letter = stands.value("dr", "dr", "edit") or self.live[n - 1].draft
        detail = {"value": self.reworded(p, letter)}
        self.act(n, "dr", "edit", detail, self.arm(p), not stale, True)

    def step_revise(self, p):
        """The agent rewrites the letter, or a part of a question the user answered."""
        self.settle()
        source = (self.saved or self.source).copy()
        source.bad, source.restated = None, set()
        kind, page = p.below(10), self.page() if self.live else None
        if kind < 6:
            source.letter = dict(source.letter)
            self.count += 1
            name = p.of(source.letter)
            if kind < 4:
                source.letter[name] = f"{name}: The agent's v{self.count}."
            elif kind == 4 or len(source.letter) == 1:
                source.letter[f"v{self.count}"] = (
                    f"v{self.count}: The agent added this."
                )
            else:
                del source.letter[name]
            if p.chance(20):
                source.restated = {"dr"}
        else:
            group = p.of(source.options)
            picked = (page and page.standing.value(group, group, "choose")) or []
            held = [v for v in picked if v in source.options[group]]
            option = p.of(held or source.options[group])
            self.count += 1
            source.words[option] = f"{option} again {self.count}"
            source.restated = {p.of([option, option, group])}
        self.write(source.files(), source)

    def step_chat(self, p):
        """The user answers a question in chat, or changes their pick there: the agent marks
        what they had picked `restated` and what they chose `selected`, and ends it."""
        self.settle()
        if not self.live:
            return
        source, page = (self.saved or self.source).copy(), self.page()
        group = p.of(source.options)
        offered = source.options[group]
        held = page.standing.at.get((group, group, "choose"))
        source.bad = None
        source.restated = {v for v in (held[-1]["value"] if held else []) if v in offered}
        chosen = {p.of(offered) for _ in range(1 + (group == "optm"))}
        source.chosen = source.chosen - {*offered} | chosen
        source.settled = {*source.settled} - {group}
        if p.chance(75):
            source.settled.add(group)
        self.really["a pick changed in chat" if source.restated else "a question answered in chat"] += 1
        self.write(source.files(), source)
        if p.chance(80):
            self.state()  # The next save may follow before anything reads this one.

    def step_move(self, p):
        n, stale = self.shown(p)
        source = self.live[n - 1]
        card = p.of([c for cards in source.columns.values() for c in cards])
        detail = {
            "unit": card,
            "value": p.of(source.columns),
            "rank": p.of(["1i", "2i", "i"]),
        }
        self.act(n, "board", "move", detail, self.arm(p), not stale)

    def undo(self, p, target, page):
        event = next(e for e in self.events if e["id"] == target)
        command = {"kind": "undo", "undoes": target}
        if event["kind"] == "action" and event["widget"] != "board":
            command["answered"] = page.standing.answered_after(event["widget"], target)
        self.post(command, arm=self.arm(p))

    def step_undo(self, p):
        """The user takes back the newest thing they did, or an earlier one."""
        self.shown(p)
        page = self.page()
        mine = [
            e
            for e in self.events
            if e["author"] == "user"
            and e["kind"] not in ("undo", "read", "seen")
            and e["id"] not in page.withdrawn
        ]
        if not mine:
            return self.step_comment(p)
        self.undo(p, (mine[-1] if p.chance(60) else p.of(mine))["id"], page)

    def step_again(self, p):
        """A browser sends again what it already sent."""
        if not self.sent:
            return self.step_comment(p)
        self.ensure()
        layer = {"Leaf-Layer": self.layer()}
        old = p.of(self.sent)
        # A tab words its own acts (`says`), which the command noted here leaves out.
        logged = next((e for e in self.events if e["id"] == old["id"]), {})
        said = {"says": logged["says"]} if "says" in logged else {}
        answer = self.w.request("POST", "/api/event", {**old["command"], **said}, layer)
        hold(
            answer and answer[1].get("ok") and answer[1]["event"]["id"] == old["id"],
            "a-retry-returns-the-first",
            [old, logged, answer and str(answer)[:300]],
        )
        hold(not self.explain((), activates=True), "a-retry-adds-nothing", old)

    # Steps by the agent

    def agent_does(self, p, *args, whole, may=True, activates=False, **options):
        kill = self.kill_of(p)
        for turn in range(2):
            ran, rest = self.run(
                *args,
                kinds=tuple(whole),
                whole=list(whole),
                activates=activates,
                **options,
                **(kill if not turn else {}),
            )
            if not ran.killed:
                break
            if rest:
                return rest
        if may is not None:
            placed = "rewritten-anchor" in ran.out
            hold(
                (ran.code == 0) == bool(may) or placed,
                "agent-command-lands",
                [repr(ran), may],
            )
        hold(bool(rest) == (ran.code == 0), "agent-event-in-log", [repr(ran), rest])
        return rest

    def quoted(self, p):
        """Words the saved source holds once, to stand a thread on."""
        if not self.valid():
            return []
        i = p.of(self.saved.paras)
        words = [w for w in self.saved.paras[i] if self.saved.paras[i].count(w) == 1]
        return ["--quote", p.of(words), "--element", i] if words else []

    def step_ask(self, p):
        asks = p.chance(50)
        self.agent_does(
            p,
            "thread",
            "create",
            self.w.page,
            "--title",
            "Ask",
            "--text",
            f"Thought {len(self.events)}",
            *self.quoted(p),
            *(["--question"] if asks else []),
            whole=["comment"],
            may=self.valid() or None,
            activates=self.valid(),
        )

    def step_add_to_thread(self, p):
        _page, root = self.thread(p)
        if not root:
            return self.step_ask(p)
        whole, extra = ["reply"], []
        kind = p.below(6)
        if kind == 0:
            extra, whole = ["--resolve"], ["reply", "resolve"]
        elif kind == 1:
            extra = self.quoted(p)
        elif kind == 2:
            extra = ["--detach"]
        elif kind == 3:
            extra = ["--ephemeral"]
        elif kind == 4:
            extra = ["--question"]
        self.agent_does(
            p,
            "thread",
            "reply",
            self.w.page,
            root,
            *extra,
            "--text",
            f"Note {len(self.events)}",
            whole=whole,
            may=self.valid() if kind != 3 else None,
            activates=kind != 3,
        )

    def step_agent_thread(self, p):
        page, root = self.thread(p)
        if not root:
            return self.step_ask(p)
        kind = p.below(4)
        theirs = [
            m
            for m in page.messages.values()
            if m["author"] == "agent"
            and m["text"]
            and not m["ephemeral"]
            and "<lf-" not in m["text"]
        ]
        if kind == 0 and theirs:
            self.agent_does(
                p,
                "thread",
                "edit",
                self.w.page,
                p.of(theirs)["id"],
                "--text",
                f"Corrected {len(self.events)}",
                whole=["edit"],
                may=self.w.session,
            )
        elif kind == 1 and len(page.shown[root]) > 1:
            shown = [m for m in page.shown[root] if not m["ephemeral"]]
            if len(shown) > 1:
                self.agent_does(
                    p,
                    "thread",
                    "summarize",
                    self.w.page,
                    "--from",
                    shown[0]["id"],
                    "--through",
                    shown[-1]["id"],
                    "--text",
                    "In short",
                    whole=["summary"],
                    may=None,
                )
        elif page.threads[root]["closed"]:
            self.agent_does(p, "thread", "reopen", self.w.page, root, whole=["reopen"])
        else:
            self.agent_does(
                p, "thread", "resolve", self.w.page, root, whole=["resolve"]
            )

    def step_task(self, p):
        page = self.page()
        open_tasks = [t for t, task in page.tasks.items() if task["open"]]
        if open_tasks and p.chance(60):
            state = p.of(["running", "waiting", "later", "on_hold", *ENDS])
            text = ["--text", "Line"] if state in ("running", "on_hold", "failed", "dropped") else []
            kinds = {"running": ["start"]}.get(state, ["task_status"])
            ran, rest = self.run(
                "task",
                "status",
                self.w.page,
                p.of(open_tasks),
                state,
                *text,
                kinds=("start",) if state == "running" else ("task_status",),
                **self.kill_of(p),
            )
            hold(ran.killed or ran.code == 0, "task-status-lands", repr(ran))
            hold(
                len(rest) <= 1 and (ran.killed or rest),
                "task-status-in-log",
                [rest, kinds],
            )
            return
        _, root = self.thread(p, page)
        subject = p.of(["page", *([root] if root else [])])
        self.agent_does(
            p,
            "task",
            "create",
            self.w.page,
            subject,
            "--title",
            "Do it",
            *(["--gates", "widget:opt"] if self.live and p.chance(30) else []),
            whole=["task"],
        )

    def step_wait(self, p):
        """The agent waits, takes what the user did, and may answer it."""
        if self.hooked:
            return self.step_turn(p)
        heard = self.stirring()
        cursor = self.cursor()
        due = [e["id"] for e in heard if e["seq"] > cursor]
        left = []
        if self.taken_over:
            # One this holder was handed while its thread was closed isn't handed again
            # with the reopening, which says where its reference is.
            left = [
                i
                for i in self.owed(self.page())
                if i not in self.refs and (i in self.again or not self.delivered[i])
            ]
        if not due and not left:
            return
        self.ensure()
        ran, _ = self.run("wait", self.w.page, timeout=60, **self.kill_of(p))
        if ran.killed:
            ran, _ = self.run("wait", self.w.page, timeout=60)
        hold(ran.code == 0, "wait-delivers", repr(ran))
        said = self.whole(ran.json)
        [batch] = said["batches"]
        carried = [e["id"] for e in batch["events"]]
        hold(len(carried) == len(set(carried)), "delivered-once-in-a-batch", carried)
        hold(set(due) <= set(carried), "the-agent-hears-each-act", [due, carried])
        hold(
            set(left) <= set(carried),
            "a-new-session-hears-what-is-owed",
            [left, carried],
        )
        ran, _ = self.run("delivery", "ack", said["id"], **self.kill_of(p))
        if ran.killed:
            ran, _ = self.run("delivery", "ack", said["id"])
        hold(ran.code == 0, "ack-lands", repr(ran))
        self.heard(cursor, carried)
        for e in heard:
            if e["seq"] <= cursor and e["id"] in carried and e["id"] not in left:
                self.tell(e)
        self.take_refs([batch])
        self.check_changes(cursor, carried)
        if p.chance(60):
            self.step_answer(p)

    def stirring(self):
        """What the user did that is for the agent, less what they have since taken back,
        whose undo is for the agent in its place (`unacknowledged` in `events.ts`)."""
        mine = [e for e in self.events if e.get("attention")]
        undone = {e["undoes"] for e in mine if e["kind"] == "undo"}
        return [
            e
            for e in mine
            if e["id"] not in undone
            and not (e["kind"] == "edit" and e["message"] in undone)
        ]

    def taken_back(self):
        """What the user took back, which the agent hears of in its undo alone where it
        hadn't read the act (`unacknowledged`, server/records/events.ts)."""
        return {e["undoes"] for e in self.events if e["kind"] == "undo"}

    def owed(self, page):
        """The newest update each thread owes an answer to."""
        return [
            t["owed"][-1]
            for t in page.threads.values()
            if t["owed"] and t["id"] in page.shown and t["closed"] != "agent"
        ]

    def heard(self, before, carried, replaced=()):
        """What the log now says the agent has, it was handed, and handed once, or told
        is `replaced`."""
        cursor = self.cursor()
        unread = {e["id"] for e in self.stirring()}
        for e in self.events:
            if e.get("attention") and before < e["seq"] <= cursor:
                if e["id"] in replaced or e["id"] not in {*unread, *carried}:
                    continue
                hold(e["id"] in carried, "what-is-acked-was-handed-over", [e, carried])
                self.tell(e)

    def take_refs(self, batches):
        """What the agent was handed says how to answer it."""
        for batch in batches:
            for e in batch["events"]:
                self.check_told(e)
                if ref := (e.get("answer") or {}).get("ref"):
                    self.refs[e["id"]] = self.w.page, ref
                asked = str(e.get("widget", "")).startswith("mq")
                if asked and e["kind"] == "action" and not e["threads"]:
                    # Fault 2 of `histories.md`, counted and played past.
                    hold(KNOWN, "a-pick-is-told-with-the-thread-it-is-in", e)
                    self.really["known: a pick told without its thread"] += 1
            self.check_threads_told(batch)
        carried = {e["id"] for batch in batches for e in batch["events"]}
        self.read_saves |= carried
        unanswerable = (carried & set(self.owed(self.page()))) - self.refs.keys()
        hold(not unanswerable, "a-delivery-says-how-to-answer", [unanswerable, batches])

    def check_threads_told(self, batch):
        """The threads a delivery shows beside its updates read as the page's do."""
        page, rule = self.page(), "a-delivery-shows-threads-as-they-stand"
        for told in batch.get("threads", []):
            thread = page.threads[told["id"]]
            self.really["thread beside a delivery"] += 1
            # The model's "agent" is a thread whose updates are settled, as an answer that
            # closes it settles them (`events.md`), whoever closed it.
            hold(bool(told["resolved"]) == bool(thread["closed"]), rule, [told, thread["closed"]])
            for m in told["messages"]:
                mine = page.messages[m["id"]]
                gone = m["id"] in page.withdrawn
                hold(gone == bool(m.get("withdrawn")), rule, [m, gone])
                hold(gone and not m.get("text") or not gone and m.get("text") == mine["text"], rule, [m, mine])
            for a in told["actions"]:
                hold(a["id"] not in page.withdrawn, rule, a)
            if told["id"] in page.shown and not told["elided"]["messages"] and not told["summaries"]:
                beside = {e["id"] for e in batch["events"]}
                want = {m["id"] for m in page.shown[told["id"]] if not m["ephemeral"]} - beside
                got = {m["id"] for m in told["messages"] if not m.get("ephemeral")}
                resolves = all(e["kind"] == "resolve" for e in batch["events"] if told["id"] in e.get("threads", []))
                hold(resolves or got == want, rule, ["messages", sorted(got), sorted(want)])

    def check_told(self, e):
        """The agent is told which words the user changed in the letter, or answered a
        question with, and no others."""
        if e["kind"] != "action" or e["widget"] not in ("dr", "opt", "optm"):
            return
        rule = "the-agent-hears-the-words-the-user-changed"
        event = next(x for x in self.events if x["id"] == e["id"])
        value, said = e["detail"].get("value"), event["detail"].get("value")
        hold(
            {**e["detail"], "value": said} == {"value": said, **event["detail"]},
            rule,
            [e, event],
        )
        # A pick goes without an option rewritten since.
        rest = self.page().standing.read({**event, "unit": e["widget"], "value": said,
                                           "words": event["detail"].get("words", [])})
        hold(value in (said, rest and rest["value"]), rule, [e, event])
        before = Page([x for x in self.events if x["seq"] < event["seq"]], self.live)
        if e["verb"] == "answer":
            # From a tab on an older version, its facts are read in that version.
            made = event["revision"]
            there = [
                x
                for x in self.events
                if x["kind"] in ("activation", "action", "undo")
                and x["seq"] < event["seq"] and x.get("revision", 0) <= made
            ]
            stood = Page([x for x in there if x["kind"] != "undo" or x["undoes"] in {y["id"] for y in there}], self.live[:made]).standing.words(e["widget"])
            told = e.get("words", e["detail"].get("words", []))
            # A Done that sends the words itself says what its tab showed.
            hold(told == event["detail"].get("words", stood), rule, [e, stood])
        if e["verb"] != "edit" or event["revision"] != len(before.brought_by):
            return
        was, now = paragraphs(before.standing.draft()), paragraphs(e["detail"]["value"])
        if was is not None and now is not None:
            want = [part for name, part in now.items() if was.get(name) != part]
            # The changes of an earlier save the agent never read are in this one, and
            # so may be those of one whose handover was never acknowledged.
            through = max(
                [x["through"] for x in self.events if x["kind"] == "ack"] or [0]
            )
            unread, unsure, reading = [], [], True
            for x in reversed(self.events[: event["seq"] - 1]):
                if x.get("widget") != "dr" or x["id"] in before.withdrawn:
                    continue
                if x["id"] in self.read_saves and x["seq"] <= through:
                    break
                unsure += x.get("facts", {}).get("words", [])
                if x["id"] in self.read_saves:
                    reading = False
                if reading:
                    unread += x.get("facts", {}).get("words", [])
            told = e.get("words", [])
            hold({*want} <= {*told} <= {*want, *unsure}, rule, [e, want, unsure])
            # A save the agent read told it these, though the user has since taken it back:
            # `words` holds what changed since the agent last received the log.
            heard = {w for x in self.events if x["id"] in self.read_saves & before.withdrawn
                     and x["seq"] <= through for w in x.get("facts", {}).get("words", [])}
            missing = [w for w in unread if w in now.values() and w not in told and w not in heard]
            rule = "the-agent-hears-every-word-changed"
            note(self.noted, not missing, rule, [e, missing])

    def check_changes(self, before, carried):
        """A delivery carries each change to a draft or a card as it then stands, once,
        and none the user replaced or took back before the agent heard of it."""
        # The delivery was read once its last version was live, just before its pickup.
        through = [e["seq"] for e in self.events if e["kind"] == "pickup"][-1]
        then = Page(
            [e for e in self.events if e["seq"] <= before], self.live
        ).standing.winners()
        now = Page(
            [e for e in self.events if e["seq"] <= through], self.live
        ).standing.winners()
        by_id = {e["id"]: e for e in self.events}
        undone = {
            e["undoes"]: e["id"]
            for e in self.events
            if e["kind"] == "undo" and e["seq"] <= through
        }
        for key in then.keys() | now.keys():
            if key[2] not in ("edit", "move"):
                continue
            was, stands = then.get(key), now.get(key)
            told = [
                i
                for i in carried
                if by_id[i]["kind"] == "action"
                and by_id[i]["widget"] == key[0]
                and by_id[i]["detail"].get("unit", key[0]) == key[1]
            ]
            new = stands and (not was or was["id"] != stands["id"])
            hold(
                told == ([stands["id"]] if new else []),
                "a-delivery-carries-what-changed",
                [key, was, stands, told],
            )
            if was and was["id"] in undone:
                hold(
                    undone[was["id"]] in carried,
                    "a-delivery-carries-what-changed",
                    [key, was, "undone"],
                )

    def tell(self, e, stands=True):
        """The agent is told of `e`: once, and once more by a new holder of the page or
        where an undo brings it back. A reading that says `e` is replaced tells of it
        with `stands` false."""
        if e["id"] in self.again:
            self.again.remove(e["id"])
            self.told_at[e["id"]] = len(self.events)
            return
        told, self.told_at[e["id"]] = self.told_at.get(e["id"]), len(self.events)
        self.delivered[e["id"]] += 1
        if told is not None and self.brought_back(e, told):
            hold(self.stands(e) or not stands, "delivered-once", e)
            return
        hold(self.delivered[e["id"]] == 1, "delivered-once", e)

    def stands(self, e):
        """Whether `e` is what now holds its place."""
        page = self.page()
        if e["kind"] == "action":
            return e["id"] in {a["id"] for a in page.standing.winners().values()}
        place = self.place(e)
        held = [
            o["id"]
            for o in self.events
            if o["kind"] != "action"
            and o["id"] not in page.withdrawn
            and self.place(o) == place
        ]
        return place not in page.withdrawn and held[-1:] == [e["id"]]

    def place(self, e):
        """What an act sets: a widget's verb on a unit, or a message's words."""
        if e["kind"] == "action":
            detail = e["detail"]
            unit = detail["unit"] if e["verb"] == "move" else e["widget"]
            return e["widget"], unit, e["verb"]
        return e["message"] if e["kind"] == "edit" else e["id"]

    def brought_back(self, event, told):
        """Whether the user has taken back, since the log stood at `told`, what they
        later put in the place of `event`, or pressed Done again over a pick."""
        if event.get("verb") == "choose" and any(
            (e.get("widget"), e.get("verb")) == (event["widget"], "answer")
            for e in self.events[told:]
        ):
            return True
        by_id = {e["id"]: e for e in self.events}
        undone = [by_id[e["undoes"]] for e in self.events[told:] if e["kind"] == "undo"]
        return any(
            e["seq"] > event["seq"] and self.place(e) == self.place(event)
            for e in undone
        )

    def take_replaced(self, batch):
        """What a late reading leaves out, by its id, it shows what replaced, unless a
        version the agent wrote took it back."""
        by_id = {e["id"]: e for e in self.events}
        page = self.page()
        for i in batch.get("replaced", []):
            e = by_id[i]
            instead = any(
                s["seq"] > e["seq"]
                and (
                    s.get("undoes") in (i, self.place(e))
                    or (
                        s["kind"] != "undo"
                        and self.place(s) == self.place(e)
                        and self.stands(by_id[s["id"]])
                    )
                )
                for s in batch["events"]
                if s.get("author") == "user"
            )
            # What replaced it is unsent while the user is back at the question.
            instead |= e.get("widget") == "optm" and not page.standing.said.get("optm")
            gone = e["kind"] == "action" and not any(
                a["id"] == i for held in page.standing.at.values() for a in held
            )
            hold(
                not self.stands(e) and (instead or (gone and i not in page.withdrawn)),
                "what-a-late-reading-leaves-out-was-replaced",
                [e, batch["replaced"], [s["id"] for s in batch["events"]]],
            )
            if e.get("attention"):
                self.tell(e, stands=False)

    def cursor(self):
        return max((e["through"] for e in self.events if e["kind"] == "ack"), default=0)

    def step_hook(self, p):
        """Pi's hooks run around a turn, and hand the agent what the user did."""
        if not (self.w.session and self.w.pi):
            return self.step_wait(p)
        self.ensure()
        for event in ("UserPromptSubmit", "Stop")[: 1 + p.chance(50)]:
            before = self.cursor()
            due = [e["id"] for e in self.stirring() if e["seq"] > before]
            payload = {
                "hook_event_name": event,
                "session_id": self.w.session,
                "cwd": str(self.w.root),
                "prompt": "Go on",
            }
            ran, _ = self.run(
                "hook", "--harness", "pi", stdin=json.dumps(payload), activates=False
            )
            hold(ran.code == 0, "hook-answers", repr(ran))
            batches = [
                batch
                for line in ran.out.split("\n")
                if line
                for said in strings(json.loads(line))
                for batch in self.handed(said)
            ]
            if event == "UserPromptSubmit":
                hold(
                    self.cursor() >= before + bool(due),
                    "the-agent-hears-each-act",
                    [due, repr(ran)],
                )
            self.heard(
                before,
                [e["id"] for batch in batches for e in batch["events"]],
                [i for batch in batches for i in batch.get("replaced", [])],
            )
            for batch in batches:
                self.take_replaced(batch)
            self.take_refs(batches)
            if event == "UserPromptSubmit" and p.chance(50):
                self.step_answer(p)

    def step_turn(self, p):
        """Claude Code runs a turn, whose hooks hand over what the user did, and whose
        transcript says what of it the model saw: nothing of a prompt the user stopped."""
        if not self.w.session or self.w.pi:
            return self.step_hook(p)
        self.ensure()
        transcript = self.w.root / "transcript.jsonl"
        prompt = f"prompt-{len(self.events)}-{self.w.ran}"

        def hook(event, enters=True):
            payload = {
                "hook_event_name": event,
                "session_id": self.w.session,
                "prompt_id": prompt,
                "transcript_path": str(transcript),
                "cwd": str(self.w.root),
                "prompt": "Go on",
            }
            ran, _ = self.run(
                "hook", "--harness", "claude-code", stdin=json.dumps(payload)
            )
            hold(ran.code == 0, "hook-answers", repr(ran))
            context = ""
            for line in filter(None, ran.out.split("\n")):
                context += (json.loads(line).get("hookSpecificOutput") or {}).get(
                    "additionalContext", ""
                )
            if not enters:
                return
            records = [
                {"type": "user", "promptId": prompt, "message": {"content": "Go on"}}
            ]
            if context:
                records.append(
                    {
                        "type": "attachment",
                        "attachment": {
                            "type": "hook_additional_context",
                            "content": [context],
                            "hookName": event,
                        },
                    }
                )
            with open(transcript, "a") as f:
                f.writelines(json.dumps(r) + "\n" for r in records)
            self.take_context(context)

        def untold():
            return [e["id"] for e in self.stirring() if not self.delivered[e["id"]]]

        due = untold()
        stopped = p.chance(20)
        hook("UserPromptSubmit", enters=not stopped)
        self.hooked = True
        if stopped:
            return
        hold(not set(due) & set(untold()), "the-agent-hears-each-act", [due, untold()])
        for _ in range(p.below(3)):
            if p.chance(50):
                self.step_comment(p)
            hook("PostToolBatch")
            if p.chance(50):
                self.step_answer(p)
        if p.chance(80):
            hook("Stop")

    def whole(self, said):
        """A delivery printed in parts, read to its end as each part says to."""
        text = ""
        while "part" in said:
            text += said["text"]
            if not said["next"]:
                return json.loads(text)
            ran, _ = self.run(*said["next"].split()[1:])
            hold(ran.code == 0, "delivery-reads", repr(ran)[:900])
            said = ran.json
        return said

    def handed(self, context):
        """The batches a hook's words to the model hand over, whole or by a pointer,
        which the model reads. A reminder after them has the reference for each answer
        still owed."""
        from leaf.agents.delivery import inline_delivery

        for ref in re.findall(r"`leaf thread reply (\w+:[^`]+)`", context):
            self.refs[ref.split(":")[0]] = self.w.page, ref
        found = inline_delivery(context)
        if found:
            return found[0]["batches"]
        if read := re.search(
            r"leaf delivery read (\w+)", context if "<leaf-delivery" in context else ""
        ):
            ran, _ = self.run("delivery", "read", read.group(1))
            hold(ran.code == 0, "delivery-reads", repr(ran))
            return self.whole(ran.json)["batches"]
        return []

    def take_context(self, context):
        """The model reads what a hook added to its turn."""
        batches = self.handed(context)
        page = self.page()
        for batch in batches:
            ids = {e["id"] for e in batch["events"]}
            for e in batch["events"]:
                # A reading of a thread's newer words gives an older one still owed too.
                again = self.delivered[e["id"]] and any(
                    e["id"] in t["owed"] and ids & {*t["owed"]} - {e["id"]}
                    for t in page.threads.values()
                )
                if e.get("attention") and not again:
                    self.tell(e)
            self.take_replaced(batch)
        self.take_refs(batches)

    def step_watch(self, p):
        """The agent waits before the user acts, and the page's server dies meanwhile."""
        if not self.live:
            return self.step_save(p)
        if self.hooked:
            return self.step_turn(p)
        self.ensure()
        if self.cursor() < max(
            (e["seq"] for e in self.events if e.get("attention")), default=0
        ):
            return self.step_wait(p)
        if self.taken_over and any(t["owed"] for t in self.page().threads.values()):
            return self.step_wait(p)
        begun = self.w.begin("wait", self.w.page)
        time.sleep(p.below(4) / 10 + world.START)
        if p.chance(30):
            pid = self.w.server_pid()
            os.kill(pid, signal.SIGKILL)
            self.kills += 1
            until = time.monotonic() + 60
            while time.monotonic() < until:
                found = self.w.server_pid()
                if found not in (None, pid) and self.w.request("GET", "/api/state"):
                    break
                time.sleep(0.05)
            else:
                hold(False, "a-watch-revives-a-dead-server", self.w.processes())
        before = self.cursor()
        said = self.post(
            {
                "kind": "comment",
                "revision": len(self.live),
                "text": "While you wait",
                "viewing": ["g-opt"],
            }
        )
        ran = self.w.finish(begun, timeout=60)
        self.explain((), activates=False)
        hold(ran.code == 0, "wait-delivers", repr(ran))
        delivery = self.whole(ran.json)
        carried = [e["id"] for b in delivery["batches"] for e in b["events"]]
        if self.taken_over and carried and said["id"] not in carried:
            # The wait ended at once, with what the last holder left owed.
            ran, _ = self.run("delivery", "ack", delivery["id"])
            hold(ran.code == 0, "ack-lands", repr(ran))
            ran, _ = self.run("wait", self.w.page, timeout=60)
            hold(ran.code == 0, "wait-delivers", repr(ran))
            delivery = self.whole(ran.json)
            carried = [e["id"] for b in delivery["batches"] for e in b["events"]]
        hold(said["id"] in carried, "the-agent-hears-each-act", [said, carried])
        ran, _ = self.run("delivery", "ack", delivery["id"])
        hold(ran.code == 0, "ack-lands", repr(ran))
        self.heard(before, carried)
        self.take_refs(delivery["batches"])

    def step_answer(self, p):
        """The agent answers an update it was handed, as its delivery says to."""

        def owed():
            return [i for i in self.owed(self.page()) if i in self.refs]

        if any(self.refs[i][0] != self.w.page for i in owed()):
            # A reference names the page by where it stood, and `leaf page state` gives
            # the agent the one for each answer it owes where the page stands now.
            ran, _ = self.run("page", "state", self.w.page, activates=True)
            now = {
                a["id"]: a["answer"]["ref"]
                for a in ran.json["activity"]["answers"]
                if "ref" in a["answer"]
            }
            lost = set(owed()) - now.keys()
            hold(not lost, "a-moved-page-still-says-how-to-answer", [lost, now])
            self.refs |= {i: (self.w.page, now[i]) for i in now if i in self.refs}
        page = self.page()
        waiting = [(i, self.refs[i][1]) for i in owed()]
        if not waiting:
            return
        item, ref = p.of(waiting)
        root = (
            page.thread_of.get(item)
            or page.thread_of[
                next(e["message"] for e in self.events if e["id"] == item)
            ]
        )
        newest = page.threads[root]["owed"][-1]
        kind = p.below(11)
        text = ["--text", f"Answer {len(self.events)}"]
        whole = ["reply"]
        declare = {
            0: ["--done", *text],
            1: ["--done", "--resolve", *text],
            2: ["--no-reply"],
            3: ["--task", "Later work", *text],
            4: ["--question", *text],
            5: ["--ephemeral", *text],
            6: ["--done", *self.quoted(p), *text],
            7: ["--task", "Put off", "--later", *text],
            8: ["--task", "Held", "--on-hold", "the lab", *text],
            9: ["--task", "At it", "--running", "Reading", *text],
            10: ["--task", "Gated", "--gates", "widget:opt", *text],
        }[kind]
        if kind in (1, 9):
            whole = ["reply", "resolve" if kind == 1 else "start"]
        self.agent_does(
            p,
            "thread",
            "reply",
            ref,
            *declare,
            whole=whole,
            may=(self.valid() if newest == item else None) if kind != 5 else None,
            activates=kind != 5,
        )

    def step_suggest(self, p):
        """The author proposes a change, which settles a thread where it is accepted."""
        page = self.page() if self.live else None
        source = (self.saved or self.source).copy()
        source.bad, source.restated = None, set()
        if source.suggestion and p.chance(50):
            if p.chance(50):
                source.restated = {source.suggestion["id"]}
            else:
                source.suggestion = None
        else:
            mine = [
                r
                for r in (page.shown if page else ())
                if page
                and page.messages[r]["author"] == "user"
                and r not in page.withdrawn
            ]
            source.suggestion = {
                "id": f"sug{len(self.events)}",
                "resolves": p.of(mine) if mine and p.chance(80) else None,
            }
        self.settle()
        self.write(source.files(), source)

    def step_offer(self, p):
        """The agent asks in a thread with a widget."""
        page, root = self.thread(p)
        if not root or page.threads[root]["closed"]:
            return self.step_ask(p)
        n = len(self.events)
        self.agent_does(
            p,
            "thread",
            "reply",
            self.w.page,
            root,
            "--text",
            f'Which? <lf-options id="mq{n}"><lf-option id="mq{n}a">A</lf-option>'
            f'<lf-option id="mq{n}b">B</lf-option></lf-options>',
            whole=["reply"],
            may=self.valid(),
            activates=True,
        )

    def step_reoffer(self, p):
        """The agent edits a message that asks: to plain words, to the question again, or
        to the question with other words for its options."""
        page = self.page()
        asked = [
            m
            for m in page.messages.values()
            if m["author"] == "agent" and re.search(r"Which\?|Never mind", m["text"] or "")
            and m["id"] not in page.withdrawn and not m["ephemeral"]
        ]
        if not asked:
            return self.step_offer(p)
        message = p.of(asked)
        first = next(e for e in self.events if e["id"] == message["id"])["text"]
        text = p.of(["Never mind, I'll use A.", first, first.replace(">B<", f">B{self.count}<")])
        if text == message["text"]:  # An edit that changes nothing is refused.
            text = first.replace(">A<", f">A{len(self.events)}<")
        self.agent_does(p, "thread", "edit", self.w.page, message["id"], "--text", text,
                        whole=["edit"], may=self.valid() and self.w.session, activates=True)
        self.really["question taken out of its message" if "Never" in text else "question put again"] += 1

    def step_layer(self, p):
        """The agent changes the packages the page selects."""
        self.settle()
        kill = self.kill_of(p)
        packages = p.of([[], ["ui"], ["reading"], ["ui", "diagram"]])
        flags = [f for name in packages for f in ("--package", name)] or [
            "--no-packages"
        ]
        begun = self.w.begin("page", "init", self.w.page, *flags, kill=kill.get("kill"))
        ran = self.w.finish(begun, kill_after=kill.get("kill_after"))
        self.kills += ran.killed
        hold(ran.killed or ran.code == 0, "layer-changes", repr(ran))
        stands = json.loads((self.w.page / "layer.json").read_text())["packages"]
        hold(stands == packages or ran.killed, "layer-changes", [stands, packages])
        if stands != self.saved.layer:
            source = self.saved.copy()
            source.layer = stands
            self.saved = source
            if source.bad is None:
                self.saves.append(source)
        self.explain(())
        if ran.killed or not self.w.server_pid():
            self.up = False

    def step_decide(self, p):
        """The user answers a suggestion, or a widget the agent asked with in a thread."""
        n, stale = self.shown(p)
        page = self.page()
        asked = [
            w
            for w, root in page.asks.items()
            if not page.threads[root]["closed"] and root in page.shown
        ]
        made = self.live[n - 1].suggestion
        if made and (not asked or p.chance(60)):
            if page.standing.winners().get((made["id"], made["id"], "decide")):
                return
            self.act(
                n,
                made["id"],
                "decide",
                {"outcome": p.of(["accept", "accept", "reject"])},
                self.arm(p),
                not stale,
                True,
            )
        elif asked:
            widget = p.of(asked)
            self.act(
                n,
                widget,
                "choose",
                {"value": [widget + p.of("ab")]},
                self.arm(p),
                True,
                True,
            )
        else:
            self.step_pick(p)

    def step_crowd(self, p):
        """Several tabs send at once, one of them twice, as a save lands under them."""
        self.shown(p)
        n, source = len(self.live), self.live[-1]
        if p.chance(50):
            self.step_save(p)
        commands = []
        for _ in range(2 + p.below(3)):
            self.count += 1
            command = {"revision": n, "attempt": f"attempt-{self.count:012d}"}
            command |= p.of(
                [
                    {
                        "kind": "comment",
                        "text": f"Crowd {self.count}",
                        "viewing": ["g-opt"],
                    },
                    {
                        "kind": "action",
                        "widget": "opt",
                        "verb": "choose",
                        "detail": {"value": [p.of(source.options["opt"])]},
                        "answered": True,
                    },
                    {
                        "kind": "action",
                        "widget": "dr",
                        "verb": "edit",
                        "detail": {"value": f"Crowd {self.count}"},
                        "answered": True,
                    },
                ]
            )
            commands.append(command)
        commands.append(commands[0])
        saving = self.pending() is not None
        layer = {"Leaf-Layer": self.layer_before, "Leaf-View-Revision": str(n)}
        answers = self.w.finish_posts(self.w.begin_posts(commands, layer))
        self.explain(("comment", "action"), activates=True)
        order = {e["id"]: e["seq"] for e in self.events}
        landed = {}
        for command, answer in zip(commands, answers, strict=True):
            hold(answer, "gesture-answered", command)
            if answer["ok"]:
                hold(answer["id"] in order, "gesture-in-log-once", [command, answer])
                hold(
                    landed.setdefault(command["attempt"], (command, answer["id"]))[1]
                    == answer["id"],
                    "a-retry-returns-the-first",
                    answer,
                )
            else:
                hold(saving, "ordinary-gesture-refused", [command, answer])
        for command, i in sorted(landed.values(), key=lambda pair: order[pair[1]]):
            self.sent.append({"command": command, "id": i})

    # Steps by the machine

    def step_stop(self, p):
        ran, _ = self.run("server", "stop", self.w.page, **self.kill_of(p))
        if ran.killed:
            ran, _ = self.run("server", "stop", self.w.page)
        hold(ran.code == 0, "server-stops", repr(ran))
        self.up = False
        if self.w.server_pid():
            # Its address and lease are free, and its process may take a moment more.
            self.really["a stop answered before its server ended"] += 1
            until = time.monotonic() + 5
            while self.w.server_pid() and time.monotonic() < until:
                time.sleep(0.01)
        hold(not self.w.server_pid(), "a-stopped-server-is-gone", self.w.processes())

    def step_kill_server(self, p):
        self.ensure()
        pid = self.w.server_pid()
        if pid:
            os.kill(pid, signal.SIGKILL)
            self.kills += 1
        self.up = False
        if p.chance(60):
            self.serve()

    def step_start_twice(self, p):
        """Two starts at once end with one server, whose address both print."""
        if p.chance(50) and self.up:
            os.kill(self.w.server_pid(), signal.SIGKILL)
            self.kills += 1
        begun = [self.w.begin("server", "start", self.w.page) for _ in range(2)]
        ran = [self.w.finish(b) for b in begun]
        self.explain(())
        for r in ran:
            hold(r.code == 0, "each-start-answers", repr(r))
        hold(
            ran[0].json["url"] == ran[1].json["url"],
            "one-address",
            [repr(r) for r in ran],
        )
        self.w.url = ran[0].json["url"]
        self.up = True
        until = time.monotonic() + 20
        while True:
            serving = [line for _, line in self.w.processes() if " _serve " in line]
            if len(serving) == 1 or time.monotonic() > until:
                break
            time.sleep(0.02)
        hold(len(serving) == 1, "one-server", serving)

    def step_replace_server(self, p):
        """A start that changes how the page is served replaces its server."""
        self.ensure()
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            port = free.getsockname()[1]
        old = self.w.server_pid()
        ran, _ = self.run(
            "server", "start", self.w.page, "--port", port, **self.kill_of(p)
        )
        if ran.killed:
            return self.serve()
        hold(
            ran.code == 0 and f":{port}/" in ran.json["url"], "server-starts", repr(ran)
        )
        self.w.url = ran.json["url"]
        until = time.monotonic() + 20
        while self.w.pid_alive(old) and time.monotonic() < until:
            time.sleep(0.02)
        hold(not self.w.pid_alive(old), "a-replaced-server-ends", self.w.processes())

    def step_contend(self, p):
        """Commands that change the page's server, all at once, leave it servable."""
        self.settle()
        commands = [
            ("server", "start", self.w.page),
            ("server", "start", self.w.page),
            ("server", "stop", self.w.page),
            ("page", "state", self.w.page),
        ]
        begun = [self.w.begin(*p.of(commands)) for _ in range(2 + p.below(3))]
        killed = False
        if p.chance(30) and (pid := self.w.server_pid()):
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            self.kills += 1
            killed = True
        for b in begun:
            ran = self.w.finish(b)
            hold("Traceback" not in ran.err, "command-crashed", repr(ran))
            # A start beside a stop may find the page stopped, and says so.
            stops = any(b[1][1] == "stop" for b in begun)
            hold(ran.code == 0 or stops or killed, "each-start-answers", repr(ran))
        self.explain(())
        self.up = False
        self.serve()
        until = time.monotonic() + 20
        while True:
            serving = [line for _, line in self.w.processes() if " _serve " in line]
            if len(serving) == 1 or time.monotonic() > until:
                break
            time.sleep(0.02)
        hold(len(serving) == 1, "one-server", serving)

    def step_start_killed(self, p):
        """A start ends partway, or its server does; the next start serves the page."""
        if p.chance(50):
            faults.arm(Path(f"{self.w.trigger}.server"), *self.point(p))
            self.w.finish(self.w.begin("server", "start", self.w.page))
        else:
            kill = (
                {"kill": self.point(p)}
                if p.chance(60)
                else {"kill_after": p.below(600) / 1000}
            )
            self.w.leaf("server", "start", self.w.page, **kill)
        self.kills += 1
        self.explain(())
        faults.disarm(Path(f"{self.w.trigger}.server"))
        self.serve()

    def step_together(self, p):
        """Commands and a comment all at once, with a save waiting to go live."""
        self.shown(p)
        if p.chance(70):
            self.step_save(p)
        n = len(self.live)
        pending = self.pending()
        commands = [
            ("page", "state", self.w.page),
            ("page", "stamp", self.w.page, "--text", "At once"),
            ("thread", "create", self.w.page, "--title", "T", "--text", "At once"),
            ("task", "create", self.w.page, "page", "--title", "At once"),
        ]
        layer = {"Leaf-Layer": self.layer_now, "Leaf-View-Revision": str(n)}
        begun = [self.w.begin(*p.of(commands)) for _ in range(2 + p.below(2))]
        self.count += 1
        command = {
            "kind": "comment",
            "revision": n,
            "text": "Meanwhile",
            "viewing": ["g-opt"],
            "attempt": f"attempt-{self.count:012d}",
        }
        answer = self.w.request("POST", "/api/event", command, layer)
        ran = [self.w.finish(b) for b in begun]
        for r in ran:
            hold(
                "Traceback" not in r.err and r.code in (0, 1),
                "command-crashed",
                repr(r),
            )
        hold(
            answer and answer[1].get("ok"),
            "ordinary-gesture-refused",
            [command, answer and [answer[1].get("ok"), answer[1].get("error")]],
        )
        self.sent.append({"command": command, "id": answer[1]["event"]["id"]})
        rest = self.explain(
            ("version", "comment", "task"), activates=pending is not None
        )
        landed = sum(r.code == 0 and "state" not in r.args for r in ran)
        hold(
            len(rest) == landed + 1,
            "each-command-lands-once",
            [rest, [repr(r) for r in ran]],
        )

    def step_overlap(self, p):
        """One command stands still at one of its file operations while others run."""
        self.shown(p)
        n = len(self.live)
        layer = {"Leaf-Layer": self.last_layer, "Leaf-View-Revision": str(n)}
        if p.chance(60):
            self.step_save(p)
        note = lambda: f"Overlap {self.w.ran}"
        _page, root = self.thread(p)
        choices: list[tuple[tuple, tuple]] = [
            (("page", "state", self.w.page), ()),
            (("page", "stamp", self.w.page, "--text", note()), ("version",)),
            (
                ("thread", "create", self.w.page, "--title", "T", "--text", note()),
                ("comment",),
            ),
            (("task", "create", self.w.page, "page", "--title", note()), ("task",)),
            (("server", "start", self.w.page), ()),
            (("server", "stop", self.w.page), ()),
        ]
        if root:
            reply = ("thread", "reply", self.w.page, root, "--detach", "--text", note())
            choices += [((*reply, "--resolve"), ("reply", "resolve"))] * 2
            choices.append((("thread", "resolve", self.w.page, root), ("resolve",)))
        first, whole = p.of(choices)
        begun = [(self.w.begin(*first, kill=(1 + p.below(10 if world.BUN else 30), "pause")), whole)]
        held = self.w.stopped(begun[0][0])
        for _ in range(1 + p.below(2)):
            args, kinds = p.of(choices)
            begun.append((self.w.begin(*args), kinds))
        self.count += 1
        command = {
            "kind": "comment",
            "revision": n,
            "text": note(),
            "viewing": ["g-opt"],
            "attempt": f"attempt-{self.count:012d}",
        }
        posting = self.w.begin_posts([command], layer)
        # Whoever needs what the still one holds waits for it, and the rest get by.
        time.sleep(p.below(8) / 10 + world.START)
        self.really["held a command"] += held
        if held:
            os.kill(begun[0][0][0], signal.SIGCONT)
        ran = [(self.w.finish(b), kinds) for b, kinds in begun]
        [answer] = self.w.finish_posts(posting)
        starts = any(b[0][1][0] == "server" for b in begun)
        hold(answer or starts, "gesture-answered", command)
        landed = []
        for r, kinds in ran:
            hold(
                "Traceback" not in r.err and r.code in (0, 1),
                "command-crashed",
                repr(r),
            )
            bad = self.saved.bad and "invalid" in r.out
            hold(
                r.code == 0 or bad or "stamp" in r.args or r.args[0] == "server",
                "agent-command-lands",
                repr(r),
            )
            if r.code == 0 and kinds:
                landed.append(kinds)
        before = len(self.events)
        self.explain(("version", "comment", "task", "reply", "resolve"))
        fresh = [
            e
            for e in self.events[before:]
            if e["kind"] in ("version", "comment", "task", "reply", "resolve")
        ]
        mine = [e for e in fresh if e["author"] == "user"]
        if answer and answer["ok"]:
            self.sent.append({"command": command, "id": answer["id"]})
        elif answer:
            hold(False, "ordinary-gesture-refused", [command, answer])
        elif mine:
            self.sent.append({"command": command, "id": mine[0]["id"]})
        hold(
            len(mine) == bool(mine) and (mine or not (answer and answer["ok"])),
            "gesture-in-log-once",
            fresh,
        )
        theirs = Counter(e["kind"] for e in fresh if e["author"] != "user")
        want = Counter(kind for kinds in landed for kind in kinds)
        hold(
            theirs == want,
            "each-command-lands-once",
            [fresh, [repr(r) for r, _ in ran]],
        )
        for a, b in pairwise(fresh):
            if a["kind"] == "reply":
                hold(
                    b["kind"] == "resolve" and b["seq"] == a["seq"] + 1,
                    "all-or-nothing",
                    [a, b],
                )
        if starts:
            self.up = False
            self.serve()

    def step_server_held(self, p):
        """The page's server stands still partway through taking an act, while the agent
        runs commands and another tab sends."""
        self.shown(p)
        n = len(self.live)
        layer = {"Leaf-Layer": self.last_layer, "Leaf-View-Revision": str(n)}
        self.settle()
        trigger = Path(f"{self.w.trigger}.server")
        faults.arm(trigger, 1 + p.below(4), "pause")
        commands = []
        for _ in range(2):
            self.count += 1
            commands.append(
                {
                    "kind": "comment",
                    "revision": n,
                    "text": f"Held {self.count}",
                    "viewing": ["g-opt"],
                    "attempt": f"attempt-{self.count:012d}",
                }
            )
        first = self.w.begin_posts(commands[:1], layer)
        pid, until = self.w.server_pid(), time.monotonic() + 1
        while (
            held := self.w.state_of(pid) == "T"
        ) is False and time.monotonic() < until:
            time.sleep(0.005)
        faults.disarm(trigger)
        second = self.w.begin_posts(commands[1:], layer)
        choices = [
            (("page", "state", self.w.page), 0),
            (("task", "create", self.w.page, "page", "--title", "Held"), 1),
            (("thread", "create", self.w.page, "--title", "T", "--text", "Held"), 1),
        ]
        begun = [
            (self.w.begin(*args), lands)
            for args, lands in (p.of(choices), p.of(choices))
        ]
        time.sleep(p.below(8) / 10 + world.START)
        self.really["held the server"] += held
        if held:
            os.kill(pid, signal.SIGCONT)
        ran = [(self.w.finish(b), lands) for b, lands in begun]
        for r, _ in ran:
            hold(r.code == 0, "agent-command-lands", repr(r))
        answers = self.w.finish_posts(first) + self.w.finish_posts(second)
        before = len(self.events)
        self.explain(("comment", "task"))
        fresh = [e for e in self.events[before:] if e["kind"] in ("comment", "task")]
        hold(
            len(fresh) == 2 + sum(lands for _, lands in ran),
            "each-command-lands-once",
            fresh,
        )
        order = {e["id"]: e["seq"] for e in fresh}
        for command, answer in sorted(
            zip(commands, answers, strict=True),
            key=lambda pair: order.get((pair[1] or {}).get("id"), 0),
        ):
            hold(
                answer and answer["ok"] and answer["id"] in order,
                "gesture-in-log-once",
                [command, answer],
            )
            self.sent.append({"command": command, "id": answer["id"]})

    @property
    def layer_before(self):
        """The layer an open tab speaks, asked without bringing a save live."""
        identity = self.last_layer
        return identity

    @property
    def layer_now(self):
        return self.layer()

    def step_move_page(self, p):
        """The page's folder is moved, while it is served or not."""
        served = self.up and self.w.server_pid()
        to = self.w.page.with_name(f"page{self.w.ran}")
        self.explain(())
        self.check_feed()
        self.w.page.rename(to)
        self.w.page = to
        # A turn that hasn't confirmed what its hook handed over did so for the old
        # folder, so the next hears it again.
        self.again |= {
            e["id"]
            for e in self.events
            if self.delivered[e["id"]] and e["seq"] > self.cursor()
        }
        # A tab names its page by where the folder stood, so the user opens it anew.
        self.browser_url = None
        self.up = False
        if served:
            deadline = time.monotonic() + 40
            while self.w.server_pid() and time.monotonic() < deadline:
                time.sleep(0.05)
            hold(
                not self.w.server_pid(), "a-moved-pages-server-ends", self.w.processes()
            )

    # What holds after any step

    def check(self):
        """Every reading of the page says what the model does."""

        def through(reading):
            return reading["browser"] and reading["browser"]["basis"]["through_seq"]

        state = self.state()
        fresh = self.w.leaf_read(self.w.page)
        for _ in range(3):
            if through(state) == through(fresh):
                break
            state = self.state()  # The server added its own bookkeeping meanwhile.
            fresh = self.w.leaf_read(self.w.page)
        self.compare(state, fresh)
        if state["browser"]:
            self.follow(state)
        until = time.monotonic() + 5
        while True:
            drafts = self.get("/api/drafts")[1]["drafts"]
            # An undone save's words are kept for Resume writing until new ones
            # replace them, one save's ahead of another's.
            rest = drafts.get(LETTER, {}).get("text", "")
            for was in sorted(self.undone_letters, key=len, reverse=True):
                rest = rest.replace(was, "", 1)
            if LETTER not in self.typed and LETTER in drafts and not rest.strip():
                del drafts[LETTER]
            # The tab names the attempt of words it gave back to their field itself.
            same = {
                c: (
                    d["attempt"] if d["attempt"] else drafts.get(c, {}).get("attempt"),
                    d["text"],
                )
                for c, d in self.typed.items()
            } == {c: (d["attempt"], d["text"]) for c, d in drafts.items()}
            if same or time.monotonic() > until:
                break
            time.sleep(0.05)
        hold(same, "typed-words-stay", [drafts, self.typed])
        page = self.page()
        self.check_user_events()
        self.check_state(fresh, page)
        self.check_versions(state)
        if self.setup.get("tab") and self.live:
            self.check_tab(page)

    def check_user_events(self):
        mine = [
            e
            for e in self.events
            if e["author"] == "user" and e["kind"] not in ("read", "seen")
        ]
        hold(
            [e["attempt"] for e in mine]
            == [s["command"]["attempt"] for s in self.sent],
            "each-act-in-the-log-once-in-order",
        )
        for e, sent in zip(mine, self.sent, strict=True):
            for key, value in sent["command"].items():
                hold(e[key] == value, "an-act-kept-as-sent", [e, sent])

    def check_words(self):
        """Each act says what the page said of what it names, as the user saw it, and
        the page's history shows it in those words."""
        rows = {
            row["id"]: row.get("action")
            for row in (self.w.leaf_read(self.w.page)["browser"] or {}).get(
                "history", []
            )
        }
        rule = "an-act-says-what-was-seen"
        for e in self.events:
            if e["author"] != "user" or "facts" not in e:
                continue
            source: Any = self.live[e["revision"] - 1] if e.get("revision") else None
            place = (e.get("anchor") or {}).get("element")
            if e["kind"] == "comment" and source and place in source.paras:
                want = " ".join(source.paras[place])
                hold(e["facts"]["element"]["says"] == want, rule, [e, want])
            if e["kind"] == "comment" and source and place == "dr":
                before = Page(
                    [x for x in self.events if x["seq"] < e["seq"]], self.live
                )
                if e["revision"] == len(before.brought_by):
                    want = " ".join(before.standing.draft().split())
                    hold(e["facts"]["element"]["says"] == want, rule, [e, want])
            if e["kind"] != "action" or e["widget"] not in ("opt", "optm", "board"):
                continue
            detail, says, row = e["detail"], e["facts"]["says"], rows.get(e["id"])
            word = lambda v, s=source: s.words.get(v, v.upper())
            if e["verb"] == "choose" and (detail["value"] or detail.get("words")):
                want = {v: word(v) for v in detail["value"]}
                hold(says == want, rule, [e, want])
                chosen = [*want.values(), *detail.get("words", [])]
                shown = {"form": "choice", "chosen": chosen}
            elif e["verb"] == "answer":
                before = Page(
                    [x for x in self.events if x["seq"] < e["seq"]], self.live
                )
                held = before.standing.value("optm", "optm", "choose") or []
                late = any(x.get("revision", 0) > e["revision"] for x in before.log)
                if not e["attention"] and "optm" in source.settled:
                    # Fault 5 of `histories.md`, counted and played past.
                    hold(KNOWN, "a-pick-on-a-settled-question-is-heard", e)
                    self.really["known: a Done on a settled question wakes nobody"] += 1
                    continue
                hold(late or e["facts"]["picked"] == sorted(held), rule, [e, held])
                words = before.standing.words("optm")
                hold(late or e["facts"].get("words", []) == words, rule, [e, words])
                continue
            elif e["verb"] == "move":
                shown = {"form": "move", "unit": detail["unit"], "to": detail["value"]}
            else:
                continue
            hold(row in (None, shown), rule, [e, row, shown])

    def check_replaced(self):
        """Each version's event says what it dropped of the last one and rewrote."""
        for e in self.events:
            if "activation" not in e or e["revision"] == 1:
                continue
            was, now = self.live[e["revision"] - 2], self.live[e["revision"] - 1]
            gone = was.ids() - now.ids()
            hold(
                gone <= set(e["replaced"]["ids"]),
                "a-version-says-what-it-dropped",
                [e, sorted(gone)],
            )
            hold(
                not now.ids() & set(e["replaced"]["ids"]),
                "a-version-says-what-it-dropped",
                e,
            )
            restated = sorted(restated_by(self.live, e["revision"]))
            hold(
                e.get("restated", []) == restated,
                "a-version-says-what-it-rewrote",
                [e, restated],
            )

    def check_without_history(self):
        """What the page says of now rests on the log and the live version alone."""
        # A message's widgets are read in the vocabulary of the version it was said on.
        if len(self.live) < 2 or self.page().asks:
            return
        live = [e for e in self.events if "activation" in e][-1]["activation"]
        folder = self.w.page / "revisions"
        name = f"{live.split('-', 1)[1]}.json"
        kept = {name} | set(re.findall(r"sha256:(\w+)", (folder / name).read_text()))
        away = self.w.root / "away"
        away.mkdir()
        for _ in range(6):
            before = self.w.leaf("page", "state", self.w.page, "--all")
            moved = [
                p
                for p in folder.iterdir()
                if p.name not in kept and p.stem not in kept
            ]
            for path in moved:
                path.rename(away / path.name)
            after = self.w.leaf("page", "state", self.w.page, "--all")
            for path in moved:
                (away / path.name).rename(path)
            if after.code or before.json["event_seq"] == after.json["event_seq"]:
                break  # Otherwise the server added its own bookkeeping meanwhile.
        away.rmdir()
        hold(after.code == 0, "now-needs-no-earlier-version", repr(after))
        was, now = before.json, after.json
        for key in was:
            hold(
                was[key] == now[key],
                "now-needs-no-earlier-version",
                differ(was[key], now[key], key),
            )

    def compare(self, served, fresh):
        """A server that has run all along and one started now read the same."""
        moving = {
            "now",
            "taken",
            "reading",
            "listening",
            "input_reaches",
            "input_wakes",
        }
        # When a turn next ages is worked out from now.
        served, fresh = (
            {**r, "activity": {**r["activity"], "next_transition_at": None}}
            for r in (served, fresh)
        )
        for key in fresh:
            pair = served[key], fresh[key]
            if key == "browser":
                pair = tuple(bare(b) for b in pair)
            elif key == "layer":
                pair = tuple(layer["identity"] for layer in pair)
            if key not in moving and pair[0] != pair[1]:
                hold(
                    False,
                    "a-fresh-server-reads-the-same",
                    differ(served[key], fresh[key], key),
                )

    def check_state(self, state, page):
        if not self.live:
            return
        n = len(self.live)
        hold(state["active"]["revision"] == n, "the-live-version", state["active"])
        # While a session holds the page its save may be one of several it is making, so
        # the browser says why only once the agent hands over.
        error, bad = state["source_error"], self.saved.bad
        hold(
            not error or bad if self.w.session else bool(error) == bool(bad),
            "a-refused-save-says-why",
            [error, bad],
        )
        [view] = state["browser"]["views"].values()
        says = {}
        for projection in (
            view["document"]["projection"],
            view["thread"]["projection"],
        ):
            desired = set(projection["desired"])
            says |= {
                tuple(e["coordinate"]): e["event"]["detail"].get("outcome", e["value"])
                for e in projection["entries"]
                if e["event"]["id"] in desired and e["event"]["kind"] == "action"
            }
        source = self.live[-1]
        want = {
            k: a["value"]
            for k, a in page.standing.winners().items()
            if (k[2] not in ("move", "decide") or k[1] in source.ids()) and k[0] not in page.moot
        }
        for widget in ("opt", "optm"):
            told = [
                e["event"]["detail"].get("words", [])
                for e in view["document"]["projection"]["entries"]
                if tuple(e["coordinate"]) == (widget, widget, "choose")
                and e["event"]["id"] in view["document"]["projection"]["desired"]
            ]
            hold(
                (told or [[]])[0] == page.standing.words(widget),
                "a-decision-stands",
                [widget, "words", told, page.standing.words(widget)],
            )
        got = {k: v for k, v in says.items() if k in want or k[0] in source.ids()}
        for key in want.keys() | got.keys():
            mine, theirs = want.get(key, "none"), got.get(key, "none")
            if key[2] == "choose" and mine == [] and theirs == "none":
                continue  # The one option it held was restated, so no answer stands.
            if key[2] == "choose" and "none" not in (mine, theirs):
                mine, theirs = sorted(mine), sorted(theirs)
            elif key[2] in ("answer", "move") and "none" not in (mine, theirs):
                if key[2] == "move":
                    theirs = (
                        theirs.get("value", theirs)
                        if isinstance(theirs, dict)
                        else theirs
                    )
                    if isinstance(theirs, list):
                        theirs = theirs[0]
                else:
                    continue
            hold(
                mine == theirs,
                "a-decision-stands",
                [key, "model", mine, "leaf", theirs],
            )
        questions = {q["id"]: q for q in view["questions"]}
        for widget in ("opt", "optm"):
            if f"widget:{widget}" not in questions and widget in page.source.settled:
                continue  # Settled before it was asked, or again since (`onceAsked`).
            q = questions[f"widget:{widget}"]
            hold(
                q["answered"] == page.standing.said.get(widget, False),
                "a-question-is-open-until-answered",
                [q, page.standing.said],
            )
        self.check_threads(state, view, page)
        lists = view.get("work_lists") or {"questions": view["on_lists"]["on_user"]}
        on_user = {item["id"] for item in lists["questions"]}
        for widget in ("opt", "optm"):
            ended = widget in page.source.settled
            # A pick inside a thread is owed an answer, and holds no question (`histories.md`).
            mine = not ended and not page.standing.said.get(widget, False) and not page.keeps(widget, picks=False)
            if mine and page.keeps(widget):
                self.really["known: a question asked while its thread owes an answer"] += 1
            hold(
                (f"widget:{widget}" in on_user) == mine,
                "what-waits-on-the-user",
                [widget, sorted(on_user), page.standing.said, page.tasks],
            )

    def check_threads(self, state, view, page):
        threads = {t["id"]: t for t in view["thread"]["threads"]}
        hold(
            set(threads) == set(page.shown),
            "the-threads",
            [sorted(threads), sorted(page.shown)],
        )
        for root, messages in page.shown.items():
            thread, model = threads[root], page.threads[root]
            hold(
                bool(thread["resolved"]) == bool(model["closed"]),
                "a-thread-open-or-closed",
                [thread, model["closed"]],
            )
            got = {m["id"]: m for m in thread["msgs"] if not m.get("ephemeral")}
            want = {m["id"]: m for m in messages if not m["ephemeral"]}
            hold(
                set(got) == set(want),
                "a-threads-messages",
                [sorted(got), sorted(want), thread],
            )
            for i, m in want.items():
                if i in page.withdrawn:
                    hold(
                        "withdrawn" in got[i] and not got[i].get("text"),
                        "a-withdrawn-message",
                        got[i],
                    )
                else:
                    hold(
                        (got[i].get("text"), got[i].get("emoji"))
                        == (m["text"], m["emoji"]),
                        "a-message-reads-as-last-written",
                        [got[i], m],
                    )
            if model["placed"]:
                place = lambda a: a and (a.get("element"), a.get("quote"))
                hold(
                    place(thread["anchor"]) == place(model["anchor"]),
                    "a-threads-place",
                    [thread["anchor"], model["anchor"]],
                )
        owed = set()
        messages = {**page.thread_of}
        for widget, root in page.asks.items():
            q = next(
                (q for q in view["questions"] if q["id"] == f"widget:{widget}"), None
            )
            message = next(m for m in page.messages.values() if widget in m["holds"])
            hold(q or message["id"] in page.withdrawn, "a-question-its-message-asks", widget)
            touched = any(e.get("thread") == root for e in self.events)
            if q and not touched:
                hold(
                    q["answered"] == page.standing.said.get(widget, False),
                    "a-question-is-open-until-answered",
                    [q, page.standing.said],
                )
        gone = [q["id"] for q in view["questions"] if q["id"].startswith("widget:mq") and q["id"][7:] not in page.asks]
        hold(not gone, "a-question-taken-out-is-asked-no-more", gone)
        for e in self.events:
            if e["kind"] == "edit" and e["message"] in page.thread_of:
                messages[e["id"]] = page.thread_of[e["message"]]
        for i in state["activity"]["answers"]:
            if i in messages:
                owed.add(messages[i])
        want = {
            r
            for r in page.shown
            if page.threads[r]["owed"] and page.threads[r]["closed"] != "agent"
        }
        hold(owed == want, "an-answer-stays-owed", [sorted(owed), sorted(want)])
        tasks = {t["id"]: t for t in view["tasks"]}
        for i, task in page.tasks.items():
            got: Any = tasks.get(i)
            hold(got is not None, "a-task-is-listed", [i, task])
            hold(
                (got["state"] == "ended") != task["open"],
                "a-task-open-until-ended",
                [got, task],
            )
            if not task["open"]:
                hold(got["outcome"] == task["state"], "a-tasks-outcome", [got, task])

    def check_versions(self, state):
        """Each version opens as it first did."""
        address = urlsplit(self.w.url).path.rstrip("/").encode()
        for version in state["versions"]:
            path = version["url"]
            answer = self.get(path, raw=True)
            hold(answer and answer[0] == 200, "a-version-opens", path)
            # Where the page's folder stands and which server answers aren't the version's.
            # Nor are the words the user is typing, or what the log says of the page.
            body = re.sub(
                rb'data-lf-(page-scope|server|share-url)="[^"]*"'
                rb'|<script[^>]*(id="lf-drafts"|data-lf-first-answer).*?</script>',
                b"",
                answer[1],
            ).replace(address, b"")
            first = self.documents.setdefault((path, version["revision"]), body)
            hold(first == body, "a-version-keeps-its-bytes", path)
            source = self.live[version["revision"] - 1]
            root: Any = re.search(rb'"/runtime/":"(/revisions/[^/"]+)/runtime/"', body)
            for name, data in source.files().items():
                if name != "index.html":
                    file = self.get(f"{root.group(1).decode()}/{name}", raw=True)
                    hold(
                        file and file[0] == 200,
                        "a-versions-file-opens",
                        [path, name, file and file[0]],
                    )
                    if name.endswith(".js"):
                        hold(
                            data.strip() in file[1],
                            "a-versions-file-keeps-its-bytes",
                            [path, name],
                        )
                    else:
                        hold(
                            file[1] == data,
                            "a-versions-file-keeps-its-bytes",
                            [path, name],
                        )
            if source.media:
                file = self.get(source.media, raw=True)
                hold(
                    file and file[0] == 200,
                    "a-versions-file-opens",
                    [path, source.media],
                )
            for words in source.paras.values():
                hold(
                    " ".join(words).encode() in body,
                    "a-version-shows-its-words",
                    [path, words],
                )

    def follow_log(self):
        """A feed of the log, started once the page has one, to be read at the end."""
        self.feed = self.w.begin("page", "events", self.w.page, "--follow")

    def check_feed(self):
        """The feed printed each event once, as the log holds it, in order."""
        if self.feed is None:
            return
        pid, _, base, _ = self.feed
        want = [e["seq"] for e in self.events]
        until = time.monotonic() + 30
        while True:
            lines = Path(f"{base}.out").read_text().split("\n")[:-1]
            if len(lines) >= len(want) or time.monotonic() > until:
                break
            time.sleep(0.05)
        said = [json.loads(line)["seq"] for line in lines]
        hold(said == want, "a-feed-prints-each-event-once", [said, want])
        os.kill(pid, signal.SIGTERM)
        ran = self.w.finish(self.feed)
        # One ended before it had begun to read has no way of its own to end yet.
        hold(ran.code == 0 or not said, "a-feed-ends-well", repr(ran)[-900:])
        self.feed = None

    def end(self):
        """Everything ends, and leaves no process and no temporary file."""
        self.check()
        self.check_words()
        self.check_replaced()
        self.check_without_history()
        self.check_feed()
        ran, _ = self.run("server", "stop", self.w.page)
        hold(ran.code == 0, "server-stops", repr(ran))
        self.w.end_session()
        self.close_tab()
        deadline = time.monotonic() + 40
        while self.w.processes() and time.monotonic() < deadline:
            time.sleep(0.02)
        hold(not self.w.processes(), "nothing-stays-running", self.w.processes())
        left = [
            *world.staged(self.w.page),
            *world.staged(self.w.root / "state"),
            # Chrome leaves its own behind.
            *(
                str(p)
                for p in (self.w.root / "tmp").iterdir()
                if "chromium" not in p.name
            ),
        ]
        if KNOWN and any(re.search(r"\.leaf-[0-9a-f]{16}$", p) for p in left):
            # Fault 2 of the list before this one, counted and played past.
            self.really["known: a watch left its file"] += 1
            left = [p for p in left if not re.search(r"\.leaf-[0-9a-f]{16}$", p)]
        hold(self.kills or not left, "no-temporary-file-stays", left)
        return left


STEPS = {
    History.step_save: 14,
    History.step_save_bad: 3,
    History.step_media: 2,
    History.step_stamp: 5,
    History.step_replace: 3,
    History.step_state: 4,
    History.step_check: 1,
    History.step_export: 1,
    History.step_comment: 8,
    History.step_reply: 6,
    History.step_edit: 3,
    History.step_resolve: 4,
    History.step_pick: 8,
    History.step_done: 3,
    History.step_words: 3,
    History.step_revise: 3,
    History.step_draft: 4,
    History.step_move: 4,
    History.step_undo: 8,
    History.step_again: 2,
    History.step_ask: 4,
    History.step_add_to_thread: 5,
    History.step_agent_thread: 5,
    History.step_task: 5,
    History.step_wait: 6,
    History.step_answer: 4,
    History.step_stop: 1,
    History.step_kill_server: 2,
    History.step_start_twice: 1,
    History.step_start_killed: 1,
    History.step_together: 3,
    History.step_move_page: 1,
    History.step_type: 4,
    History.step_other_session: 2,
    History.step_resume: 1,
    History.step_press: 4,
    History.step_press_undo: 2,
    History.step_tab_letter: 2,
    History.step_tab_words: 2,
    History.step_tab_own: 1,
    History.step_tab_quick: 1,
    History.step_background: 1,
    History.step_strangers: 1,
    History.step_tab_comment: 1,
    History.step_tab_done: 1,
    History.step_leave: 1,
    History.step_suggest: 4,
    History.step_decide: 6,
    History.step_offer: 4,
    History.step_layer: 2,
    History.step_crowd: 4,
    History.step_hook: 6,
    History.step_watch: 3,
    History.step_replace_server: 2,
    History.step_contend: 2,
    History.step_turn: 8,
    History.step_overlap: 6,
    History.step_server_held: 3,
}


# Half the histories are mostly these: answers, drafts and undos as versions arrive.
WRITING = {
    History.step_revise: 14,
    History.step_save: 4,
    History.step_draft: 4,
    History.step_words: 4,
    History.step_pick: 4,
    History.step_done: 5,
    History.step_undo: 6,
    History.step_comment: 3,
    History.step_reply: 2,
    History.step_edit: 2,
    History.step_type: 2,
    History.step_wait: 5,
    History.step_turn: 5,
    History.step_answer: 2,
    History.step_ask: 1,
    History.step_kill_server: 2,
    History.step_other_session: 1,
    History.step_stamp: 1,
    History.step_press: 7,
    History.step_press_undo: 12,
    History.step_tab_letter: 16,
    History.step_tab_words: 10,
    History.step_tab_own: 4,
    History.step_tab_quick: 4,
    History.step_background: 2,
    History.step_tab_comment: 4,
    History.step_tab_done: 6,
    History.step_leave: 7,
    History.step_tab_restart: 2,
}


# And, where asked, half are these: comments on a diff, a table and moved passages.
MARKING = {
    Marks.step_tab_mark: 24,
    Marks.step_recode: 16,
    Marks.step_retable: 8,
    Marks.step_passage: 8,
    History.step_save: 3,
    History.step_reply: 3,
    History.step_edit: 2,
    History.step_resolve: 3,
    History.step_undo: 3,
    History.step_press_undo: 2,
    History.step_tab_letter: 3,
    History.step_tab_words: 2,
    History.step_press: 2,
    History.step_wait: 4,
    History.step_turn: 4,
    History.step_answer: 2,
    History.step_agent_thread: 2,
    History.step_stamp: 1,
    History.step_check: 1,
    History.step_leave: 3,
    History.step_kill_server: 2,
}


# A person working by the letters, and one writing near the edges.
KEYS = {
    Hands.step_hand_select: 16,
    Hands.step_hand_go: 22,
    Hands.step_hand_edge: 2,
}
EDGES = {
    Hands.step_hand_select: 3,
    Hands.step_hand_go: 3,
    Hands.step_hand_edge: 30,
}
BESIDE = {
    History.step_save: 3,
    History.step_passage: 1,
    History.step_comment: 3,
    History.step_reply: 1,
    History.step_add_to_thread: 3,
    History.step_ask: 1,
    History.step_wait: 6,
    History.step_press_undo: 1,
}


# And what the server on Bun does in a way of its own.
RACING = {
    History.step_burst: 16,
    History.step_flurry: 10,
    History.step_beside: 14,
    History.step_nap: 6,
    History.step_upgrade: 5,
    History.step_crowd: 5,
    History.step_overlap: 5,
    History.step_server_held: 4,
    History.step_together: 3,
    History.step_contend: 2,
    History.step_kill_server: 2,
    History.step_wait: 4,
    History.step_turn: 3,
    History.step_answer: 3,
    History.step_reply: 2,
    History.step_undo: 4,
    History.step_edit: 2,
    History.step_draft: 2,
    History.step_pick: 2,
    History.step_type: 2,
    History.step_revise: 2,
    History.step_stamp: 2,
    History.step_other_session: 1,
}


# A person going back and forth over the page's questions, as the agent asks them again,
# settles them in chat and hears of each.
ASKING = {
    History.step_pick: 16,
    History.step_done: 8,
    History.step_words: 7,
    History.step_undo: 14,
    History.step_revise: 12,
    History.step_chat: 9,
    History.step_react: 4,
    History.step_close: 3,
    History.step_draft: 4,
    History.step_ask: 5,
    History.step_offer: 5,
    History.step_reoffer: 6,
    History.step_press: 6,
    History.step_comment: 5,
    History.step_reply: 5,
    History.step_resolve: 3,
    History.step_edit: 2,
    History.step_add_to_thread: 5,
    History.step_task: 4,
    History.step_answer: 5,
    History.step_wait: 9,
    History.step_turn: 7,
    History.step_hook: 4,
    History.step_other_session: 3,
    History.step_resume: 1,
    History.step_suggest: 4,
    History.step_decide: 6,
    History.step_overlap: 3,
    History.step_beside: 3,
    History.step_save: 4,
    History.step_state: 12,
    History.step_kill_server: 1,
}


def generate_asking(seed):
    history = generate(seed)
    rng = random.Random(f"asking-{seed}")
    names = [step.__name__.removeprefix("step_") for step in ASKING]
    return {
        **history,
        "setup": {**history["setup"], "tab": False, "session": rng.random() < 0.7,
                  "pi": rng.random() < 0.3},
        "steps": [
            [
                rng.choices(names, list(ASKING.values()))[0],
                [rng.randrange(10**6) for _ in range(60)],
                rng.random() < 0.35,
            ]
            for _ in range(rng.randint(10, 30))
        ],
    }


def generate_race(seed):
    rng = random.Random(seed)
    names = [step.__name__.removeprefix("step_") for step in RACING]
    session = rng.random() < 0.6
    return {
        "seed": seed,
        "setup": {
            "tab": False,
            "session": session,
            "pi": False,
            "feed": False,
            "kills": rng.choice([0, 15, 30]),
            # With no session each wait is a new holder's, which hears again what still
            # waits on the agent, and the model doesn't say that of the acts a long log
            # begins with.
            "long": rng.randrange(3000, 6000) if session and rng.random() < 0.4 else 0,
        },
        "steps": [
            [
                rng.choices(names, list(RACING.values()))[0],
                [rng.randrange(10**6) for _ in range(60)],
                rng.random() < 0.25,
            ]
            for _ in range(rng.randint(4, 12))
        ],
    }


def generate_hands(seed, browser):
    rng = random.Random(seed)
    steps = (KEYS if seed % 2 else EDGES) | BESIDE
    names = [step.__name__.removeprefix("step_") for step in steps]
    looks = os.environ.get("HISTORY_FUZZ_LOOKS")
    # In Firefox the letters stand off a moved block in a zoomed one, and off everything
    # in a moved body once a version arrives, as they did before #11240.
    apart = {"zoomed", "body-moved"} if browser == "firefox" else set()
    looks = looks.split(",") if looks else sorted({*LOOKS} - apart)
    return {
        "seed": seed,
        "setup": {
            "hands": True,
            "tab": True,
            "browser": browser,
            "look": rng.choice(looks),
            "size": rng.choice(SIZES),
            "session": rng.random() < 0.5,
            "pi": False,
            "feed": False,
            "kills": 0,
        },
        "steps": [
            [
                rng.choices(names, list(steps.values()))[0],
                [rng.randrange(10**6) for _ in range(40)],
                rng.random() < 0.15,
            ]
            for _ in range(rng.randint(5, 12))
        ],
    }


def generate(seed, marks=False, hands=None):
    if hands:
        return generate_hands(seed, hands)
    rng = random.Random(seed)
    writing = rng.random() < 0.5
    steps = WRITING if writing else STEPS
    marking = {}
    if marks and seed % 2:
        steps = MARKING
        marking = {"marks": rng.choice(["inline", "bound"])}
    names = [step.__name__.removeprefix("step_") for step in steps]
    weights = list(steps.values())
    history = {
        "seed": seed,
        "setup": {
            **marking,
            "tab": rng.random() < (0.9 if marking else 0.7 if writing else 0.1),
            "session": rng.random() < 0.5,
            "pi": rng.random() < 0.6,
            # Python's `page events` went in #11366, so no history follows the log.
            "feed": rng.random() < 0,
            "kills": rng.choice([0, 0, 15, 30]),
        },
        "steps": [
            [
                rng.choices(names, weights)[0],
                [rng.randrange(10**6) for _ in range(12)],
                rng.random() < 0.3,
            ]
            for _ in range(rng.randint(6, 26))
        ],
    }
    if marks and seed % 4 < 2:
        # Half, whichever kind, restart the server under an open tab.
        history["setup"]["tab"] = True
        for _ in range(2):
            step = ["tab_restart", [rng.randrange(10**6) for _ in range(20)], False]
            history["steps"].insert(rng.randint(2, len(history["steps"])), step)
    return history


# What the history played last really ran, and which faults ended a process.
REALLY: dict = {}


def sources(h):
    return [
        f"{x.paras} {x.options} {x.restated} chosen {sorted(x.chosen)}"
        f" settled {sorted(x.settled)} {x.bad}"
        for x in h.live
    ]


def play(history, root=None):
    """None where every rule held, else the rule broken and what was read."""
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm" if root is None else root))
    h: Any = None
    done, took = 0, {}
    try:
        h = History(root / "w", history["setup"])
        marks = history["setup"].get("marks")
        ran = h.w.leaf(
            "page", "init", h.w.page, *(["--package", "diff"] if marks else [])
        )
        hold(ran.code == 0, "page-init", repr(ran))
        h.saved = h.source
        h.write(h.source.files())
        if marks == "bound":
            h.show([*BASE[:3], "    added(0)", *BASE[3:]])
        if history["setup"].get("feed"):
            h.follow_log()
        if history["setup"].get("long"):
            h.lengthen(Pick([history["seed"]]), history["setup"]["long"])
        for name, numbers, checks in history["steps"]:
            began = time.monotonic()
            getattr(h, f"step_{name}")(Pick(numbers))
            done += 1
            took[name] = took.get(name, 0) + time.monotonic() - began
            if checks:
                h.check()
        began = time.monotonic()
        left = h.end()
        took["(end)"] = time.monotonic() - began
        if h.noted:
            raise h.noted[0]
        return {
            "ok": True,
            "took": took,
            "steps": done,
            "left": left,
            "kills": h.kills,
            "known": h.known,
        }
    except Fault as fault:
        return {
            "ok": False,
            "rule": fault.rule,
            "noted": sorted({noted.rule for noted in h.noted}) if h else [],
            "said": str(fault)[:6000],
            "step": done,
            "steps": done,
            "log": h.events,
            "sources": sources(h),
        }
    except Exception:
        said = traceback.format_exc()
        return {
            "ok": False,
            "rule": "driver:" + said.strip().splitlines()[-1][:80],
            "said": said,
            "step": done,
            "steps": done,
            "log": h.events if h else [],
            "sources": sources(h) if h else [],
        }
    finally:
        if h:
            played = Counter(f"fault {how}" for how in h.w.played())
            REALLY.clear()
            REALLY.update({k: v for k, v in (h.really + played).items() if v})
            h.close_tab()
            h.w.close()
        import shutil

        shutil.rmtree(root, ignore_errors=True)


def brief(e):
    """One event in a line, for reading a failed history."""
    drop = {"id", "seq", "kind", "author", "ts", "attention", "attempt", "facts"}
    drop |= {"says", "names", "agent", "session", "viewing", "activation"}
    rest = {k: v for k, v in e.items() if k not in drop}
    mark = "*" if e.get("attention") else " "
    said = json.dumps(rest)[:260]
    return f"{e['seq']:3}{mark}{e['id']} {e['author'][:5]:5} {e['kind']:10} {said}"


def shrink(history, rule, budget=20):
    """The history with every step left out that the failure doesn't need."""
    until = time.monotonic() + budget
    steps = history["steps"]

    def fails(candidate):
        result = play({**history, "steps": candidate})
        return not result["ok"] and result["rule"] == rule

    size = max(1, len(steps) // 2)
    while size and time.monotonic() < until:
        at, cut = 0, False
        while at < len(steps) and time.monotonic() < until:
            candidate = steps[:at] + steps[at + size :]
            if fails(candidate):
                steps, cut = candidate, True
            else:
                at += size
        if not cut:
            size //= 2
    return {**history, "steps": steps}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--histories", type=int, default=100)
    parser.add_argument("--seconds", type=float, default=55)
    parser.add_argument("--jobs", type=int, default=14)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--out", type=Path, default=Path("/tmp/history-fuzz"))
    parser.add_argument("--replay", type=Path)
    parser.add_argument("--shrink", action="store_true")
    parser.add_argument("--races", action="store_true")
    parser.add_argument("--marks", action="store_true")
    parser.add_argument("--asking", action="store_true")
    parser.add_argument("--hands", choices=["chromium", "firefox"])
    options = parser.parse_args()
    if os.environ.get("HISTORY_FUZZ_COVERAGE"):
        import coverage  # ty: ignore[import-not-found]

        world.COVERAGE = coverage.process_startup()
    world.preload()
    if options.replay:
        history = json.loads(options.replay.read_text())
        result = play(history)
        print(json.dumps(history["setup"]), *(s[0] for s in history["steps"]))
        print(result["said"] if not result["ok"] else "held")
        for e in result.get("log", []):
            print(brief(e))
        sys.exit(not result["ok"])
    options.out.mkdir(parents=True, exist_ok=True)
    until = time.monotonic() + options.seconds
    workers = []
    for job in range(options.jobs):
        pid = os.fork()
        if not pid:
            code = 1
            try:
                work(options, job, until)
                code = 0
            finally:
                sys.stdout.flush()
                if world.COVERAGE:
                    world.COVERAGE.save()
                os._exit(code)
        workers.append(pid)
    for pid in workers:
        os.waitpid(pid, 0)
    totals, rules, names, took = Counter(), Counter(), Counter(), Counter()
    for job in range(options.jobs):
        for line in (options.out / f"job{job}.jsonl").read_text().splitlines():
            row = json.loads(line)
            totals["histories"] += 1
            totals["steps"] += row["steps"]
            totals["kills"] += row.get("kills", 0)
            totals["left"] += bool(row.get("left"))
            names.update(row["names"])
            took.update(row.get("took", {}))
            rules.update({k: v for k, v in row.get("known", {}).items() if v})
            if not row["ok"]:
                rules[row["rule"]] += 1
                print(row["rule"], row["file"])
    print(dict(totals), dict(rules))
    print({k: round(took[k] / max(1, names[k]), 2) for k in took})
    print(dict(names))
    really: Counter = Counter()
    for job in range(options.jobs):
        for line in (options.out / f"job{job}.jsonl").read_text().splitlines():
            really.update(json.loads(line)["really"])
    print("really ran", dict(sorted(really.items())))
    sys.exit(bool(rules))


def work(options, job, until):
    with open(options.out / f"job{job}.jsonl", "w") as rows:
        for seed in range(
            options.seed + job, options.seed + options.histories, options.jobs
        ):
            if time.monotonic() > until:
                break
            history = (
                generate_race(seed)
                if options.races
                else generate_asking(seed)
                if options.asking
                else generate(seed, options.marks, options.hands)
            )
            if traces := os.environ.get("HISTORY_FUZZ_TRACES"):
                # What the tab showed at each step, to hold beside another Leaf's.
                os.environ["HISTORY_FUZZ_TRACE"] = f"{traces}/{seed}"
            result = play(history)
            row = {
                k: v for k, v in result.items() if k not in ("said", "log", "sources")
            }
            row["seed"], row["really"] = seed, dict(REALLY)
            row["names"] = [s[0] for s in history["steps"][: result["steps"]]]
            if not result["ok"]:
                first = result["said"]
                known = (
                    options.out
                    / f"shrunk-{re.sub(r'[^a-zA-Z]+', '-', result['rule'])[:60]}"
                )
                if options.shrink and not known.exists():
                    known.touch()
                    history = shrink(history, result["rule"])
                    result = play(history) if history["steps"] else result
                row["file"] = str(options.out / f"fail-{seed}.json")
                Path(row["file"]).write_text(
                    json.dumps(
                        {
                            **history,
                            "rule": row["rule"],
                            "said": result.get("said", "flaky"),
                            "first": first,
                        },
                        indent=1,
                    )
                )
            rows.write(json.dumps(row) + "\n")
            rows.flush()


if __name__ == "__main__":
    main()
