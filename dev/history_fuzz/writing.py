"""The agent writes a page several ways at once, and Leaf says what its files say.

    uv run python dev/history_fuzz/writing.py [--histories N] [--seconds S] [--jobs N] [--seed N] [--out DIR]
    uv run python dev/history_fuzz/writing.py --replay FILE [--times N]

A history saves the page many times within a second, in place or by a rename, while the
data its diff reads and the files it shows are replaced; swings the link its stylesheet
is; adds and removes packages; breaks the source and puts it right; and kills the server
or a command. A person comments amid it. After each step, once nothing is being written:

- a tab that only hears the news is told, without any command run, of the page as saved,
- `leaf page state`, a server started now and that tab agree on what is live and why not,
- the page serves the stylesheet, script and data that the files hold,
- each comment is in the log once, and `leaf wait` hands it over once in its own words."""

import argparse
import json
import os
import random
import re
import shutil
import signal
import tempfile
import threading
import time
from collections import Counter
from pathlib import Path

import faults
import races
import world
from rules import Fault, hold

SOON = 10
PACKAGES = [[], ["ui"], ["reading"], ["ui", "diagram"], ["table"], ["timeline", "reading"]]
BREAKS = {
    "twice": '<p id="p-x">x</p><p id="p-x">y</p>',
    "missing": '<img id="gone" alt="Gone" src="/page/gone.svg">',
    "import": '<script type="module" src="/page/gone.js"></script>',
    "tag": '<lf-nonesuch id="nn"></lf-nonesuch>',
    "dangling": None,
    "outside": None,
    "css": None,
}


def patch_of(n):
    return f"--- a/x.py\n+++ b/x.py\n@@ -1 +1 @@\n-old\n+new {n}\n"


