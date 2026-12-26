"""A person whose page loses its server in the middle of something: killed, stopped, frozen
or restarted, moved to another copy of Leaf, out of reach, or left by its agent's session,
at each moment of a comment, a reply, a pick, a Done, an edit, an undo, a picture's upload
or a draft's save. The agent's side (`gone_agent.py`) runs beside it with its own hooks and
watch.

    python dev/history_fuzz/gone.py --seed 240000000 --seconds 600 --jobs 4 --out DIR
    python dev/history_fuzz/gone.py --replay FILE [--times 3] [--shrink 200] [--quiet]

HISTORY_FUZZ_COPIES names the copies of Leaf a session moves between, each a folder with
no `.git`, as an installed one is."""

import argparse
import json
import os
import random
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import traceback
from collections import Counter
from contextlib import suppress
from pathlib import Path
from typing import Any

from playwright.sync_api import Error, sync_playwright

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import hurried
import world
from hurried import KEPT, NAMED, ONCE, STILL, VIEW, Hurried, Tab, words_in
from reader import Pick
from rules import Fault, hold, note
from shortest import PASTE, PNG

HEARS = "the-agent-hears-each-act-once"
SERVED = "a-page-comes-back"

# What stands where the person reads, and the box they type in.
STANDS = """() => {
  const seen = [...document.querySelectorAll('main > p[id], main lf-group, main lf-draft')]
    .map((e) => [e.id, Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().bottom)])
    .filter(([, top, bottom]) => bottom > 0 && top < innerHeight);
  return { seen: Object.fromEntries(seen.map(([i, t]) => [i, t])), scroll: Math.round(scrollY), born: performance.timeOrigin };
}"""
GONE = ("Execution context was destroyed", "Cannot find context", "navigat", "Navigat", "frame was detached", "fz is not defined", "Failed to find execution", "can't access property", "reading 'click'")


class Line(Tab):
    """A tab whose every request can be carried slowly, late, out of order or not at all."""

    def open(self):
        self.page = page = self.context.new_page()
        page.on("pageerror", lambda e: self.faults.append(str(e)[:500]))
        page.route("**/api/event*", self.route)
        page.route("**/api/draft*", self.route)
        page.route("**/api/media*", self.route)
        self.held, self.offline = [], False
        self.late: list = []
        self.reloads = 0
        self.watching = {}
        self.goto()

    def js(self, script, *args):
        """As a person who waits for a page that is reloading by itself."""
        until = time.monotonic() + 40
        while True:
            try:
                return self.page.evaluate(script, *args)
            except Error as error:
                if not any(x in str(error) for x in GONE[:6]) or time.monotonic() > until:
                    raise
                self.h.really["waited for a page that was reloading"] += 1
                self.h.pump(60)
                with suppress(Error):
                    self.page.wait_for_function("window.fz && document.body?.hasAttribute('data-lf-presented')", timeout=15000)

    def kind(self, request):
        path = request.url.partition("?")[0].rpartition("/api/")[2]
        if path == "event" and request.method == "POST":
            with suppress(Exception):
                kind = request.post_data_json.get("kind")
                return "bookkeeping" if kind in ("read", "seen") else kind
        return path + " " + request.method

    def route(self, route):
        kind = self.kind(route.request)
        trap = self.h.trap
        if trap and trap["tab"] is self and trap["kind"](kind):
            self.h.trap = None
            self.h.say("the trap closes on", kind, trap["phase"])
            self.h.really[f"trouble {trap['phase']} a {kind}"] += 1
            return self.h.spring(trap, route)
        how = self.mode
        self.carry(route, how)

    def carry(self, route, how):
        with suppress(Error):
            if how == "pass":
                route.continue_()
            elif how == "hold":
                self.held.append(route)
            elif how == "refuse":
                route.abort("connectionreset")
            elif how == "deaf":
                self.fetch(route)
                route.abort("connectionreset")
            elif isinstance(how, tuple) and how[0] == "late":
                answer = self.fetch(route)
                if answer is None:
                    route.abort("connectionreset")
                else:
                    self.late.append((time.monotonic() + how[1], route, answer))
            elif isinstance(how, tuple):  # Out of order.
                self.held.append((time.monotonic() + random.Random(f"{route.request.url}{self.asked}").random() * how[1], route))
                self.asked += 1
            else:
                self.held.append((time.monotonic() + how, route))

    def fetch(self, route):
        try:
            return route.fetch(timeout=20000)
        except Error:
            return None

    def tick(self):
        super().tick()
        for one in [x for x in self.late if x[0] <= time.monotonic()]:
            self.late.remove(one)
            with suppress(Error):
                one[1].fulfill(response=one[2])

    def release(self, how="pass"):
        super().release(how)
        late, self.late = self.late, []
        for _, route, answer in late:
            with suppress(Error):
                route.fulfill(response=answer)


