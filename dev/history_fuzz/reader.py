"""A person who comments on words as the agent rewrites the page round them, and one who
answers questions, fills a form in and replies as versions, answers, restarts and lost
requests arrive.

    uv run python dev/history_fuzz/reader.py --seconds 3600 --jobs 4 --out DIR
    uv run python dev/history_fuzz/reader.py --replay FILE

What must hold: a comment stays on the words it was made about and the agent hears those
words; nothing typed is lost, sent twice or sent elsewhere; each pick and undo reaches the
agent once; a box being typed in stays on screen; and what is being read stays put."""

import argparse
import fcntl
import json
import os
import random
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import traceback
from collections import Counter
from pathlib import Path
from typing import Any

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import world
from reader_page import THEMES, Doc, letters, place
from rules import Fault, hold, note

MARKED = "a-comment-stays-on-its-words"
HEARS = "the-agent-hears-the-words-it-is-about"
ONCE = "each-act-in-the-log-once"
KEPT = "typed-words-stay"
STILL = "the-page-being-read-stays-still"
VIEW = "a-box-being-typed-in-stays-in-view"
SAYS = "an-undo-says-what-it-took-back"
AGENT = "the-agent-hears-each-act-once"
SHOWS = "the-page-shows-what-was-answered"
SIZES = {"wide": (1280, 800), "phone": (390, 760)}
QUIET = ("read", "seen")
# Answers and undos reach the log a moment after the page shows them.
PATIENCE = 25


# What a step says it did, counted, since a step may end before it does anything.
SAID = (
    "commented", "replied", "editing", "undid", "sent the form", "took the form back",
    "a request is lost", "the agent answers", "the agent hears", "the server restarts",
    "sleeps offline", "sleeps stalled", "a flurry", "another copy of Leaf",
    "version", "pressed", "typing in", "no reply box", "no edit box", "put down",
)


class Pick:
    """The numbers one step chooses by, taken in order."""

    def __init__(self, numbers):
        self.numbers = list(numbers)
        self.more = random.Random(sum(self.numbers))

    def below(self, n):
        number = self.numbers.pop(0) if self.numbers else self.more.randrange(10**6)
        return number % n

    def of(self, items):
        items = list(items)
        return items[self.below(len(items))]

    def chance(self, percent):
        return self.below(100) < percent