class Writing:
    def __init__(self, root, rng, setup):
        self.setup = setup
        self.w = world.World(root, session="writer-0001" if setup["session"] else None)
        self.page, self.rng = self.w.page, rng
        self.n, self.k = 0, 0
        self.words, self.css, self.js, self.data = "words0", "a", 0, None
        self.link, self.bad, self.layer = "plain", None, ["diff"]
        self.sent, self.heard, self.feed, self.tab = {}, Counter(), None, None
        self.really, self.steps = Counter(), []
        self.notes = root / "notes.md"
        self.inner = self.page / "page" / "plan.txt"
        self.text = {"notes": "notes 0\n", "plan": "plan 0\n"}
        self.lag = []

    # The files

    def html(self):
        extra = BREAKS.get(self.bad) or ""
        return (
            '<!doctype html>\n<html lang="en"><head><title>Page</title>'
            '<link rel="stylesheet" href="/page/look.css">'
            '<script type="module" src="/page/app.js"></script></head><body><main>\n'
            f'<h1>Page</h1>\n<p id="p0">{self.words}</p>\n'
            '<lf-group id="g-opt" label="Which?"><h2>Which?</h2><lf-options id="opt"><lf-option id="oa">A</lf-option><lf-option id="ob">B</lf-option></lf-options></lf-group>\n'
            '<lf-diff id="df" source="patch"></lf-diff>\n'
            '<lf-text-document id="td" label="Notes" source="notes"></lf-text-document>\n'
            '<lf-text-document id="tp" label="Plan" source="plan"></lf-text-document>\n'
            f"{extra}</main></body></html>\n"
        )

    def put(self, path, text, how=None):
        """As an editor does: over the file in place, or a new file renamed onto it."""
        how = how or self.rng.choice(["place", "rename"])
        self.really[f"write by {how}"] += 1
        path.parent.mkdir(parents=True, exist_ok=True)
        if how == "place" and not path.is_symlink():
            path.write_text(text)
        else:
            self.k += 1
            new = path.with_name(f".{path.name}.{self.k}")
            new.write_text(text)
            os.replace(new, path)

    def sheet(self):
        """What the stylesheet's name leads to."""
        return f"p {{ --look: {self.css}; }}\n"

    def save(self):
        self.put(self.page / "index.html", self.html())

    def fresh(self, stem):
        self.n += 1
        # Now and then as long as the words before it.
        return f"{stem}{self.n % 10 if self.rng.random() < 0.3 else self.n}"

    # The steps

    def step_burst(self):
        for _ in range(self.rng.randint(2, 9)):
            self.words = self.fresh("words")
            if self.rng.random() < 0.3:
                self.js = self.n
                self.put(self.page / "page/app.js", f"window.build = {self.js};\n")
            self.save()
            time.sleep(self.rng.choice([0, 0, 0.001, 0.005, 0.03, 0.1]))

    def step_amid(self):
        """The data and the bound files are replaced while the page is saved."""
        fault, plans = [], [self.data, dict(self.text)]

        def feed():
            r = random.Random(self.n)
            for i in range(r.randint(1, 3)):
                value = patch_of(f"{self.n}-{i}")
                ran = self.w.leaf("data", "set", self.page, "patch", stdin=json.dumps(value))
                if ran.code:
                    fault.append(repr(ran))
                plans[0] = value

        def files():
            for i in range(6):
                for name, path in (("notes", self.notes), ("plan", self.inner)):
                    plans[1][name] = f"{name} {self.n}-{i}\n"
                    path.write_text(plans[1][name])
                time.sleep(0.05)

        threads = [threading.Thread(target=t) for t in (feed, files)]
        for t in threads:
            t.start()
        self.step_burst()
        for t in threads:
            t.join()
        hold(not fault, "data-is-set", fault)
        self.data, self.text = plans[0], plans[1]

    def step_link(self):
        """The stylesheet becomes a link, or its link leads elsewhere, or what it leads to changes."""
        look = self.page / "page/look.css"
        kind = self.rng.choice(["swing", "swing", "target", "plain", "tree"])
        self.really[f"link {kind}"] += 1
        old, self.css = self.css, self.fresh("c")
        if kind == "plain":
            self.put(look, self.sheet(), "rename")
        elif kind == "target" and look.is_symlink() and self.bad not in ("dangling", "outside"):
            Path(os.path.realpath(look)).write_text(self.sheet())
        elif kind == "tree":
            # As a build does: a folder by its hash, and one link to the newest.
            new = self.page / "page" / f"build{self.n}"
            new.mkdir()
            (new / "look.css").write_text(self.sheet())
            self.k += 1
            spare = self.page / "page" / f".now{self.k}"
            spare.symlink_to(f"build{self.n}/look.css")
            os.replace(spare, look)
        else:
            other = self.page / "page" / f"look{self.n}.css"
            other.write_text(self.sheet())
            self.k += 1
            spare = self.page / "page" / f".look{self.k}"
            spare.symlink_to(other.name)
            os.replace(spare, look)
        self.bad = None if self.bad in ("dangling", "outside", "css") else self.bad
        del old

    def step_break(self):
        self.bad = self.rng.choice(list(BREAKS))
        self.really[f"break {self.bad}"] += 1
        look = self.page / "page/look.css"
        if self.bad in ("dangling", "outside"):
            self.k += 1
            spare = self.page / "page" / f".look{self.k}"
            spare.symlink_to("nowhere.css" if self.bad == "dangling" else self.notes)
            os.replace(spare, look)
        elif self.bad == "css":
            self.put(look, "p { color: red; } @import url(/page/none.css);\n", "rename")
        self.words = self.fresh("words")
        self.save()

    def step_right(self):
        was, self.bad = self.bad, None
        # One break may follow another, with the stylesheet broken by the first.
        look = self.page / "page/look.css"
        sheet = not look.exists() or look.read_text().strip() != self.sheet().strip()
        if was not in ("dangling", "outside", "css"):
            self.save()
        if sheet:
            self.css = self.fresh("c")
            self.put(look, self.sheet(), "rename")

    def step_there_and_back(self):
        """A break put right before anyone looks, or a good save broken at once."""
        for _ in range(self.rng.randint(1, 3)):
            self.step_break()
            time.sleep(self.rng.choice([0, 0.01, 0.1, 0.4]))
            self.step_right()
        if self.rng.random() < 0.3:
            self.step_break()

    def step_same(self):
        """The words of an earlier version saved again, byte for byte."""
        keep = self.words
        self.words = self.fresh("words")
        self.save()
        time.sleep(self.rng.choice([0, 0.05, 0.5]))
        self.words = keep
        self.save()

    def step_packages(self):
        beside = self.rng.random() < 0.5
        self.layer = ["diff", *self.rng.choice(PACKAGES)]
        flags = [f for name in self.layer for f in ("--package", name)]
        kill = {} if beside else self.killing(0.3)
        was = json.loads((self.page / "layer.json").read_text())["packages"]
        begun = self.w.begin("page", "init", self.page, *flags, kill=kill.get("kill"))
        if beside:
            self.really["packages amid saves"] += 1
            self.step_burst()
        ran = self.w.finish(begun, kill_after=kill.get("kill_after"))
        hold("Traceback" not in ran.err, "no-stack-trace", repr(ran))
        hold(ran.killed or ran.code == 0, "layer-changes", repr(ran))
        stands = json.loads((self.page / "layer.json").read_text())["packages"]
        hold(stands == self.layer or ran.killed and stands == was, "layer-changes", [stands, was, self.layer])
        self.layer = stands
        self.really["packages killed"] += ran.killed

    def step_kill(self):
        pid = self.w.server_pid()
        if pid:
            amid = self.rng.random() < 0.6
            if amid:
                threading.Timer(self.rng.random() * 0.4, lambda: self.end(pid)).start()
                self.step_burst()
                time.sleep(0.4)
            else:
                self.end(pid)
        self.feed = None

    def end(self, pid):
        try:
            os.kill(pid, signal.SIGKILL)
            self.really["server killed"] += 1
        except ProcessLookupError:
            pass

    def killing(self, often):
        """How a command is to be ended: at its nth write, or at a moment."""
        if self.rng.random() > often:
            return {}
        if self.rng.random() < 0.3:
            return {"kill_after": self.rng.random() * 0.4}
        how = self.rng.choice(["before", "after", "half", "short"])
        return {"kill": (self.rng.randint(1, 2 if how in ("half", "short") else 12), how)}

    def step_torn(self):
        """The server dies at one of its writes, as the page is saved."""
        self.up()
        how = self.rng.choice(["before", "after", "half", "short"])
        trigger = Path(f"{self.w.trigger}.server")
        faults.arm(trigger, self.rng.randint(1, 3 if how in ("half", "short") else 25), how)
        self.step_burst()
        time.sleep(0.3)
        self.really["server killed amid a write"] += not faults.disarm(trigger)

    def step_data_killed(self):
        """`leaf data set` dies partway, and the source holds the old value or the new."""
        value = patch_of(self.fresh("k"))
        ran = self.w.leaf("data", "set", self.page, "patch", stdin=json.dumps(value), **self.killing(1))
        self.really["data set killed"] += ran.killed
        hold(ran.killed or ran.code == 0, "data-is-set", repr(ran))
        held = json.dumps(self.w.leaf_read(self.page)["data"])
        hold(json.dumps(value) in held or ran.killed and json.dumps(self.data) in held,
             "a-source-holds-the-old-value-or-the-new", [value, self.data, held])
        if json.dumps(value) in held:
            self.data = value

    def step_stamp(self):
        kill = self.killing(0.4)
        ran = self.w.leaf("page", "stamp", self.page, "--text", f"Note {self.fresh('v')}", **kill)
        hold("Traceback" not in ran.err, "no-stack-trace", repr(ran))
        self.really[f"stamp {'killed' if ran.killed else ran.code}"] += 1

    def step_comment(self):
        self.up()
        state = self.w.request("GET", "/api/state")[1]
        if not state["active"]:
            return
        self.k += 1
        put = f"Comment {self.k}"
        command = {
            "kind": "comment",
            "revision": state["active"]["revision"],
            "text": put,
            "anchor": {"element": "p0"},
            "attempt": f"attempt-{self.k:012d}",
        }
        saves = threading.Thread(target=self.save) if self.rng.random() < 0.5 else None
        if saves:
            saves.start()
        answer = self.w.request("POST", "/api/event", command, {"Leaf-Layer": state["layer"]["identity"]})
        if saves:
            saves.join()
        hold(answer and answer[1].get("ok"), "ordinary-gesture-refused", [command, answer])
        self.sent[answer[1]["event"]["id"]] = put

    def step_wait(self):
        due = [i for i in self.sent if not self.heard[i]]
        if not due:
            return
        self.up()
        ran = self.w.leaf("wait", self.page, timeout=60)
        hold(ran.code == 0, "wait-delivers", repr(ran))
        got = ran.json
        if "batches" not in got:
            ran = self.w.leaf("delivery", "read", got["id"])
            got = ran.json
        said = {e["id"]: e for b in got["batches"] for e in b["events"]}
        for i in due:
            hold(i in said, "the-agent-hears-each-act", [due, list(said)])
            hold(said[i].get("text") == self.sent[i], "in-their-words", said[i])
        for i in said:
            self.heard[i] += i in self.sent
            hold(self.heard[i] <= 1, "delivered-once", i)
        ran = self.w.leaf("delivery", "ack", got["id"])
        hold(ran.code == 0, "ack-lands", repr(ran))

    # What is held

    def up(self):
        if self.w.server_pid():
            return
        ran = self.w.leaf("server", "start", self.page)
        hold(ran.code == 0, "server-starts", repr(ran))
        self.w.url, self.feed = ran.json["url"], None

    def hears(self):
        """The tab's state, read again only where the news says so."""
        for _ in range(3):
            if self.feed is None:
                try:
                    self.feed = races.Feed(self.w)
                    break
                except OSError:
                    time.sleep(0.1)
                    self.up()
        hold(self.feed, "a-tab-hears", None)
        if not self.feed.read(time.monotonic() + 0.3, {"never": 1}):
            self.feed = None
            return
        news = self.feed.last
        if news and (self.tab is None or news["reading"] != self.tab["reading"]):
            answer = self.w.request("GET", "/api/state")
            if answer and answer[0] == 200:
                self.tab = answer[1]
                self.really["tab reads"] += 1

    def wrong(self):
        """What the tab holds that the files don't say."""
        t = self.tab
        if t is None or not t["active"]:
            return ["nothing is live", t and t["source_error"]] if self.bad is None else None
        out = []
        # While a session holds the page, its save may be one of several it is making, so
        # the tab says why only once the agent hands over.
        if t["source_error"] and not self.bad or not self.w.session and self.bad and not t["source_error"]:
            out.append(["error", t["source_error"], self.bad])
        if self.bad is None:
            live = self.w.request("GET", "/", raw=True)
            if not live or f'>{self.words}</p>'.encode() not in live[1]:
                out.append(["document", self.words, live and re.findall(rb'id="p0"[^>]*>[^<]*', live[1])])
            for name, want in (("look.css", self.sheet()), ("app.js", f"window.build = {self.js};\n")):
                got = self.w.request("GET", f"/page/{name}", raw=True)
                if not got or want.strip().encode() not in got[1]:
                    out.append([name, want, got and got[1][:200].decode()])
            layer = json.dumps(t["layer"])
            packages = t["layer"].get("packages")
            if packages is not None and packages != self.layer:
                out.append(["packages", packages, self.layer])
            del layer
        held = json.dumps(t["data"])
        if self.data and json.dumps(self.data) not in held:
            out.append(["data", self.data, t["data"]])
        for name in ("notes", "plan"):
            got = self.w.request("GET", f"/api/files/{name}")
            if not got or got[0] != 200 or got[1].get("text") != self.text[name]:
                out.append(["file", name, self.text[name], got])
        return out or None

    def check(self):
        self.up()
        began = time.monotonic()
        while True:
            self.up()
            self.hears()
            bad = self.wrong()
            if not bad:
                break
            hold(time.monotonic() - began < SOON, "a-tab-hears-of-the-files", bad)
        self.lag.append(time.monotonic() - began)
        ran = self.w.leaf("page", "state", self.page)
        hold(ran.code == 0, "state-answers", repr(ran))
        said = ran.json
        fresh = self.w.leaf_read(self.page)
        hold(bool(said["source"]["error"]) == bool(self.bad), "a-refused-save-says-why", [said["source"], self.bad])
        hold(said["source"]["live"] == (not self.bad), "says-what-is-live", [said["source"], self.bad])
        hold(self.tab["source_error"] in (None, said["source"]["error"]) and self.tab["source_error"] == fresh["source_error"], "says-why-alike",
             [said["source"]["error"], self.tab["source_error"], fresh["source_error"]])
        revisions = [x["active"] and x["active"]["revision"] for x in (said, self.tab, fresh)]
        hold(len(set(revisions)) == 1, "one-live-revision", revisions)
        hold(said["layer"]["packages"] == self.layer, "says-its-packages", [said["layer"], self.layer])
        if not self.bad:
            kept = (self.page / said["active"]["file"]).read_text()
            hold(self.words in kept, "says-what-is-live", [self.words, said["active"]])
        # An append that a kill cut short leaves part of a line, last or ended by the next.
        log = []
        for line in (self.page / "events.jsonl").read_text().splitlines():
            try:
                log.append(json.loads(line))
            except ValueError:
                self.really["a line cut short in the log"] += 1
        mine = [e["id"] for e in log if e["kind"] == "comment" and e["author"] == "user"]
        hold(mine == list(self.sent), "each-act-in-the-log-once-in-order", [mine, list(self.sent)])

    def play(self, steps):
        w = self.w
        ran = w.leaf("page", "init", self.page, "--package", "diff")
        hold(ran.code == 0, "page-init", repr(ran))
        self.put(self.page / "page/look.css", self.sheet())
        self.put(self.page / "page/app.js", f"window.build = {self.js};\n")
        self.save()
        self.notes.write_text(self.text["notes"])
        self.inner.write_text(self.text["plan"])
        self.data = patch_of(0)
        for args, given in (
            (("data", "set", self.page, "patch"), json.dumps(self.data)),
            (("file", "bind", self.page, "notes", self.notes), ""),
            (("file", "bind", self.page, "plan", self.inner), ""),
        ):
            ran = w.leaf(*args, stdin=given)
            hold(ran.code == 0, "sources-are-given", repr(ran))
        self.check()
        for name in steps:
            self.steps.append(name)
            getattr(self, f"step_{name}")()
            self.really[name] += 1
            self.check()