class Gone(Hurried):
    def __init__(self, root, setup, playwright, browser):
        super().__init__(root, setup, playwright, browser)
        # Made by the agent's process, whose folder this one reads.
        shutil.rmtree(root)
        self.trap: Any = None
        self.due: list = []
        self.asked, self.answers = 0, {}
        self.agent: Any = None
        self.dead: Any = None
        self.copy = setup.get("copy", 0)
        self.frozen: Any = None
        self.buffer = b""
        self.pictures: list = []

    # The agent

    def start(self):
        out = self.w.root.parent
        (out / "page.html").write_text(self.source.html())
        (out / "setup.json").write_text(json.dumps({
            "session": True, "pi": False, "forgets": self.setup["forgets"], "forks": False, "luck": self.setup["seed"],
            "copy": self.copy, "numbers": self.setup["numbers"], "html": str(out / "page.html")}))
        self.agent = subprocess.Popen(
            [sys.executable, HERE / "gone_agent.py", out, out / "setup.json", out / "agent.json"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(out / "agent.err", "w"))
        os.set_blocking(self.agent.stdout.fileno(), False)
        said = self.answer_of(0, 90)
        self.w.url, self.w.session = said["url"], None
        self.tabs.append(Line(self, "A", self.context()))

    def listen(self):
        if not self.agent or self.dead:
            return
        with suppress(BlockingIOError):
            more = os.read(self.agent.stdout.fileno(), 65536)
            if not more:
                self.dead = {"fault": "driver:the-agent-process-ended", "said": (self.w.root.parent / "agent.err").read_text()[-3000:]}
            self.buffer += more
        *lines, self.buffer = self.buffer.split(b"\n")
        for line in lines:
            said = json.loads(line)
            if "fault" in said:
                self.dead = said
            else:
                self.answers[said["n"]] = said
                if said.get("url"):
                    self.w.url = said["url"]

    def ask(self, do, **more):
        self.asked += 1
        if do != "state":
            self.say("the agent is told", do, more)
        self.agent.stdin.write(json.dumps({"n": self.asked, "do": do, **more}).encode() + b"\n")
        self.agent.stdin.flush()
        return self.asked

    def answer_of(self, n, most=120):
        until = time.monotonic() + most
        while n not in self.answers:
            self.pump(20)
            self.alive()
            hold(time.monotonic() < until, "driver:the-agent-answers", [n, self.log[-12:]])
        return self.answers[n]

    def alive(self):
        if self.dead:
            raise Fault("agent:" + self.dead["fault"], self.dead["said"])

    def pump(self, ms):
        until = time.monotonic() + ms / 1000
        while True:
            now = time.monotonic()
            for one in [x for x in self.due if x[0] <= now]:
                self.due.remove(one)
                one[1]()
            self.listen()
            left = until - time.monotonic()
            super().pump(max(0, min(left * 1000, 20)))
            if left <= 0:
                return

    def later(self, seconds, do):
        self.due.append((time.monotonic() + seconds, do))

    # The troubles. Each begins one, and `mend` ends whichever stands.

    def server(self):
        return next((pid for pid, line in self.w.processes() if " _serve " in line), None)

    def kill(self):
        pid = self.server()
        self.say("SERVER KILLED", pid)
        self.really["server killed" if pid else "no server to kill"] += 1
        if pid:
            with suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)

    def freeze(self, seconds):
        pid = self.server()
        self.say("SERVER FROZEN for", seconds, pid)
        self.really["server frozen" if pid else "no server to freeze"] += 1
        if pid:
            os.kill(pid, signal.SIGSTOP)
            self.frozen = pid
            self.later(seconds, self.thaw)

    def thaw(self):
        if self.frozen:
            self.say("server let go")
            with suppress(ProcessLookupError):
                os.kill(self.frozen, signal.SIGCONT)
            self.frozen = None

    def trouble(self, p):
        """One thing that goes wrong, as `(name, begin, wait)`: `begin` starts it, and
        `wait` is how long it stands before the mending begins."""
        kind = self.setup.get("kind") or p.of(
            ["kill", "kill", "kill", "stop", "stop", "freeze", "freeze", "restart", "restart", "update", "update", "update", "update-twice",
             "offline", "offline", "late", "deaf", "deaf", "order", "slow", "quit", "quit", "quit-amid", "take", "prompt"])
        a = self.tabs[0]
        wait = p.of([0, 0.1, 0.5, 1.5, 3, 6])
        if kind == "kill":
            return kind, self.kill, wait
        if kind == "stop":
            return kind, lambda: self.ask("stop"), wait
        if kind == "freeze":
            seconds = p.of([0.4, 1, 3, 6, 12])
            return kind, lambda: self.freeze(seconds), seconds
        if kind == "restart":
            def both():
                self.ask("stop")
                self.ask("start")
            return kind, both, wait
        if kind.startswith("update"):
            others = [c for c in range(len(world.COPIES)) if c != self.copy]
            to = p.of(others)
            back = p.of([c for c in range(len(world.COPIES)) if c != to])

            def move():
                self.ask("update", copy=to, prompt=True)
                self.copy = to
                self.really[f"update {world.COPIES[to].name}"] += 1
                if kind == "update-twice":
                    self.ask("update", copy=back, prompt=True)
                    self.copy = back
            return kind, move, wait
        if kind == "offline":
            for_long = p.of([0.3, 1, 1, 4, 10, 60 if p.chance(25) else 20])
            def cut():
                a.context.set_offline(True)
                for tab in self.tabs:
                    if tab.context is a.context:
                        tab.offline = True
                self.really[f"offline for {for_long} s"] += 1
            return kind, cut, for_long
        if kind in ("late", "deaf", "order", "slow"):
            mode = {"late": ("late", 5), "deaf": "deaf", "order": ("order", p.of([0.3, 1.5, 4])), "slow": p.of([0.4, 2.5, 5])}[kind]
            def slow():
                a.mode = mode
                self.really[f"connection {kind}"] += 1
            return kind, slow, p.of([0.5, 2, 6])
        if kind in ("quit", "quit-amid"):
            clean = p.chance(65)
            resume = p.of([0, 0.5, 2, 5])
            def quit():
                if kind == "quit-amid":
                    self.ask("prompt")
                    self.later(p.below(15) / 10, lambda: (self.ask("quit", clean=clean), self.later(resume, lambda: self.ask("resume"))))
                else:
                    self.ask("quit", clean=clean)
                    self.later(resume, lambda: self.ask("resume"))
            return kind, quit, wait
        if kind == "take":
            return kind, lambda: self.ask("take"), wait
        return "prompt", lambda: self.ask("prompt"), wait

    def spring(self, trap, route):
        """The trouble begins with a request in hand: before the server has it, as it has
        it, or once it has answered and the page hasn't heard."""
        tab, phase, begin = trap["tab"], trap["phase"], trap["begin"]
        if phase == "before":
            begin()
            if trap["gap"]:
                tab.held.append((time.monotonic() + trap["gap"], route))
            else:
                with suppress(Error):
                    route.continue_()
        elif phase == "with":
            with suppress(Error):
                route.continue_()
            if trap["gap"]:
                self.later(trap["gap"] / 20, begin)
            else:
                begin()
        else:
            tab.fetch(route)
            begin()
            with suppress(Error):
                route.abort("connectionreset")

    # Acts of this player's own

    def act_picture(self, tab, p, send=True):
        """A comment with a picture pasted in, sent at once or as it uploads."""
        made = self.act_comment(tab, p, send=False)
        if not made or self.setup["browser"] == "firefox":
            return made
        tab.js(PASTE, PNG)
        self.pump(p.of([0, 0, 40, 300]))
        self.really["a picture pasted"] += 1
        if not send:
            return made
        tab.key("Control+Enter")
        self.pictures.append(made["left"])
        self.pump(60)
        return self.did(tab, ("comment", made["left"]), text=made["left"], at=max(self.drafted, key=lambda i: i), picture=True)

    KINDS = ["comment", "comment", "comment", "reply", "reply", "reply", "pick", "pick", "own", "done", "edit", "edit", "letter", "letter", "picture", "picture", "resolve", "row", "move", "form"]

    def same(self, act, e):
        if act.get("picture") and e["kind"] == "comment":
            # The words, and beside them the picture.
            return words_in(e["text"]) == words_in(act["text"]) and "](" in e["text"]
        return super().same(act, e)

    def sync(self):
        super().sync()

    # The rounds

    def step_gone(self, p):
        self.start_round("gone")
        self.alive()
        tab = self.tabs[0]
        name, begin, wait = self.trouble(p)
        when = p.of(["before", "during", "during", "during", "between", "after"])
        self.say("trouble", name, "when", when, "wait", wait)
        self.really[f"trouble {name}"] += 1
        self.really[f"when {when}"] += 1
        began = []

        def start():
            if not began:
                began.append(time.monotonic())
                begin()

        for _ in range(p.of([0, 0, 0, 1])):
            self.act_of(tab, p)
            self.pump(700)
        if when == "before":
            start()
            self.pump(p.of([0, 50, 400, 1500]))
        kinds = p.of([["comment", "reply", "edit", "action", "undo", "resolve"], ["comment", "reply", "edit", "action", "undo", "resolve"], ["undo"], ["draft PUT", "draft POST", "draft DELETE"], ["media POST"]])
        if when == "during":
            if kinds == ["media POST"]:
                self.act_picture_next = True
            self.trap = {"tab": tab, "kind": lambda k: k in kinds, "phase": p.of(["before", "before", "with", "with", "after", "after"]),
                         "gap": p.of([0, 0, 0.05, 0.4]), "begin": start}
        times = 1 + p.below(3)
        for n in range(times):
            if kinds == ["media POST"] and n == 0 and when == "during":
                self.act_named(tab, p, "picture")
            else:
                self.act_of(tab, p)
            if when == "between" and n == 0:
                self.later(p.of([0, 0.005, 0.02, 0.05, 0.15]), start)
            self.pump(p.of([0, 0, 40, 300]))
        left = None
        if p.chance(45):
            left = self.act_named(tab, p, p.of(["comment", "reply", "own", "letter", "edit", "picture"]), send=False)
            self.really["words left in a box"] += left is not None
        undos = 0
        if (kinds == ["undo"] or p.chance(30)) and not left:
            undos = min(1 + p.below(2), len([a for a in self.stack if not a.get("old")]))
            for _ in range(undos):
                self.undo(tab)
                self.pump(p.of([0, 40, 250]))
        if when == "after":
            self.pump(p.of([300, 900]))
        # The trap found nothing to close on.
        self.really["the trap closed on nothing"] += bool(self.trap)
        self.trap = None
        start()
        then = p.of(["wait", "wait", "wait", "act", "act", "undo", "type", "version", "reload", "close", "two"])
        self.say("then", then)
        self.really[f"then {then}"] += 1
        self.pump(p.of([0, 100, 600]))
        if then == "act" and not left:
            self.act_of(tab, p)
        elif then == "undo" and not left and self.stack and not self.stack[-1].get("old"):
            self.undo(tab)
        elif then == "type" and left:
            self.type_on(tab, p)
        elif then == "version":
            self.version(p)
        before = self.watch_box(tab) if then in ("wait", "type") else None
        leaving = then in ("reload", "close", "two")
        if not leaving:
            self.pump(max(0, wait - (time.monotonic() - began[0])) * 1000)
            self.mend(p)
            self.steady(tab, before)
            self.check()
        else:
            self.pump(min(wait, 2) * 1000)
            if then != "two":
                self.mend(p, tabs=p.chance(40))
                self.leave(tab, p, "reload" if then == "reload" else p.of(["close", "close at once"]))
            else:
                self.mend(p)
                self.check()
        self.alive()
        self.round_heard(p)

    act_picture_next = False

    def act_of(self, tab, p):
        return self.act_named(tab, p, p.of(self.KINDS))

    def act_named(self, tab, p, name, **more):
        try:
            return getattr(self, f"act_{name}")(tab, p, **more)
        except Error as error:
            if "Timeout" not in str(error):
                raise
            hold(False, f"driver:act-{name}", [str(error)[:500], tab.view(), self.log[-6:]])

    def type_on(self, tab, p):
        """The person goes on typing, letter by letter, as the server comes and goes."""
        view = tab.view()
        if not view["writing"]:
            return
        for _ in range(1 + p.below(3)):
            word = self.fresh("more")
            self.typed[words_in(word)[0]] = view["writing"] if view["writing"] != "box" else "comment"
            for letter in " " + word:
                tab.type(letter)
                self.pump(p.of([5, 15, 60]))
            if self.open_letter:
                sign = self.open_letter["sign"]
                self.open_letter |= {"sign": (sign[0], tab.view()["text"]), "text": tab.view()["text"]}
        self.really["typed on amid it"] += 1

    def watch_box(self, tab):
        """What the person sees, before the server is back."""
        view = tab.view()
        return {"view": view, **tab.js(STANDS), "at": time.monotonic(), "versions": self.versions, "log": len(self.read_log())}

    def steady(self, tab, before):
        """What was read or typed in stands where it did, once the server is back."""
        if not before or self.versions != before["versions"]:
            return
        self.pump(1200)
        view, now = tab.view(), tab.js(STANDS)
        self.say("stands", before["scroll"], "->", now["scroll"], "reloaded" if now["born"] != before["born"] else "", view["writing"])
        self.really["a page reloaded by itself"] += now["born"] != before["born"]
        self.really["steadiness checked"] += 1
        if before["view"]["writing"] and before["view"]["writing"] != "form":
            self.really["a box checked for its caret"] += 1
            note(self.noted, view["writing"] == before["view"]["writing"] and all(w in (view["text"] or "") for w in words_in(before["view"]["text"])),
                 VIEW, ["the box the person was in", before["view"], view, self.log[-20:]])
            if view["rect"]:
                note(self.noted, view["rect"][3] > 0 and view["rect"][1] < view["window"][1], VIEW, ["out of sight", view, self.log[-20:]])
        both = [i for i in before["seen"] if i in now["seen"]]
        moved = [[i, before["seen"][i], now["seen"][i]] for i in both if abs(before["seen"][i] - now["seen"][i]) > 3]
        note(self.noted, both and len(moved) < len(both) or not before["seen"], STILL, [moved, before["scroll"], now["scroll"], "reloaded" if now["born"] != before["born"] else "", self.log[-20:]])

    def mend(self, p, tabs=True):
        """Whatever is wrong ends. A server that died comes back as it would for the person:
        by the session's watch, or by the next prompt."""
        self.pump(0)
        self.due_now()
        self.thaw()
        if tabs:
            for tab in self.tabs:
                if tab.offline:
                    tab.context.set_offline(False)
                    tab.offline = False
                tab.release()
        self.back()
        self.say("mended")

    def due_now(self):
        """Let what was put off happen."""
        until = time.monotonic() + 30
        while self.due and time.monotonic() < until:
            self.pump(20)

    def back(self):
        """The page is served again, and says so."""
        said = self.answer_of(self.ask("state"))
        until, prompted = time.monotonic() + 40, False
        while not self.reached():
            said = self.answer_of(self.ask("state"))
            if said["server"] is None and not said["busy"]:
                if not said["watch"] or said["stopped"]:
                    # Stopped by the agent's word, or watched by nobody until the next prompt.
                    self.really["the page came back by the agent's next start"] += 1
                    self.answer_of(self.ask("prompt"))
                    if self.reached():
                        break
                    ran = self.answer_of(self.ask("start"))
                    hold(ran["code"] == 0, SERVED, [ran, self.log[-20:]])
                    prompted = True
            hold(time.monotonic() < until, SERVED, ["no server in 40 s", said, prompted, self.w.processes(), self.log[-20:]])
            self.pump(300)

    def reached(self):
        if not self.server():
            return False
        try:
            answer = self.w.request("GET", "/api/state")
        except OSError:
            return False
        return bool(answer and answer[0] == 200)

    def round_heard(self, p):
        """Now and then, what the agent has been handed is held against the log."""

    def settle(self):
        self.alive()
        if not self.reached():
            self.back()
        try:
            return super().settle()
        except Error as error:
            # A page can reload by itself in the middle of a look at it.
            if not any(x in str(error) for x in GONE[:6]):
                raise
            self.pump(1000)
            return super().settle()

    def drafts(self):
        answer = self.w.request("GET", "/api/drafts")
        return {k: v for k, v in answer[1]["drafts"].items() if v.get("text")}

    def finish(self):
        """The agent is back at a prompt, and says what it was handed."""
        said = self.answer_of(self.ask("judge"), 240)
        self.say("the agent heard", {k: v for k, v in said.items() if v})
        self.really["acts that waited for the next prompt"] += len(said["prompted"] or [])
        for key in ("lost", "twice", "unsaid", "woke", "nothing"):
            note(self.noted, not said[key], f"agent-{key}", [said[key], self.log[-14:]])

    def close(self):
        self.thaw()
        for context in self.contexts:
            with suppress(Error):
                context.close()
        if self.agent:
            with suppress(OSError):
                self.agent.stdin.close()
            try:
                self.agent.wait(20)
            except subprocess.TimeoutExpired:
                self.agent.kill()
                self.agent.wait()
        with suppress(OSError, ValueError):
            self.agent_said = json.loads((self.w.root.parent / "agent.json").read_text())
        for pid, _ in self.w.processes():
            with suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)