class Browser:
    """The browser one worker keeps, asked over a pipe."""

    def __init__(self, engine):
        self.engine = engine
        self.running: Any = None

    def ask(self, **asked):
        if self.running is None:
            self.running = subprocess.Popen(
                [sys.executable, str(HERE / "reader_tab.py"), self.engine],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                start_new_session=True,
            )
        self.running.stdin.write(json.dumps(asked) + "\n")
        self.running.stdin.flush()
        ready, _, _ = select.select([self.running.stdout], [], [], 120)
        line = self.running.stdout.readline() if ready else ""
        if not line:
            self.close()
            return {"ok": False, "error": "the browser never answered", "faults": []}
        return json.loads(line)

    def close(self):
        if self.running:
            try:
                os.killpg(self.running.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            self.running.wait()
            self.running = None


class Reader:
    def __getattribute__(self, name):
        if name.startswith("step_"):
            # A step may fall back to another, so count those that really ran.
            self.really[name[5:]] += 1
        return super().__getattribute__(name)

    def __init__(self, root, setup, browser):
        self.really: Counter = Counter()
        self.w = world.World(root, None)
        self.setup, self.browser = setup, browser
        self.size = setup.get("size") or SIZES[setup["window"]]
        self.docs: list[Doc] = []
        self.doc: Any = None
        self.count = 0
        self.took: Counter = Counter()
        self.log: list = []
        self.events: list[dict] = []
        self.noted: list[Fault] = []
        # Each comment made: its words, where they stand, its event, its text now.
        self.threads: dict[str, dict] = {}
        # What each act of the person's replaced, by its event, as Undo puts it back.
        self.done: dict[str, dict] = {}
        # Words an undo gave back, which a box may open on.
        self.returned: list[str] = []
        self.redraft: dict[str, str] = {}
        self.wanted: list[dict] = []
        self.heard: Counter = Counter()
        # What the answers say now.
        self.picks: dict = {"opt": [], "optm": []}
        self.own: dict = {"opt": [], "optm": []}
        self.boxes: dict = {"opt": "", "optm": ""}
        self.form = {"name": "", "why": "", "tone": None, "wide": False}
        self.url_open = False
        self.undid_reply = False

    def say(self, *words):
        said = " ".join(str(w) for w in words)
        for what in SAID:
            self.really[f"said {what}"] += said.startswith(what)
        self.log.append(" ".join(str(w) for w in words))

    # The machine

    def run(self, *args, **options):
        ran = self.w.leaf(*args, **options)
        hold(ran.code != 71 and "Traceback" not in ran.err, "command-crashed", repr(ran))
        return ran

    def serve(self):
        for _ in range(20):
            ran = self.run("server", "start", self.w.page)
            if "Address already in use" not in ran.out + ran.err:
                break
            time.sleep(0.5)
        hold(ran.code == 0, "server-starts", repr(ran))
        self.w.url = ran.json["url"]

    def write(self, doc):
        """Save a version as the agent does, in one move."""
        path = self.w.page / "index.html"
        fresh = path.with_name("index.html~")
        fresh.write_text(doc.html())
        fresh.replace(path)
        self.doc = doc
        self.docs.append(doc)

    def read_log(self):
        raw = (self.w.page / "events.jsonl").read_bytes()
        self.events = [
            {**json.loads(line), "seq": n}
            for n, line in enumerate(raw.split(b"\n")[:-1], 1)
        ]
        return self.events

    def mine(self):
        return [
            e
            for e in self.read_log()
            if e["author"] == "user" and e["kind"] not in QUIET and e.get("verb") != "tune"
        ]

    def tab(self, **asked):
        said = self.browser.ask(**asked)
        self.took[asked["do"] + ":" + ",".join(o[0] for o in asked.get("ops", []))] += said.get("took", 0)
        hold(said["ok"], "driver:a-tab-answers", [asked, said])
        hold(not said["faults"], "a-tab-reports-no-fault", [asked, said["faults"]])
        return said

    def acts(self, *ops, posts=0, settle=True):
        return self.tab(do="acts", ops=[list(o) for o in ops], posts=posts, settle=settle)

    def sent(self, want):
        """The person's next event, once it is in the log, held to `want`."""
        self.wanted.append(want)
        until = time.monotonic() + PATIENCE
        while len(found := self.mine()) < len(self.wanted) and time.monotonic() < until:
            # The browser only goes on while its driver listens.
            self.tab(do="pump")
        hold(len(found) == len(self.wanted), ONCE, [want, len(self.wanted), found[-3:]])
        event = found[-1]
        got = {k: event.get(k) for k in want}
        hold(got == want, ONCE, ["wanted", want, "got", event])
        return event

    # What the page shows

    def caught_up(self, said=None):
        """The page once it shows the live version."""
        until = time.monotonic() + PATIENCE
        # Once a reply is undone and its thread's message edited, a version waits behind
        # "A newer page is ready" (cases/reader/version-waits.json).
        helped = self.undid_reply and not self.setup.get("unhelped")
        waits = time.monotonic() + 8 if helped else until + 1
        while True:
            if time.monotonic() > waits:
                self.say("a version waited")
                self.tab(do="reload")
                waits = until + 1
            said = self.tab(do="read")
            live = {b.name: b.letters for b in self.doc.blocks()}
            shown = {name: letters(text) for name, text in said["words"].items()}
            if os.environ.get("FUZZ_BEFORE_AUTHORS_HTML"):
                # An earlier Leaf draws no declared shadow root, nor what follows the
                # body.
                may = {b.name for b in self.doc.foot}
                live = {n: t for n, t in live.items() if n in shown or n[0] != "s" and n not in may}
            if shown == live or time.monotonic() > until:
                break
            time.sleep(0.1)
        hold(
            shown == live,
            "a-tab-shows-the-live-words",
            [{k: [shown.get(k), live.get(k)] for k in {*shown, *live} if shown.get(k) != live.get(k)}, said["writing"], said["focus"]],
        )
        return said

    def check(self):
        """Every comment's mark, answer and box, with the person back at the page."""
        self.acts(["quiet"], settle=False)
        said = self.caught_up()
        self.check_marks(said)
        self.check_answers(said)
        return said

    def places(self, said):
        """Where the live version says these letters."""
        held = [(b.name, b.letters) for b in self.doc.blocks()]
        whole = "".join(text for _, text in held)
        found, at = [], whole.find(said)
        while at >= 0:
            n, here = 0, []
            for name, text in held:
                a, b = max(at, n), min(at + len(said), n + len(text))
                if a < b:
                    here.append((name, a - n, b - n))
                n += len(text)
            found.append(here)
            at = whole.find(said, at + 1)
        return found

    def check_marks(self, said):
        """The words marked are those of the open comments, each where it was made."""
        rule = MARKED
        marks = Counter()
        for block, a, b in said["marks"].get("lf-mark", []):
            if block == "?":
                note(self.noted, False, rule, ["marks words of no block", a, b])
                continue
            for n in range(a, b):
                marks[block, n] += 1
        may = set()
        for thread in self.threads.values():
            if thread["gone"]:
                continue
            where = self.places(thread["said"])
            mine = [w for w in where if [x[0] for x in w] == [x[0] for x in thread["at"]]]
            stood = thread["at"] in where
            if len(where) == 1 or (stood and self.told_apart(thread)):
                spot = where[0] if len(where) == 1 else thread["at"]
                spots = {(name, n) for name, a, b in spot for n in range(a, b)}
                if spot is where[0] and not mine and not stood:
                    # Its words moved to another block, which it may follow or not.
                    may |= spots
                    continue
                if thread["lost"]:
                    # A version once dropped its words, which it needn't find again.
                    may |= spots
                    continue
                missing = spots - marks.keys()
                note(
                    self.noted,
                    not missing,
                    rule,
                    ["not marked", thread["said"], spot, sorted(missing)[:4], "marked", said["marks"], thread["event"], self.log[-6:]],
                )
                may |= spots
            else:
                for w in where:
                    may |= {(name, n) for name, a, b in w for n in range(a, b)}
                if not where:
                    thread["lost"] = True
                    # A version parted its blocks, and a mark may stay on each piece.
                    names = self.doc.by_name()
                    for name, a, b in thread["at"]:
                        if name in names and names[name].letters[a:b] in thread["said"]:
                            may |= {(name, n) for n in range(a, b)}
        stray = marks.keys() - may
        names = self.doc.by_name()
        note(
            self.noted,
            not stray,
            rule,
            ["marks others' words", {b: "".join(names[b].letters[n] for c, n in sorted(stray) if c == b) for b in {b for b, _ in stray} if b in names}, [t["said"] for t in self.threads.values() if not t["gone"]], self.log[-6:]],
        )

    def told_apart(self, thread):
        """Whether the words stored on both sides of a repeated passage still stand there
        and at no other copy, which is what Leaf places it by."""
        if thread["blocks"] != self.around_of(thread["at"]):
            return False
        if self.setup.get("unhelped"):
            # What a person expects (cases/reader/repeated-word.json).
            return True
        whole = "".join(b.letters for b in self.doc.blocks())
        before, after = (letters(thread["event"].get(side) or "") for side in ("prefix", "suffix"))
        return whole.count(before + thread["said"] + after) == 1

    def around_of(self, passage):
        names = self.doc.by_name()
        return {name: names[name].letters if name in names else None for name, *_ in passage}

    def check_answers(self, said):
        for group in ("opt", "optm"):
            hold(sorted(said["chosen"][group]) == sorted(self.picks[group]), SHOWS, [group, said["chosen"], self.picks])
            # A blank line shows as a new paragraph.
            hold([w.split() for w in said["own"][group]] == [w.split() for w in self.own[group]], SHOWS, [group, said["own"], self.own])
            if group not in self.doc.settled:
                hold((said["fields"][group] or "") == self.boxes[group], KEPT, [group, said["fields"], self.boxes])
        want = {k: v for k, v in self.form.items() if v is not None}
        hold(said["play"]["play"] == want, KEPT, [said["play"], want])

    # Comments

    def passage(self, p):
        """Words to comment on: [block, from, to] pieces, whole words of one block, or a
        run of blocks that stand side by side."""
        # A selection in a declared shadow root comments on other words
        # (cases/reader/shadow-words.json), so only that case makes one.
        shades = [part[0] for kind, part in self.doc.parts if kind == "card"]
        if self.setup.get("shades"):
            shades = []
        blocks = [b for b in self.doc.blocks() if b.letters and b not in shades]
        special = [b for b in blocks if b.name[0] in "ckls" or b in self.doc.foot]
        block = p.of(special) if special and p.chance(50) else p.of(blocks)
        words = []
        n = 0
        for word in block.text.split():
            words.append((n, n + len(word)))
            n += len(word)
        i = p.below(len(words))
        j = min(len(words) - 1, i + p.of([0, 0, 1, 2, 3, 6, 12, 40]))
        pieces = [(block.name, words[i][0], words[j][1])]
        if j == len(words) - 1 and p.chance(60) and block.tag != "h1":
            # On into what follows, as a long passage runs.
            order = [b for b in self.doc.blocks()]
            at = order.index(block)
            for follow in order[at + 1 : at + 1 + 1 + p.below(2)]:
                if follow.name[0] in "sk" or block.name[0] in "sk" or follow in self.doc.foot or self.apart(block, follow):
                    break
                ends, m = [], 0
                for word in follow.text.split():
                    m += len(word)
                    ends.append(m)
                full = p.chance(40)
                pieces.append((follow.name, 0, ends[-1] if full else p.of(ends)))
                if not full:
                    break
        return pieces

    def apart(self, a, b):
        """Whether the questions stand between two blocks."""
        held, ask = {}, 0
        for i, (kind, part) in enumerate(self.doc.parts):
            ask = i if kind == "ask" else ask
            for one in part:
                for x in one if isinstance(one, list) else [one]:
                    held[x.name] = i
        return held.get(a.name, 99) < ask < held.get(b.name, 99)

    def said_of(self, passage):
        names = self.doc.by_name()
        return "".join(names[name].letters[a:b] for name, a, b in passage)

    def unmarked(self, passage):
        """Whether no open comment is on these words, where a press would open it."""
        taken = {
            (name, n)
            for t in self.threads.values()
            if not t["gone"]
            for name, a, b in t["at"]
            for n in range(a, b)
        }
        return not any((name, n) in taken for name, a, b in passage for n in range(a, b))

    def step_comment(self, p):
        """The person selects words and comments on them, some as a version arrives."""
        self.check()
        passage = self.passage(p)
        said, blocks = self.said_of(passage), self.around_of(passage)
        first, last = passage[0], passage[-1]
        how = "drag" if p.chance(60) else "select"
        view = self.acts(["choose", [first[0], first[1]], [last[0], last[2] - 1], how])
        chose = [tuple(x) for x in view["chose"] or []]
        self.say("selected", passage, said[:40], "by", view["by"])
        got = self.merge(chose)
        if got != passage:
            if view["by"] == "drag":
                # A drag may stop a letter short, or skip what can't be dragged over.
                view = self.acts(["quiet"], ["choose", [first[0], first[1]], [last[0], last[2] - 1], "select"])
                got = self.merge([tuple(x) for x in view["chose"] or []])
            if got != passage:
                self.say("not selected", got)
                hold(False, "driver:a-selection-is-as-made", [passage, got, view["chose"], self.doc.html()[:3000]])
        early = p.chance(12)
        if early:
            # It waits for the selection where it changes what holds the words.
            self.version(p, passage)
            view = self.acts(["wait", 600], ["js", "() => fz.chosen()"])
            got = self.merge([tuple(x) for x in view["js"] or []])
            words = letters(view["words"][got[0][0]])[got[0][1] : got[0][2]] if got else ""
            if not (said.startswith(words) and words):
                note(self.noted, False, "a-selection-stays", [passage, got, words, self.log[-4:]])
                return
        view = self.acts(["key", "c"], ["wait", 150])
        note(self.noted, view["writing"] == "box", "driver:c-opens-a-box", [passage, view["writing"], view["focus"], self.log[-3:]])
        if view["writing"] != "box":
            return
        held = self.offered(view)
        self.count += 1
        put = f"Remark w{self.count}" + p.of(["", "", " at some length" * 9, " <b>&amp;</b> 🐝"])
        text = held + (" " if held else "") + put
        view = self.acts(["key", "Control+End"], ["type" if p.chance(50) else "put", text[len(held):]])
        self.in_box(view, text, "typed")
        moved = False
        if p.chance(45):
            what = self.meanwhile(p, passage)
            moved = what
            more = f" and w{self.count}b"
            view = self.acts(["type", more])
            text += more
            self.in_box(view, text, what)
        if p.chance(15):
            # Put down, and taken up where it was left.
            view = self.acts(["key", "Escape"], ["wait", 200])
            self.say("put down")
            view = self.acts(["quiet"], ["key", "g"], ["wait", 250], ["key", "i"], ["wait", 300])
            self.in_box(view, text, "resumed")
        drop = p.of(["before", "after"]) if p.chance(12) else None
        if drop:
            self.tab(do="drop", how=[drop])
            self.say("a request is lost", drop)
        self.acts(["key", "Control+Enter"], posts=0 if drop else 1, settle=not drop)
        event = self.sent({"kind": "comment", "text": text})
        self.say("commented", event["id"])
        anchor = event.get("anchor") or {}
        note(
            self.noted,
            letters(anchor.get("quote") or "") == said,
            HEARS,
            ["selected", said, "the event says", anchor, "meanwhile", moved, self.log[-5:]],
        )
        at = passage
        where = self.places(said)
        if passage not in where and len(where) == 1:
            # The same words standing only in another block are another passage.
            if [x[0] for x in where[0]] != [x[0] for x in passage]:
                where = []
            else:
                at = where[0]
        thread = {
            "id": event["id"], "event": anchor, "said": said, "at": at, "text": text,
            "gone": False, "lost": not where, "blocks": blocks, "replies": [],
        }
        if not letters(anchor.get("quote") or ""):
            thread["lost"] = True
        self.threads[event["id"]] = thread
        self.done[event["id"]] = {"kind": "comment", "thread": event["id"], "text": text}
        self.check()

    def offered(self, view):
        """The words a box opens on, which only an undo has put there."""
        held = view["text"] or ""
        hold(not held or held in self.returned, "a-box-opens-on-its-own-words", [held, self.returned, self.log[-5:]])
        return held

    def merge(self, chose):
        """The pieces of a selection, joined block by block."""
        out = []
        for name, a, b in chose:
            if name == "?":
                continue
            if out and out[-1][0] == name and out[-1][2] == a:
                out[-1] = (name, out[-1][1], b)
            else:
                out.append((name, a, b))
        return out

    def in_box(self, view, text, when):
        """The box still holds the words, focus and a place on screen."""
        hold(view["text"] == text, KEPT, [when, text, {k: view[k] for k in ("writing", "text", "box", "panel", "focus")}, self.log[-5:]])
        left, top, right, bottom = view["rect"]
        wide, high = view["window"]
        note(
            self.noted,
            bottom > 12 and top < high - 12 and right > 12 and left < wide - 12,
            VIEW,
            [when, view["rect"], view["window"], self.log[-5:]],
        )

    # What the agent and the machine do meanwhile

    def version(self, p, passage=None, moves=True):
        doc = self.doc.copy(p)
        open_threads = [t for t in self.threads.values() if not t["gone"]]
        about = passage or (p.of(open_threads)["at"] if open_threads else None)
        what = []
        for _ in range(1 + p.below(3)):
            choices = [doc.add_part, doc.move_part if moves else doc.add_part, doc.rows, doc.items,
                       lambda: doc.drop_part([x[0] for x in passage or []])]
            if about:
                choices += [lambda: doc.around(about)] * 5
                if passage is None:
                    choices += [lambda: doc.within(about), lambda: doc.again(about)]
            what.append(p.of(choices)())
        doc.p = None
        self.write(doc)
        self.say("version", len(self.docs), what)
        for thread in open_threads:
            self.follow(thread)
        return what

    def follow(self, thread):
        """Where a comment's words went in the version just made."""
        where = self.places(thread["said"])
        if not where:
            thread["lost"] = True
            return
        same = [w for w in where if [x[0] for x in w] == [x[0] for x in thread["at"]]]
        if thread["at"] in where and thread["blocks"] == self.around_of(thread["at"]):
            return
        if len(where) == 1 and same:
            thread["at"] = where[0]
        elif len(where) == 1:
            thread["lost"] = True
        else:
            # Two places say it, and only the words beside each tell them apart.
            thread["lost"] = True

    def meanwhile(self, p, passage=None):
        # No other copy of Leaf amid an act: a tab that has one to load waits to, by design,
        # for as long as the person's caret is in a box.
        races = ["sleep", "sleep", "flurry", "flurry"] if self.setup.get("races") else []
        what = p.of(["version", "version", "version", "answer", "restart", "wait", *races])
        if what == "version":
            self.version(p, passage)
        elif what == "answer":
            what = self.answer(p)
        elif what == "restart":
            self.restart(p)
        elif what == "sleep":
            self.sleep(p, passage)
        elif what == "flurry":
            self.flurry(p, passage)
        elif what == "upgrade":
            self.restart(p, upgrade=True)
        else:
            self.wait()
        return what

    def answer(self, p):
        """The agent says something in a thread, or closes one."""
        mine = [t for t in self.threads.values() if not t["gone"]]
        if not mine:
            self.version(p)
            return "version"
        thread = p.of(mine)
        self.count += 1
        words = f"Answer {self.count}" + p.of(["", " at some length" * 30, "\n\nA second paragraph."])
        said = ("thread", "reply", self.w.page, thread["id"], "--text", words)
        ran = self.run(*said)
        if ran.code and "rewritten-anchor" in ran.out:
            # A version dropped the words, and the agent says they stand nowhere now.
            ran, thread["lost"] = self.run(*said, "--detach"), True
        hold(ran.code == 0, "agent-command-lands", repr(ran))
        self.say("the agent answers", thread["id"])
        return "answer"

    def sleep(self, p, passage=None):
        """The way to the server, or the server, stands still for a while, as a version
        arrives or the agent answers, and then goes on."""
        kind = p.of(["offline", "offline", "stalled"])
        pid = self.w.server_pid()
        if kind == "offline":
            self.tab(do="offline", on=True)
        else:
            os.kill(pid, signal.SIGSTOP)
        self.say("sleeps", kind)
        if p.chance(60):
            self.version(p, passage)
        if kind == "offline" and p.chance(30):
            self.answer(p)
        for _ in range(p.of([1, 5, 15, 40])):
            self.tab(do="pump")
            time.sleep(0.1)
        if kind == "offline":
            self.tab(do="offline", on=False)
        else:
            os.kill(pid, signal.SIGCONT)
        self.say("wakes")

    def flurry(self, p, passage=None):
        """The agent saves several versions within a second or so."""
        self.say("a flurry")
        for _ in range(3 + p.below(4)):
            self.version(p, passage)
            time.sleep(p.of([0, 0.03, 0.08, 0.15, 0.3]))

    def step_sleep(self, p):
        self.sleep(p)
        self.check()

    def step_flurry(self, p):
        self.flurry(p)
        self.check()

    def step_upgrade(self, p):
        self.tab(do="rest")
        self.restart(p, upgrade=True)
        self.check()

    def restart(self, p, upgrade=False):
        """The page's server ends, or another copy of Leaf takes it over."""
        was = self.w.url
        if upgrade and len(world.COPIES) > 1:
            self.w.copy = 1 if world.ONE_WAY else (self.w.copy + 1) % len(world.COPIES)
            self.say("another copy of Leaf", self.w.copy)
            if p.chance(50):
                self.serve()
                hold(self.w.url == was, "a-page-comes-back-at-its-address", [was, self.w.url])
                return
        pid = self.w.server_pid()
        if p.chance(50):
            os.kill(pid, signal.SIGKILL)
            # A killed process is a zombie before its last thread lets go of the lease.
            self.really["killed the server"] += 1
            with open(self.w.page / "server.lock") as lease:
                fcntl.flock(lease, fcntl.LOCK_EX)
        else:
            self.run("server", "stop", self.w.page)
        self.say("the server restarts")
        time.sleep(p.below(6) / 10)
        self.serve()
        hold(self.w.url == was, "a-page-comes-back-at-its-address", [was, self.w.url])

    def wait(self):
        """The agent takes what the person did, and hears each act once."""
        due = [e for e in self.mine() if e.get("attention") and not self.heard[e["id"]]]
        acked = max((e["through"] for e in self.events if e["kind"] == "ack"), default=0)
        if not [e for e in due if e["seq"] > acked]:
            return
        ran = self.run("wait", self.w.page, timeout=60)
        hold(ran.code == 0, "wait-delivers", repr(ran))
        said = ran.json
        text = ""
        while "part" in said:
            text += said["text"]
            if not said["next"]:
                said = json.loads(text)
                break
            said = self.run(*said["next"].split()[1:]).json
        carried = [e for batch in said["batches"] for e in batch["events"]]
        replaced = {i for batch in said["batches"] for i in batch.get("replaced", [])}
        ran = self.run("delivery", "ack", said["id"])
        hold(ran.code == 0, "ack-lands", repr(ran))
        ids = Counter(e["id"] for e in carried)
        hold(max(ids.values(), default=0) <= 1, AGENT, [ids])
        self.say("the agent hears", len(carried))
        withdrawn = {e["undoes"] for e in self.events if e["kind"] == "undo"}
        for e in due:
            if e["id"] in ids or e["id"] in replaced or e["id"] in withdrawn:
                self.heard[e["id"]] += 1
                continue
            note(self.noted, False, AGENT, ["never heard", e, [c["id"] for c in carried], sorted(replaced)])
        for e in carried:
            for t in self.threads.values():
                if e["id"] == t["id"] and not t["gone"] and letters(t["event"].get("quote") or ""):
                    got = letters((e.get("anchor") or {}).get("quote") or "")
                    note(self.noted, got == t["said"], HEARS, ["delivered", e, t["said"]])
                    note(self.noted, e.get("text") == t.get("first", t["text"]) or e.get("text") == t["text"], HEARS, ["delivered", e, t["text"]])

    # Steps between

    def reading(self, view):
        """The blocks in the window, by where each stands."""
        high = view["window"][1]
        return {n: at[0] for n, at in view["tops"].items() if at[1] > 0 and at[0] < high - 120}

    def step_version(self, p):
        """A version arrives as the person reads, somewhere down the page."""
        view = self.acts(["quiet"], ["wheel", p.of([-600, 0, 200, 500, 900, 1600])])
        view = self.caught_up()
        was, before = self.reading(view), self.doc.by_name()
        texts = {n: b.html() for n, b in before.items()}
        scroll = view["scroll"]
        # Which of two passages the person reads isn't known once one moves past another.
        self.version(p, moves=False)
        view = self.caught_up()
        self.acts(["wait", 120], settle=False)
        view = self.tab(do="read")
        now, after = view["tops"], self.doc.by_name()
        moved = {
            n: round(now[n][0] - top, 1)
            for n, top in was.items()
            if n in now and (n.startswith("ask ") or n in after and after[n].html() == texts[n])
        }
        room = view["scroll"][0] + view["window"][1] < view["scroll"][1] - 5
        if moved and scroll[0] > 60 and view["scroll"][0] > 0 and room:
            note(
                self.noted,
                min(abs(m) for m in moved.values()) <= 3,
                STILL,
                [moved, scroll, view["scroll"], self.log[-2:]],
            )
        self.check()

    def step_reload(self, p):
        self.say(how := p.of(["reload", "again"]))
        self.tab(do=how)
        self.check()

    def step_restart(self, p):
        self.restart(p)
        self.check()

    def step_wait(self, p):
        self.wait()

    def step_answer(self, p):
        view = self.acts(["quiet"])
        self.answer(p)
        self.check()

    # Threads

    def open_thread(self, thread):
        """Bring up a thread by the person's own route: a press on its marked words."""
        view = self.acts(["quiet"])
        if not thread["lost"]:
            name, a, _ = thread["at"][0]
            overlaps = [
                t for t in self.threads.values()
                if t is not thread and not t["gone"]
                and any(x[0] == name and x[1] <= a < x[2] for x in t["at"])
            ]
            if not overlaps:
                self.acts(["js", "(a) => fz.reveal(a)", [[name, a]]], ["wait", 120], settle=False)
                boxes = self.acts(["js", "(a) => fz.choose(a)", [[name, a], [name, a]]], settle=False)["js"]
                x, y = boxes["a"][0] + 3, (boxes["a"][1] + boxes["a"][3]) / 2
                inside = self.doc.by_name()[name].html()
                view = self.acts(["press", x, y], ["wait", 400])
                if thread["id"] in view["card"] or view["thread"] == thread["id"]:
                    return view
                self.say("a press on the words opened", view["card"], view["focus"][:60], "link" if "<a" in inside else "")
                self.acts(["quiet"])
        return None

    def step_reply(self, p):
        """The person opens a thread and replies, some as things arrive."""
        self.check()
        mine = [t for t in self.threads.values() if not t["gone"] and "withdrawn" not in t]
        if not mine:
            return self.step_comment(p)
        thread = p.of(mine)
        view = self.open_thread(thread)
        if view is None:
            return
        if view["writing"] not in ("reply", "panel:reply"):
            view = self.acts(["key", "c"], ["wait", 200])
        if view["writing"] not in ("reply", "panel:reply"):
            return self.say("no reply box", view["writing"], view["focus"][:80])
        held = self.offered(view)
        self.count += 1
        text = held + (" " if held else "") + f"Reply w{self.count}"
        view = self.acts(["key", "Control+End"], ["type", text[len(held):]])
        self.in_box(view, text, "typed a reply")
        self.say("typing a reply in", thread["id"])
        if p.chance(65):
            what = self.meanwhile(p, thread["at"] if not thread["lost"] else None)
            more = f" more w{self.count}b"
            view = self.acts(["type", more])
            text += more
            self.in_box(view, text, what)
        drop = p.of(["before", "after"]) if p.chance(20) else None
        if drop:
            self.tab(do="drop", how=[drop])
            self.say("a request is lost", drop)
        self.acts(["key", "Control+Enter"], posts=0 if drop else 1, settle=not drop)
        event = self.sent({"kind": "reply", "text": text})
        root = event["parent"]
        by_id = {e["id"]: e for e in self.events}
        while by_id[root]["kind"] == "reply":
            root = by_id[root]["parent"]
        hold(root == thread["id"], "a-reply-goes-to-its-thread", [event, thread["id"]])
        self.say("replied", event["id"])
        self.done[event["id"]] = {"kind": "reply", "thread": thread["id"], "text": text}
        self.check()

    def step_edit(self, p):
        """The person edits a comment of theirs, some as things arrive."""
        self.check()
        mine = [t for t in self.threads.values() if not t["gone"] and "withdrawn" not in t]
        if not mine:
            return self.step_comment(p)
        thread = p.of(mine)
        if self.open_thread(thread) is None:
            return
        view = self.acts(["message"], ["wait", 200])
        if view["writing"] != "edit":
            return self.say("no edit box", view["writing"], view["focus"][:80])
        held = self.redraft.pop(thread["id"], thread["text"])
        hold(view["text"] == held, KEPT, ["an edit opens on the words", view["text"], held])
        self.count += 1
        text = held + f" Edited w{self.count}"
        view = self.acts(["key", "Control+End"], ["type", text[len(held):]])
        self.in_box(view, text, "typed an edit")
        self.say("editing", thread["id"])
        if p.chance(50):
            what = self.meanwhile(p, thread["at"] if not thread["lost"] else None)
            more = f" more w{self.count}b"
            view = self.acts(["type", more])
            text += more
            self.in_box(view, text, what)
        self.acts(["key", "Control+Enter"], posts=1)
        event = self.sent({"kind": "edit", "message": thread["id"], "text": text})
        self.done[event["id"]] = {"kind": "edit", "thread": thread["id"], "was": thread["text"], "text": text}
        thread.setdefault("first", thread["text"])
        thread["text"] = text
        self.check()

    def withdrawn(self):
        return {e["undoes"] for e in self.read_log() if e["kind"] == "undo"}

    def step_undo(self, p):
        """The person takes back the newest thing they did."""
        self.check()
        gone = self.withdrawn()
        left = [
            e
            for e in self.events
            if e["author"] == "user" and e["kind"] not in (*QUIET, "undo") and e["id"] not in gone
        ]
        if not left:
            return self.step_comment(p)
        event = left[-1]
        act = self.done.get(event["id"], {"kind": "tune"})
        self.acts(["quiet"], ["js", "() => { fz.said.length = 0 }"], ["key", "Control+z"], posts=1)
        self.sent({"kind": "undo", "undoes": event["id"]})
        self.say("undid", act["kind"], event["id"])
        view = self.acts(["wait", 200])
        note(self.noted, any(view["said"]), SAYS, [act, view["said"], self.log[-3:]])
        self.take_back(act, event)
        self.check()

    def take_back(self, act, event):
        gone = self.withdrawn()
        thread = self.threads.get(act.get("thread"))
        self.undid_reply = self.undid_reply or act["kind"] in ("reply", "edit")
        if act["kind"] in ("comment", "reply", "edit"):
            self.returned.append(act["text"])
        if act["kind"] == "comment":
            answered = any(e["kind"] == "reply" and e["author"] == "agent" for e in self.events if e.get("parent") == event["id"])
            thread["gone"], thread["lost"] = not answered, True
            thread["withdrawn"] = True
        elif act["kind"] == "edit":
            thread["text"] = act["was"]
            self.redraft[act["thread"]] = act["text"]
        elif act["kind"] == "answer":
            group, was = act["group"], act["was"]
            wrote, held = self.own[group], was["own"][group]
            lost = [w for w in wrote if w not in held]
            back = "\n\n".join(w for w in held if w not in wrote)
            if lost:
                self.boxes[group] = "\n\n".join(x for x in (*lost, self.boxes[group]) if x)
            elif back and f"{self.boxes[group]}\n\n".startswith(f"{back}\n\n"):
                self.boxes[group] = self.boxes[group][len(back) + 2 :]
            self.own[group], self.picks[group] = held, was["picks"][group]
        else:
            stands = [e for e in self.events if e.get("widget") == "play" and e["kind"] == "action" and e["id"] not in gone]
            self.form = {"name": "", "why": "", "tone": None, "wide": False}
            if stands:
                self.form |= {k: v for k, v in stands[-1]["detail"]["values"].items() if k in self.form}

    # Answers

    def held(self):
        return {
            "picks": json.loads(json.dumps(self.picks)),
            "own": json.loads(json.dumps(self.own)),
        }

    def step_pick(self, p):
        self.check()
        group = p.of(["opt", "optm"])
        option = p.of(["oa", "ob", "oc"] if group == "opt" else ["ma", "mb", "mc"])
        if group in self.doc.settled:
            # Its options are folded away.
            return self.step_version(p)
        was = self.held()
        on = option in self.picks[group]
        if group == "opt":
            value = [] if on else [option]
        else:
            value = [v for v in self.picks[group] if v != option] + ([] if on else [option])
        drop = p.of(["before", "after"]) if p.chance(25) else None
        if drop:
            self.tab(do="drop", how=[drop])
            self.say("a request is lost", drop)
        self.say("pressed", option)
        self.acts(["click", f"#{option}", 20, 12], posts=0 if drop else 1, settle=not drop)
        if p.chance(35):
            self.meanwhile(p)
        event = self.sent({"kind": "action", "widget": group, "verb": "choose"})
        hold(sorted(event["detail"]["value"]) == sorted(value), ONCE, [event, value])
        if group == "opt" and self.own["opt"]:
            # The words a pick replaces go back to their box.
            self.boxes["opt"] = "\n\n".join(x for x in (*self.own["opt"], self.boxes["opt"]) if x)
            self.own["opt"] = []
        self.picks[group] = value
        self.done[event["id"]] = {"kind": "answer", "was": was, "group": group}
        self.check()

    def step_own(self, p):
        """The person answers a question in words of their own."""
        self.check()
        group = p.of(["opt", "optm"])
        if group in self.doc.settled:
            return self.step_comment(p)
        box = f"#{group} .lf-options-write leaf-text"
        self.count += 1
        held = self.boxes[group]
        put = (" " if held else "") + f"Own w{self.count}"
        view = self.acts(["click", box], ["caret", box], ["type", put])
        text = held + put
        self.say("typing in", group)
        self.in_box(view, text, "typed an answer")
        if p.chance(65):
            what = self.settling(p, group)
            view = self.acts(["type", f" and w{self.count}b"])
            text += f" and w{self.count}b"
            self.in_box(view, text, what)
        self.boxes[group] = text
        if p.chance(30):
            self.say("left unsent")
            return self.check()
        was = self.held()
        drop = p.of(["before", "after"]) if p.chance(20) else None
        if drop:
            self.tab(do="drop", how=[drop])
            self.say("a request is lost", drop)
        self.acts(["key", "Control+Enter" if self.setup.get("touch") else "Enter"], posts=0 if drop else 1, settle=not drop)
        value = [] if group == "opt" else self.picks[group]
        words = [text] if group == "opt" else [*self.own[group], text]
        event = self.sent({"kind": "action", "widget": group, "verb": "choose"})
        hold(
            event["detail"].get("words") == words and sorted(event["detail"]["value"]) == sorted(value),
            ONCE, [event, value, words],
        )
        self.boxes[group] = ""
        if group == "opt" and self.own["opt"]:
            # One answer in words replaces another.
            self.boxes["opt"] = ""
        self.picks[group], self.own[group] = value, words
        self.done[event["id"]] = {"kind": "answer", "was": was, "group": group}
        self.check()

    def settling(self, p, widget):
        """As `meanwhile`, or a version that settles the question being answered."""
        if p.chance(20) and widget not in self.doc.settled:
            doc = self.doc.copy(p)
            doc.settled.add(widget)
            what = [doc.add_part()]
            doc.p = None
            self.write(doc)
            for thread in self.threads.values():
                self.follow(thread)
            self.say("version", len(self.docs), "settles", widget, what)
            return "settled"
        return self.meanwhile(p)

    def step_form(self, p):
        """The person fills the form in, some as things arrive, and may send it."""
        self.check()
        view = None
        for _ in range(1 + p.below(3)):
            kind = p.of(["name", "why", "why", "tone", "wide"])
            if kind in ("name", "why"):
                self.count += 1
                at = f"#play [name={kind}]"
                put = (" " if self.form[kind] else "") + f"Form w{self.count}"
                view = self.acts(["click", at], ["key", "Control+End"], ["key", "End"], ["type", put])
                self.form[kind] += put
                self.say("typed in the form's", kind)
                hold(view["text"] == self.form[kind], KEPT, [kind, view["text"], self.form, self.log[-4:]])
                if p.chance(50):
                    what = self.settling(p, "play")
                    if self.setup["browser"] == "firefox" and not self.setup.get("unhelped"):
                        # A version that moves or drops blocks around the form takes the
                        # keyboard from it (cases/reader/form-loses-keyboard.json).
                        self.acts(["wait", 700], ["caret", at], settle=False)
                    view = self.acts(["type", f"+{self.count}"])
                    self.form[kind] += f"+{self.count}"
                    hold(view["text"] == self.form[kind], KEPT, [kind, what, view["text"], self.form, view["focus"], self.log[-4:]])
            elif kind == "tone":
                self.form["tone"] = p.of(["warm", "cool"])
                self.acts(["check", f"#play [value={self.form['tone']}]"])
                self.say("set", self.form["tone"])
            else:
                self.form["wide"] = not self.form["wide"]
                self.acts(["click", "#play [name=wide]"])
                self.say("wide", self.form["wide"])
        # Settings a person changes are recorded as they go, without a press.
        if p.chance(55):
            self.press_form(p)
        self.check()

    def step_leave(self, p):
        """The page reloads with something typed and unsent."""
        self.step_own(Pick([p.below(2), 99, 99, 0]))
        self.step_reload(p)

    def press_form(self, p):
        said = self.tab(do="read")
        pressed = said["sent"]["play"] == "true"
        drop = p.of(["before", "after"]) if p.chance(20) else None
        if drop:
            self.tab(do="drop", how=[drop])
            self.say("a request is lost", drop)
        back = [i for i, a in self.done.items() if a["kind"] == "form" and i not in self.withdrawn()][-1] if pressed else None
        self.acts(["click", "#play footer button"], posts=0 if drop else 1, settle=not drop)
        if pressed:
            self.sent({"kind": "undo", "undoes": back})
            self.say("took the form back")
            return
        event = self.sent({"kind": "action", "widget": "play", "verb": "choose"})
        want = {k: v for k, v in self.form.items()}
        got = {k: v for k, v in event["detail"]["values"].items()}
        hold({**want, **got} == want and got.keys() >= {k for k, v in want.items() if v}, ONCE, [got, want])
        self.done[event["id"]] = {"kind": "form"}
        self.say("sent the form", event["id"])

    # The history

    def start(self):
        setup = self.setup
        packages = [*THEMES[setup["theme"]], "playground"]
        ran = self.run("page", "init", self.w.page, *(f for n in packages for f in ("--package", n)))
        hold(ran.code == 0, "page-init", repr(ran))
        doc = Doc(Pick(setup["page"]), setup["theme"], setup["foot"], setup["card"])
        self.write(doc)
        self.serve()
        self.tab(do="new", size=self.size, touch=self.setup.get("touch", False))
        self.tab(do="open", url=self.w.url)
        self.caught_up()

    def end(self):
        self.check()
        self.wait()
        self.tab(do="again")
        self.check()
        time.sleep(0.2)
        hold(len(self.mine()) == len(self.wanted), ONCE, ["at the end", self.events[-4:]])


COMMENTS = {
    "comment": 34, "version": 22, "edit": 8, "undo": 9, "reload": 6, "reply": 7,
    "answer": 4, "wait": 6, "restart": 2, "pick": 2,
}
ANSWERS = {
    "own": 18, "form": 20, "pick": 16, "undo": 12, "reply": 14, "comment": 8,
    "version": 5, "wait": 6, "reload": 5, "leave": 4, "restart": 2, "answer": 3,
}


# Besides, what the server on Bun does in a way of its own.
RACES = {"sleep": 14, "flurry": 14, "upgrade": 6, "restart": 4}


def generate(seed, engine, races=False):
    rng = random.Random(seed)
    # A phone's window takes touch, but for the seeds saved before it did.
    touch = {"touch": True} if seed >= 110000000 else {}
    steps = COMMENTS if seed % 2 else ANSWERS
    if races:
        steps = steps | RACES
    return {
        "seed": seed,
        "setup": {
            "browser": engine,
            **({"races": True} if races else {}),
            **(touch if (phone := rng.random() < (0.33 if touch else 0.25) and seed < 220000000) else {}),
            "window": "phone" if phone else "wide",
            **({"size": [rng.randrange(900, 1701, 10), rng.choice([700, 800, 950])]} if seed >= 220000000 else {}),
            "theme": rng.choice(["none", "ui", "reading"]),
            "foot": rng.random() < 0.4,
            "card": rng.random() < 0.4,
            "page": [rng.randrange(10**6) for _ in range(400)],
        },
        "steps": [
            [rng.choices(list(steps), list(steps.values()))[0], [rng.randrange(10**6) for _ in range(40)]]
            for _ in range(rng.randint(4, 12))
        ],
    }


def play(history, browser):
    root = Path(tempfile.mkdtemp(prefix="lr", dir="/dev/shm"))
    h: Any = None
    done = 0
    began = time.monotonic()
    result: dict = {}
    try:
        h = Reader(root / "w", history["setup"], browser)
        h.start()
        for name, numbers in history["steps"]:
            h.say(f"[{name}]")
            getattr(h, f"step_{name}")(Pick(numbers))
            done += 1
        h.end()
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
            result |= {"spent": {k: round(v, 1) for k, v in h.took.most_common(9)}, "log": h.log, "events": h.events[-14:]}
            result["really"] = {k: v for k, v in h.really.items() if v}
            result["noted"] = sorted({f"{f}"[:1500] for f in h.noted})
            h.w.close()
        shutil.rmtree(root, ignore_errors=True)
    if not result["ok"] and result["rule"].startswith("driver:"):
        browser.close()
    return {**result, "steps": done, "took": round(time.monotonic() - began, 1)}


def shrink(history, rule, browser, budget):
    until = time.monotonic() + budget

    def fails(steps):
        result = play({**history, "steps": steps}, browser)
        return not result["ok"] and result["rule"] == rule

    steps = history["steps"]
    size = max(1, len(steps) // 2)
    while size and time.monotonic() < until:
        at, was = 0, len(steps)
        while at < len(steps) and time.monotonic() < until:
            fewer = steps[:at] + steps[at + size :]
            if fails(fewer):
                steps = fewer
            else:
                at += size
        if len(steps) == was:
            size //= 2
    return {**history, "steps": steps}


def work(options, job, until):
    # Half the workers' time goes to Chromium, and a quarter each to Firefox and WebKit.
    engines = {e: Browser(e) for e in ("chromium", "firefox", "webkit")}
    with open(options.out / f"job{job}.jsonl", "a") as rows:
        seed = options.seed + job
        while time.monotonic() < until:
            engine = options.browser or ("chromium", "firefox", "chromium", "webkit")[(seed // 2) % 4]
            history = generate(seed, engine, options.races)
            result = play(history, engines[engine])
            row = {k: v for k, v in result.items() if k not in ("said", "log", "events", "noted")}
            row |= {"seed": seed, **{k: history["setup"][k] for k in ("browser", "window", "theme")}}
            row["names"] = [s[0] for s in history["steps"][: result["steps"]]]
            if not result["ok"]:
                Path(options.out / f"fail-{seed}.json").write_text(json.dumps({**history, **{k: result[k] for k in ("rule", "said", "log", "events", "noted")}}, indent=1))
            rows.write(json.dumps(row) + "\n")
            rows.flush()
            seed += options.jobs
    for browser in engines.values():
        browser.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--races", action="store_true")
    parser.add_argument("--seconds", type=float, default=55)
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--browser", choices=["chromium", "firefox", "webkit"])
    parser.add_argument("--out", type=Path, default=Path("/tmp/reader-fuzz"))
    parser.add_argument("--replay", type=Path)
    parser.add_argument("--shrink", type=float, default=0)
    options = parser.parse_args()
    world.preload()
    if options.replay:
        history = json.loads(options.replay.read_text())
        browser = Browser(options.browser or history["setup"]["browser"])
        if options.shrink:
            rule = play(history, browser).get("rule") or history["rule"]
            history = shrink(history, rule, browser, options.shrink)
            options.replay.write_text(json.dumps(history, indent=1))
        result = play(history, browser)
        browser.close()
        print(*(s[0] for s in history["steps"]))
        print("held" if result["ok"] else result["said"][:3500])
        print(*result["log"], sep="\n")
        sys.exit(not result["ok"])
    options.out.mkdir(parents=True, exist_ok=True)
    until = time.monotonic() + options.seconds
    workers = []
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
        workers.append(pid)
    for pid in workers:
        os.waitpid(pid, 0)
    rows = [json.loads(x) for f in options.out.glob("job*.jsonl") for x in f.read_text().splitlines()]
    print(len(rows), "histories", sum(r["steps"] for r in rows), "steps", Counter((r["browser"], r["window"]) for r in rows))
    print(Counter(r["rule"] for r in rows if not r["ok"]).most_common())
    print(Counter(n for r in rows for n in r["names"]))
    really: Counter = Counter()
    for r in rows:
        really.update(r.get("really", {}))
    print("really ran", dict(sorted(really.items())))


if __name__ == "__main__":
    main()