WEIGHTS = {"burst": 5, "amid": 5, "link": 6, "break": 4, "right": 3, "there_and_back": 4,
           "same": 3, "packages": 3, "kill": 3, "stamp": 3, "torn": 4, "data_killed": 2, "comment": 5, "wait": 3}


def generate(seed):
    rng = random.Random(seed)
    names = list(WEIGHTS)
    steps = rng.choices(names, [WEIGHTS[n] for n in names], k=rng.randint(6, 16))
    return {"seed": seed, "setup": {"session": rng.random() < 0.7}, "steps": steps}


def play(history):
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = Writing(root / "w", random.Random(history["seed"]), history["setup"])
    out = {"seed": history["seed"], "ok": True, "rule": None}
    try:
        h.play(history["steps"])
    except Fault as fault:
        out |= {"ok": False, "rule": str(fault).split(":")[0], "said": str(fault)[:3000]}
    except Exception as error:
        import traceback

        out |= {"ok": False, "rule": "player", "said": traceback.format_exc()[-2500:] + repr(error)[:500]}
    finally:
        h.w.close()
        shutil.rmtree(root, ignore_errors=True)
    return out | {"steps": len(h.steps), "ran": h.steps, "really": dict(h.really), "lag": round(max(h.lag, default=0), 2)}


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--histories", type=int, default=1000)
    ask.add_argument("--seconds", type=float, default=100)
    ask.add_argument("--jobs", type=int, default=4)
    ask.add_argument("--seed", type=int, default=0)
    ask.add_argument("--out", type=Path, default=Path("/tmp/history-fuzz-writing"))
    ask.add_argument("--replay", type=Path)
    ask.add_argument("--times", type=int, default=1)
    a = ask.parse_args()
    world.preload()
    if a.replay:
        history = json.loads(a.replay.read_text())
        for _ in range(a.times):
            row = play(history)
            print("held" if row["ok"] else row["said"][:1500], row["steps"], "steps, lag", row["lag"])
        return
    a.out.mkdir(parents=True, exist_ok=True)
    until = time.monotonic() + a.seconds
    for job in range(a.jobs):
        if not os.fork():
            with (a.out / f"job{job}.jsonl").open("w") as f:
                for seed in range(a.seed + job, a.seed + a.histories, a.jobs):
                    if time.monotonic() > until:
                        break
                    history = generate(seed)
                    row = play(history)
                    if not row["ok"]:
                        (a.out / f"fail-{seed}.json").write_text(
                            json.dumps({**history, "steps": row["ran"], "rule": row["rule"], "said": row["said"]}, indent=1)
                        )
                    f.write(json.dumps(row) + "\n")
                    f.flush()
            os._exit(0)
    for _ in range(a.jobs):
        os.wait()
    rows = [json.loads(x) for j in range(a.jobs) for x in (a.out / f"job{j}.jsonl").read_text().splitlines()]
    really: Counter = Counter()
    for row in rows:
        really.update(row["really"])
        if not row["ok"]:
            print(row["seed"], row["rule"], "at", row["steps"], re.sub(r"\s+", " ", row["said"])[:300])
    print(len(rows), "played", sum(r["ok"] for r in rows), "held", sum(r["steps"] for r in rows), "steps, longest lag", max((r["lag"] for r in rows), default=0))
    print("really ran", dict(sorted(really.items())))


if __name__ == "__main__":
    main()