STEPS = {"gone": 1}


def generate(seed, engine, kind=None):
    rng = random.Random(seed)
    return {
        "seed": seed,
        "setup": {"player": "gone", "browser": engine, "window": "phone" if rng.random() < 0.25 else "wide", "seed": seed,
                  "forgets": rng.choice([0, 0, 25]), "copy": rng.randrange(len(world.COPIES)),
                  "numbers": [rng.randrange(10**6) for _ in range(200)], **({"kind": kind} if kind else {})},
        "steps": [["gone", [rng.randrange(10**6) for _ in range(70)]] for _ in range(rng.randint(2, 5))],
    }


def play(history, playwright, browser):
    root = Path(tempfile.mkdtemp(prefix="lg", dir="/dev/shm"))
    h: Any = None
    done, began, result = 0, time.monotonic(), {}
    try:
        h = Gone(root / "w", history["setup"], playwright, browser)
        h.w.root = root / "w" / "w"
        h.w.page = h.w.root / "page"
        (root / "w").mkdir(exist_ok=True)
        h.start()
        for name, numbers in history["steps"]:
            getattr(h, f"step_{name}")(Pick(numbers))
            done += 1
            if h.noted:
                raise h.noted[0]
        h.finish()
        if h.noted:
            raise h.noted[0]
        result = {"ok": True}
    except Fault as fault:
        result = {"ok": False, "rule": fault.rule, "said": str(fault)}
    except Exception:
        said = traceback.format_exc()
        result = {"ok": False, "rule": "driver:" + said.strip().splitlines()[-1][:80], "said": said}
    finally:
        if h:
            if not result.get("ok") and os.environ.get("HISTORY_FUZZ_SHOTS"):
                for tab in h.tabs:
                    with suppress(Error):
                        tab.page.screenshot(path=f"{os.environ['HISTORY_FUZZ_SHOTS']}/{history['seed']}-{tab.name}.png")
            with suppress(Exception):
                h.read_log()
            result["events"] = [{k: v for k, v in e.items() if k in ("id", "kind", "author", "widget", "verb", "detail", "text", "undoes", "parent", "thread", "message", "revision", "answered", "attention")} for e in h.events[-60:]]
            result["noted"] = sorted({f.rule for f in h.noted})
            h.close()
            agent = getattr(h, "agent_said", {"really": {}, "log": [], "began": h.began})
            shift = agent["began"] - h.began
            lines = [(float(x.split()[0]) + shift, "    agent| " + x.split(None, 1)[1]) for x in agent["log"]]
            lines += [(float(x.split()[0]), x.split(None, 1)[1]) for x in h.log]
            result["log"] = [f"{at:7.2f} {said}" for at, said in sorted(lines, key=lambda x: x[0])]
            h.really.update({f"agent: {k}": v for k, v in agent["really"].items()})
            result["really"] = {k: v for k, v in h.really.items() if v}
        shutil.rmtree(root, ignore_errors=True)
    return {**result, "steps": done, "took": round(time.monotonic() - began, 1)}


def shrink(history, rule, playwright, browser, budget):
    until = time.monotonic() + budget
    steps, at = history["steps"], 0
    while at < len(steps) and time.monotonic() < until:
        fewer = steps[:at] + steps[at + 1 :]
        if fewer and play({**history, "steps": fewer}, playwright, browser).get("rule") == rule:
            steps = fewer
        else:
            at += 1
    return {**history, "steps": steps}


def work(options, job, until):
    with open(options.out / f"job{job}.jsonl", "a") as rows, sync_playwright() as playwright:
        browsers: dict = {}
        seed = options.seed + job
        while time.monotonic() < until and seed < options.seed + options.histories:
            engine = options.browser or ("firefox" if (seed // 4) % 4 == 3 else "chromium")
            if engine not in browsers or not browsers[engine].is_connected():
                browsers[engine] = getattr(playwright, engine).launch()
            history = generate(seed, engine, options.kind)
            result = play(history, playwright, browsers[engine])
            row = {k: v for k, v in result.items() if k in ("ok", "rule", "steps", "took", "really", "noted")}
            row |= {"seed": seed, "browser": engine, "window": history["setup"]["window"]}
            if not result["ok"]:
                keep = {k: result[k] for k in ("rule", "said", "log", "events", "noted") if k in result}
                Path(options.out / f"fail-{seed}.json").write_text(json.dumps({**history, **keep}, indent=1))
                if result["rule"].startswith("driver:"):
                    with suppress(Exception):
                        browsers.pop(engine).close()
            rows.write(json.dumps(row) + "\n")
            rows.flush()
            seed += options.jobs


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--seed", type=int, default=240000000)
    ask.add_argument("--seconds", type=float, default=600)
    ask.add_argument("--histories", type=int, default=10**6)
    ask.add_argument("--jobs", type=int, default=4)
    ask.add_argument("--browser", choices=["chromium", "firefox", "webkit"])
    ask.add_argument("--kind", help="play this one trouble alone")
    ask.add_argument("--out", type=Path, default=Path("/tmp/history-fuzz-gone"))
    ask.add_argument("--replay", type=Path)
    ask.add_argument("--only", help="the numbers of the steps to keep, as 0,2")
    ask.add_argument("--times", type=int, default=1)
    ask.add_argument("--shrink", type=float, default=0)
    ask.add_argument("--quiet", action="store_true")
    options = ask.parse_args()
    world.preload()
    if options.replay:
        history = json.loads(options.replay.read_text())
        if options.only:
            history["steps"] = [history["steps"][int(n)] for n in options.only.split(",")]
        with sync_playwright() as playwright:
            browser = getattr(playwright, options.browser or history["setup"]["browser"]).launch()
            if options.shrink:
                history = shrink(history, history["rule"], playwright, browser, options.shrink)
                options.replay.write_text(json.dumps(history, indent=1))
            ended = []
            for _ in range(options.times):
                result = play(history, playwright, browser)
                ended.append("held" if result["ok"] else result["rule"])
                if not options.quiet:
                    print(*result["log"], sep="\n")
                print(ended[-1], result.get("said", "")[:3500], flush=True)
            browser.close()
        print(ended)
        sys.exit(any(x != "held" for x in ended))
    options.out.mkdir(parents=True, exist_ok=True)
    until = time.monotonic() + options.seconds
    sys.stdout.flush()
    pids = []
    for job in range(options.jobs):
        pid = os.fork()
        if not pid:
            try:
                work(options, job, until)
            except BaseException:
                traceback.print_exc()
            finally:
                sys.stdout.flush()
                os._exit(0)
        pids.append(pid)
    for pid in pids:
        os.waitpid(pid, 0)
    hurried.tell(options.out)


if __name__ == "__main__":
    main()
