"""One mixed history: its page, its server, one or two devices and the agent, and what must
be true of them whenever everything has come to rest.

A step is `[name, numbers]`, and plays the same whichever other steps are left out. The
acts are in `mixed_acts.py` and what goes wrong around them in `mixed_troubles.py`; this
file does the typing, keeps the ledger of what the person did, and holds the log, the
drafts, the pages and what the agent heard to it."""

import json
import random
import re
import time
from collections import Counter
from contextlib import suppress
from pathlib import Path

import mixed_acts as acts
import mixed_known as known
import mixed_leaf
from mixed_acts import No
from mixed_device import Device
from mixed_page import PARTS, PLACE, Page
from mixed_troubles import Troubles
from playwright.sync_api import Error
from playwright.sync_api import TimeoutError as Late

LIMIT = 240
SLICES = {"chosen": None, "done": None, "fields": "pg", "used": "pg", "rows": "rows", "rowdone": "rows", "cards": "bd"}


# A word of the page's, no two of which are the same.
SENTENCE = re.compile(r"[a-z]+\d+q\d+")


class Stop(Exception):
    """A fault: the rule it broke, and what stood wrong."""

    def __init__(self, rule, *what):
        super().__init__(rule)
        self.rule, self.what = rule, what


class Pick:
    """The numbers one step chooses by, taken in order."""

    def __init__(self, numbers):
        self.numbers = list(numbers)
        self.more = random.Random(sum(self.numbers))

    def below(self, n):
        return (self.numbers.pop(0) if self.numbers else self.more.randrange(10**6)) % n

    def of(self, items):
        items = list(items)
        return items[self.below(len(items))]

    def chance(self, percent):
        return self.below(100) < percent

    def by_weight(self, weights):
        """A key of `weights`, each as likely as its number."""
        n = self.below(sum(weights.values()))
        for key, weight in weights.items():
            n -= weight
            if n < 0:
                return key


def words_in(text):
    # What two devices typed at once can run together, as in "r3.ally w3lly w4".
    # "r12.ally w1" is "r12.ally w12" as another device last had it.
    text = text if isinstance(text, str) else json.dumps(text)
    text = re.sub(r"\br(\d+)\.ally w(\d+)(?!\d)", lambda m: m[0] if m[1] == m[2] or not m[1].startswith(m[2]) else "", text)
    return re.findall(r"\bw\d+(?!\d)(?!q)", text)


class Play(Troubles):
    def __init__(self, root: Path, setup, browsers):
        self.setup = setup
        self.counts: Counter = Counter()
        self.log: list[str] = []
        self.began = time.monotonic()
        self.leaf = mixed_leaf.Leaf(root)
        self.source = Page(setup["parts"])
        self.devices: list[Device] = []
        self.browsers = browsers
        self.count = 0
        # Every word typed, and what became of it as the person knows it.
        self.typed: dict[str, dict] = {}
        # What the page owes: a slice of its state, and the value the last press gave it.
        self.expect: dict[tuple, dict] = {}
        # The things acted on at all, and when and where each was last.
        self.acted: set[str] = set()
        self.last: dict[str, tuple] = {}
        self.undos = 0
        # The act whose box a person has open, and what words a second comment is to be on.
        self.box = self.same = None
        # Which device last typed in each box, and when.
        self.hands: dict[tuple, tuple] = {}
        # The agent's words in the file, each with its line, less those chosen against.
        self.wrote: list[tuple] = []
        self.against: set[str] = set()
        # How often the server or a network has failed.
        self.hurts = 0
        # Whether a form was set on one device and written anew as another was away.
        self.form_asleep = False
        # Whether this Leaf holds a rewrite back for a save the agent doesn't know (#12096).
        self.holds = all("unmerged" in (x / "server/source/registry.ts").read_text() for x in mixed_leaf.COPIES)
        # Whether a thread stays while the caret is in its reply box (#12140).
        self.keeps = all("heldRepliesAtom" in (x / "browser/runtime/records/thread/replies.ts").read_text() for x in mixed_leaf.COPIES)
        # Letters and forms the agent has written anew.
        self.rewritten: set[str] = set()
        # Saves of the letter that a version was written over before the agent read them.
        self.unread: set[str] = set()
        # Words and sentences of the letter already counted as gone.
        self.gone: set[str] = set()
        # What the page said as it was opened again.
        self.notices: list[str] = []
        self.waiter = None
        self.heard: Counter = Counter()
        self.commands: list = []
        # The words lost at the last rest: one history can lose several, each its own way.
        self.found: list[Stop] = []
        super().__init__()

    def start(self):
        leaf, parts = self.leaf, self.setup["parts"]
        packages = sorted({k for part in parts for k in PARTS[part][0]})
        ran = leaf.run("page", "init", leaf.page, *[x for k in packages for x in ("--package", k)])
        assert ran.code == 0, repr(ran)
        self.save()
        if "file" in parts:
            (leaf.root / "notes.md").write_text("one\n\ntwo\n\nthree\n")
            ran = leaf.run("file", "bind", leaf.page, "notes", leaf.root / "notes.md")
            assert ran.code == 0, repr(ran)
        leaf.start()
        for name, (engine, hand) in zip("AB", self.setup["devices"]):
            self.devices.append(Device(self, name, engine, hand, self.browsers(engine)))
        self.waiter = leaf.begin("wait", leaf.page)
        self.pump(500)

    def save(self):
        """The agent's source, in one move, as an editor saves it."""
        leaf = self.leaf
        if "tree" in self.source.parts:
            feed = json.dumps(self.source.files())
            if getattr(self, "fed", None) != feed:
                self.fed = feed
                self.commands.append(leaf.begin("data", "set", leaf.page, "names", "--contract", "file-list", stdin=feed))
                if not self.devices:
                    self.commands[-1].process.wait(60)
        draft = leaf.root / "index.html"
        draft.write_text(self.source.html())
        draft.replace(leaf.page / "index.html")

    def close(self):
        for command in [*self.commands, self.waiter]:
            if command and not command.ended:
                command.stop()
        for d in self.devices:
            with suppress(Error):
                d.context.close()
        self.leaf.close()

    # Saying and counting

    def say(self, *words):
        self.log.append(f"{time.monotonic() - self.began:6.2f} " + " ".join(str(w) for w in words))

    def count_as(self, what, n=1):
        self.counts[what] += n

    def pump(self, ms):
        """Let the browsers go on for a while: they do only while their driver listens."""
        if time.monotonic() - self.began > LIMIT:
            raise TimeoutError("the history takes too long")
        until = time.monotonic() + ms / 1000
        while True:
            for d in self.devices:
                d.tick()
            left = (until - time.monotonic()) * 1000
            if left <= 0:
                return
            if self.devices:
                self.devices[0].page.wait_for_timeout(min(left, 100))
            else:
                time.sleep(left / 1000)

    # What stands

    def events(self):
        return self.leaf.events()

    def threads(self):
        events = self.events()
        gone = {e["undoes"] for e in events if e["kind"] == "undo"}
        closed = {}
        for e in events:
            if e["kind"] in ("resolve", "reopen") and e["id"] not in gone:
                closed[e.get("thread")] = e["kind"] == "resolve"
        return [
            {"id": e["id"], "attempt": e.get("attempt"), "closed": closed.get(e["id"], False), "on": self.thing_of(e), "anchor": e.get("anchor") or {}}
            for e in events
            if e["kind"] == "comment" and e["author"] == "user" and e["id"] not in gone
        ]

    def thing_of(self, comment):
        for word in words_in(comment.get("text", "")):
            if word in self.typed:
                return self.typed[word]["thing"]
        return None

    def waiting(self, d):
        """Whether a send of the page's has yet to be answered."""
        t = d.js("mx.traffic()")
        return bool(t.get("pending")) or t.get("acked") != t.get("sends") or t.get("received") != t.get("applied")

    def drafts(self):
        """The unsent words the server keeps, by the box each is in."""
        base = self.leaf.url.partition("?")[0]
        for _ in range(5):
            with suppress(Error, KeyError, json.JSONDecodeError):
                answer = self.devices[0].page.request.get(f"{base}api/drafts", timeout=10000).json()
                # A file's words are in what its draft carries (lf-file-editor.ts).
                words = lambda k, v: v.get("text") or k.startswith("widget:file") and json.dumps(v.get("payload"))
                return {k: words(k, v) for k, v in answer["drafts"].items() if words(k, v)}
            self.pump(400)
        raise Stop("the server doesn't answer once it is back", self.leaf.server())

    # What the person does

    def someone(self, p):
        return p.of(self.devices)

    def other(self, d):
        return next((x for x in self.devices if x is not d), None)

    def something(self, p, can):
        """A thing to act on that `can` takes: mostly the one this history is about."""
        things = [t for t in self.source.there() if t not in self.source.gone]
        threads = self.threads()
        hot = self.setup["hot"]
        about = [hot] * (2 * (hot in things)) + ["thread:" + t["id"] for t in threads if t["on"] in (hot, "p1")] * 2
        for pool in ([about, things] if p.chance(60) else [things]):
            pool = [t for t in pool if can(t)] + (["thread:" + t["id"] for t in threads[-3:]] if pool is things else [])
            pool = [t for t in pool if can(t)]
            if pool:
                return p.of(pool)
        raise No("nothing takes it")

    def draw(self, p, kinds, thing=None):
        """An act of `WRITES` or `PRESSES`, and the thing it is on."""
        fits = lambda name, t: kinds[name][1](self, t)
        if thing is None:
            thing = self.something(p, lambda t: any(fits(n, t) for n in kinds))
        weights = {n: k[0] for n, k in kinds.items() if fits(n, thing)}
        if not weights:
            raise No("nothing to do there")
        return p.by_weight(weights), thing

    def touched(self, d, thing):
        """The person acts on `thing`: what another device did a moment ago may stand or not."""
        self.acted.add(thing)
        for other, at in [self.last.get(thing, (d, 0))]:
            if other is not d and (time.monotonic() - at < 3 or other.offline or d.offline or self.waiting(d) or self.troubled()):
                self.count_as("the same thing on both devices at once")
                self.forget(thing)
                self.last[thing] = (d, time.monotonic())
                return False
        self.last[thing] = (d, time.monotonic())
        return True

    def forget(self, thing=None):
        """What the page owes of a thing can no longer be told."""
        for key in [k for k in self.expect if thing in (None, SLICES[k[0]] or k[1])]:
            del self.expect[key]

    def write(self, d, name, thing, p, quick=False, ending=None, amid=None, late=False):
        """Open a box, type in it and leave it or send it, with a trouble at some moment.
        `quick` has none; `amid` is called instead of one half way through the words, or
        `late` once they are typed."""
        _, _, opens, place = acts.WRITES[name]
        self.acted.add(thing)
        if name in ("comment", "drag"):
            # A double click on an option's words presses it too.
            self.forget(thing)
        got = opens(self, d, thing, p)
        if not acts.waits(self, d, lambda: (d.view()["place"] or "").startswith(place), 20):
            self.count_as(f"a box for {name} didn't open")
            self.say(d.name, "no box for", name, thing, d.view())
            raise No("no box")
        self.count += 1
        word = f"w{self.count}"
        self.box = (name, got.get("place"))
        view = d.view()
        if view["text"]:
            d.key(acts.END)
        rewrites = name == "letter" and self.into_paragraph(d, view["text"] or "", p)
        lead = " " if rewrites or name != "letter" and view["text"] and not view["text"].endswith((" ", "\n")) else ""
        moment = "none" if quick or amid else p.by_weight({"open": 6, "typing": 4, "typed": 2, "sent": 3, "none": 2})
        ending = ending or p.by_weight({"send": 11, "leave": 3, "leave, undo": 2, "leave, keys": 3, "elsewhere": 1, "stay": 2, "reload": 1, "reload, away": 2})
        self.typed[word] = entry = {
            "kind": name, "place": place, "thing": thing, "device": d.name, "state": "typing", "quote": got.get("quote"), "also": got.get("also"),
            "thread": got.get("thread"), "name": got.get("name"), "moment": moment, "ending": ending, "trouble": "none", "engine": d.engine, "hand": d.hand, "was": view["text"],
        }
        self.count_as(f"write {name}")
        self.count_as(f"by {d.hand} in {d.engine}")
        self.say(d.name, f"({d.engine}, {d.hand})", "types", word, "as", name, "on", thing, got, "after", repr(view["text"]) if view["text"] else "nothing")
        if moment == "open":
            entry["trouble"] = self.trouble(d, thing, p, "a box just opened")
        # Numbered from its first letters on, since where two devices write in one box Leaf
        # takes a text that holds the other for both of them.
        self.apart(d, place, thing)
        d.type(f"{lead}r{self.count}.a")
        self.apart(d, place, thing, typed=True)
        if moment == "typing":
            entry["trouble"] = self.trouble(d, thing, p, "half a word typed")
        if amid and not late:
            entry["trouble"] = amid()
        self.apart(d, place, thing)
        d.type("lly " + word)
        self.apart(d, place, thing, typed=True)
        view = d.view()
        if word not in words_in(view["text"] or "") and f"ally {word}" in (view["text"] or ""):
            # Another device's text came in under the caret, and the word stands amid another.
            entry["state"] = "forgiven"
            self.count_as("a word typed amid another, as the text changes on another device")
            return word
        if word not in words_in(view["text"] or ""):
            # The box went, or the caret left it, while the person typed on.
            entry["cut"] = [view["place"], view["text"], view["focus"]]
            entry["state"] = "cut"
            self.say(d.name, "has", word, "nowhere under the caret", entry["cut"])
            self.count_as("a box went from under the hands")
            return word
        entry["state"] = "draft"
        self.touched(d, thing)
        if name == "letter":
            entry["box"] = view["text"]
        if name == "page":
            entry["state"] = "forgiven"
        if name == "field":
            # Use stands for what the form held as it was pressed.
            self.expect.pop(("used", None), None)
        if moment == "typed" or amid and late:
            entry["trouble"] = amid() if amid else self.trouble(d, thing, p, "words typed and not sent")
            view = d.view()
            if not (view["place"] or "").startswith(place) or word not in words_in(view["text"] or ""):
                self.say(d.name, "no longer has the box", view)
                return word
        if not d.offline and d.mode == "pass" and not self.broken and not ending.startswith("reload") and all(c.ended for c in self.commands):
            entry["calm"] = self.hurts
        entry["ending"] = ending
        self.say(d.name, "ends", word, "with", ending, repr(view["text"]))
        self.count_as(f"ending: {ending}")
        if ending == "send":
            self.send(d, place, thing, entry)
            if moment == "sent":
                entry["trouble"] = self.trouble(d, thing, p, "sent and not answered", soon=True)
        elif ending != "stay":
            self.leave(d, place, thing, p, ending)
        return word

    def apart(self, d, place, thing, typed=False):
        """Nobody types on two devices in one box at once, where a letter or two can go, so
        a second passes between them."""
        box = (place, thing)
        if typed:
            self.hands[box] = (d, time.monotonic())
            return
        other, at = self.hands.get(box, (d, 0))
        if other is not d:
            self.pump(max(0, 1000 - (time.monotonic() - at) * 1000))

    def into_paragraph(self, d, text, p):
        """The caret to the end of some paragraph, whose last sentence is mostly gone on with
        or written over. Whether what follows needs a space before it."""
        parts = text.split("\n\n")
        n = p.below(len(parts))
        block = next((b for b, said in self.source.letter.items() if any(w in parts[n].lower() for w in SENTENCE.findall(" ".join(said).lower()))), None)
        self.source.typed_in = block or self.source.typed_in
        for _ in range(sum(len(x) + 2 for x in parts[n + 1 :])):
            d.key("ArrowLeft")
        how = p.of(["after it", "going on with it", "writing over it", "writing over its end"])
        last = re.split(r"(?<=\.) ", parts[n])[-1]
        if how == "after it" or not parts[n].endswith(".") or words_in(last) or re.search(r"r\d+\.", last):
            return True
        over = {"going on with it": 1, "writing over it": len(last), "writing over its end": len(" ".join(last.split()[-1 - p.below(2) :])) + 1}[how]
        for _ in range(over):
            d.key("Backspace")
        self.count_as("a letter's sentence, " + how)
        return how != "writing over it"

    def send(self, d, place, thing, entry):
        entry["state"] = "forgiven" if place == "other" else "sent" if place not in ("field", "file") else "draft"
        if place in ("field", "file", "other"):
            if place == "field":
                d.key("Tab")
            return
        if place == "own":
            self.forget(thing)
        if d.hand == "touch":
            at = acts.SEND.get(place) or f"#{thing} .lf-options-write .lf-compose-submit, #{thing} .lf-options-write [part~=circle]"
            if not d.press(at):
                self.count_as("no Send to tap")
                entry["state"] = "draft"
        else:
            d.key({"own": "Enter", "letter": "ControlOrMeta+s"}.get(place, "ControlOrMeta+Enter"))

    def leave(self, d, place, thing, p, how):
        if how.startswith("reload"):
            self.reload(d)
            if how == "reload, away" and d.hand != "keys":
                self.pump(p.of([300, 1200]))
                d.press("#h", 5, 5)
            return
        if how == "elsewhere" and d.hand != "keys":
            d.press("#h", 5, 5)
            return
        d.key("Escape")
        if how == "leave, undo" and d.hand != "touch":
            self.pump(p.of([50, 400]))
            self.undo(d)
        elif how == "leave, keys" and d.hand != "touch":
            self.count_as(f"keys pressed after leaving a box, in {d.engine}")
            self.pump(p.of([20, 60, 300]))
            keys = p.of([["Backspace"], ["Backspace", "z"], ["z", "9"], ["Space"]])
            if not d.view()["place"]:
                d.key(*keys)
                self.say(d.name, "then presses", keys)
                self.forget(thing)

    def press(self, d, name, thing, p, quick=False):
        # Playwright's taps in WebKit and Firefox can't be a double one. In WebKit the mouse
        # sends what an iPhone does, and in Firefox there are none.
        twice = d.hand == "mouse" or d.hand == "touch" and d.engine != "firefox"
        times = 2 if twice and name in ("done", "pick", "use", "row", "rowdone") and p.chance(45) else 1
        moment = "none" if quick else p.by_weight({"sent": 6, "none": 2})
        if d.view()["place"]:
            d.quiet()
        if times == 2 and d.hand == "touch":
            d.clicks = p.of([[2], [1, 2], [2, 1]])
        since = len(self.events())
        self.acted.add(thing)
        try:
            owed, value = acts.PRESSES[name][2](self, d, thing, p, times)
        except (No, Late):
            # It may have been pressed all the same.
            self.forget(thing)
            raise
        self.say(d.name, f"({d.engine}, {d.hand})", "presses", name, "on", thing, "twice at once" if times == 2 else "", "which owes", owed, value)
        self.count_as(f"press {name}" + (" twice at once" if times == 2 else ""))
        self.count_as(f"by {d.hand} in {d.engine}")
        alone = self.touched(d, thing)
        if name in ("pick", "done", "set", "use", "row", "rowdone"):
            # One control of a thing says what the others of it now show.
            for key in [k for k in self.expect if (SLICES[k[0]] or k[1]) == thing and k[0] != "fields"]:
                if not (key[0] == "rows" and name in ("row", "rowdone")) and not (key[0] == "chosen" and name == "done"):
                    del self.expect[key]
        if owed and alone:
            self.expect[owed] = {"value": value, "press": name, "times": times, "device": d.name, "engine": d.engine, "hand": d.hand, "trouble": "none", "thing": thing, "since": since}
        if moment == "sent":
            trouble = self.trouble(d, thing, p, "pressed and not answered", soon=True)
            if owed in self.expect:
                self.expect[owed]["trouble"] = trouble
        return owed, value

    def undo(self, d):
        if d.hand == "touch":
            raise No("no key to undo with")
        if d.view()["place"]:
            d.quiet()
        d.key("ControlOrMeta+z")
        self.undos += 1
        self.forget()
        for entry in self.typed.values():
            if entry["device"] == d.name and entry["state"] == "draft":
                entry["undone"] = True
        self.pump(150)
        if any(x.startswith("Undone: Edited the draft") for x in d.js("mx.said.slice(-2)")):
            mine = [x for x in self.typed.values() if x["kind"] == "letter" and x["device"] == d.name and x["state"] == "sent"]
            for entry in mine[-1:]:
                entry["taken back"] = True
        if any(x.startswith("Undone: Changed") for x in d.js("mx.said.slice(-2)")):
            for entry in self.typed.values():
                entry["taken back"] = entry.get("taken back") or entry["kind"] == "field" and entry["device"] == d.name
        self.say(d.name, "presses undo")
        self.count_as("undo")

    def reload(self, d):
        if d.offline or self.troubled():
            raise No("the page wouldn't open again")
        if self.waiting(d):
            self.forget()
            self.count_as("a page closed with a press on its way")
        self.say(d.name, "loads the page again")
        d.goto()
        for entry in self.typed.values():
            if entry["device"] == d.name and entry["state"] == "draft":
                entry["reloaded"] = True
        self.count_as("page loaded again")

    # The steps

    def step(self, name, numbers):
        p = Pick(numbers)
        self.count_as(f"step {name}")
        try:
            if name != "rest" and p.chance(45):
                self.mend(p)
            getattr(self, f"step_{name}")(p)
        except No as no:
            self.count_as("not done: " + str(no))
        except Late:
            self.count_as("not done: a control went as it was pressed")

    def step_act(self, p):
        d = self.someone(p)
        if p.chance(66):
            self.write(d, *self.draw(p, acts.WRITES), p)
        else:
            self.press(d, *self.draw(p, acts.PRESSES), p)

    def step_thread(self, p):
        """A comment on what the history is about, so that a thread stands there."""
        thing = self.setup["hot"]
        self.write(self.someone(p), "comment", thing if acts.comment_places(self, thing) else "p1", p, quick=True, ending="send")

    def step_both(self, p):
        """One device loses its signal, both act on one thing, and the signal comes back as
        the person types in it on the other."""
        if len(self.devices) < 2:
            raise No("one device only")
        far, near = p.of([self.devices, self.devices[::-1]])
        writes = {k: v for k, v in acts.WRITES.items() if k not in ("comment", "drag")}
        name, thing = self.draw(p, writes)
        self.forget(thing)
        self.net(far, "offline")
        self.count_as("one device offline as both act on one thing")

        def act(d, percent, **more):
            with suppress(No):
                if p.chance(percent):
                    self.write(d, name, thing, p, quick=True, **more)
                else:
                    self.press(d, *self.draw(p, acts.PRESSES, thing), p, quick=True)
                    self.pump(p.of([50, 300]))
                return True
            return False

        if p.chance(50):
            act(near, 75, ending="send")
        act(far, 65, ending=p.of(["send", "send", "send", "leave"]))
        if p.chance(35):
            self.pump(150)
            with suppress(No):
                self.undo(far)

        def back():
            self.net(far, "pass")
            self.pump(p.of([100, 700, 1800]))
            return "the other device comes back"

        self.pump(p.of([0, 200, 600]))
        self.write(near, name, thing, p, amid=back, late=p.chance(40))
        if p.chance(35):
            # What the first words left shows in the next ones typed there.
            self.pump(1000)
            act(near, 100)
        self.forget(thing)

    def step_asleep(self, p):
        """One device is away as the other answers and the agent writes a version. It comes
        back to both at once, and the person goes on there."""
        if len(self.devices) < 2:
            raise No("one device only")
        far, near = p.of([self.devices, self.devices[::-1]])
        thing = self.something(p, lambda t: any(k[1](self, t) for k in acts.PRESSES.values()))
        self.forget(thing)
        self.net(far, "offline")
        self.last.pop(thing, None)
        for _ in range(p.of([1, 1, 2])):
            with suppress(No):
                if p.chance(75):
                    self.press(near, *self.draw(p, acts.PRESSES, thing), p, quick=True)
                else:
                    self.write(near, *self.draw(p, acts.WRITES, thing), p, quick=True, ending="send")
        self.pump(700)
        with suppress(No):
            self.agent(thing, p)
        self.pump(700)
        self.form_asleep |= thing == "pg"
        # The other device counts as having acted long ago: this one has its act to go on.
        self.last.pop(thing, None)
        self.net(far, "pass")
        self.count_as("one device away as the other acts and a version comes")
        self.pump(p.of([2000, 3000]))
        with suppress(No):
            name, _ = self.draw(p, acts.PRESSES, thing)
            owed, was = self.expect.get(("chosen", thing)), far.state()["chosen"].get(thing)
            behind = was != near.state()["chosen"].get(thing) or thing in self.source.restated
            self.press(far, name, thing, p, quick=True)
            if behind:
                # It was pressed as the other device's answer was still on its way here.
                self.forget(thing)
            now = self.expect.get(("chosen", thing))
            if name == "pick" and thing in acts.MANY and owed and now and now is not owed:
                # It adds to what the other device answered, whatever this one showed.
                now["value"] = sorted({*owed["value"]} ^ {*was} ^ {*now["value"]})
            self.pump(1000)

    def step_dropped(self, p):
        """No signal; the person goes on; the browser drops the tab, or they end it; and the
        page is opened again once the signal is back."""
        d = self.someone(p)
        thing = self.something(p, lambda t: any(k[1](self, t) for k in (*acts.WRITES.values(), *acts.PRESSES.values())))
        since = self.count
        self.net(d, "offline")
        for _ in range(p.of([1, 2, 2])):
            with suppress(No):
                if p.chance(70):
                    self.write(d, *self.draw(p, acts.WRITES, thing), p, quick=True, ending=p.of(["send", "stay", "leave"]))
                else:
                    self.press(d, *self.draw(p, acts.PRESSES, thing), p, quick=True)
        self.pump(p.of([100, 800, 2000]))
        same = p.chance(50)
        end = "a tab dropped with no signal" if same else known.CLOSED
        words = [x for w, x in self.typed.items() if int(w[1:]) > since]
        if self.leaf.frozen:
            for entry in self.typed.values():
                entry["unheard"] = entry["state"] == "draft" and entry["device"] == d.name
        for entry in [*words, *(x for x in self.expect.values() if x["thing"] == thing)]:
            entry["trouble"] = end
        # An answer that never went is said to be unsent, but a form shows what it was set to.
        for key in [k for k in self.expect if k[0] != "fields"]:
            del self.expect[key]
        self.say(d.name, "has", end)
        self.count_as(end)
        self.mend_all()
        d.drop(same, not same and p.chance(50))
        # The notice that names what wasn't sent goes with the next loading.
        self.pump(800)
        self.notices += d.js("mx.said")

    def step_refused(self, p):
        """A save that fails, and then the same thing gone on with once saves work."""
        d = self.someone(p)
        name, thing = self.draw(p, acts.WRITES)
        if p.chance(65) or self.troubled():
            self.net(d, p.of(["offline", "refuse"]))
        else:
            self.leaf.signal(9)
            self.broken["server"] = time.monotonic()
            self.hurts += 1
            self.say("  the server is killed")
        with suppress(No):
            self.write(d, name, thing, p, quick=True, ending=p.of(["send", "leave", "stay"]))
        self.pump(p.of([300, 1500, 2500]))
        self.mend_all()
        self.count_as("a save that failed, and then the same thing once saves work")
        self.pump(p.of([300, 1500]))
        self.write(d, name, thing, p, quick=True, ending=p.of(["send", "leave"]))

    def step_keys(self, p):
        """The agent asks a few things in threads. Someone who knows Leaf's keys goes through
        them at a typist's pace: to a question, an answer, resolve, and on to the next."""
        d = self.someone(p)
        if d.hand == "touch" or d.offline or self.broken or len(self.source.paras) < 3:
            raise No("no keys to go by")
        for para in list(self.source.paras)[:3]:
            words = self.source.paras[para].split()
            self.leaf.run("thread", "create", self.leaf.page, "--element", para, "--title", f"About {words[1]}", "--question", "--text", f"Is {words[0]} right?")
        self.pump(p.of([800, 1500]))
        d.quiet()
        self.forget()
        self.acted |= {*self.source.questions, *("thread:" + e["id"] for e in self.events() if e["kind"] == "comment")}
        pace = p.of([30, 45, 60, 200])
        self.count_as(f"a run of Leaf's keys, {pace} ms apart")

        def press(key):
            d.key(key)
            d.page.wait_for_timeout(pace)

        press("q")
        for _ in range(p.of([2, 3])):
            press("c")
            place = (d.view()["place"] or "").split(":")[0]
            if place not in ("reply", "own", "comment"):
                self.say(d.name, "has no box after c", d.view())
                break
            self.count += 1
            word = f"w{self.count}"
            self.typed[word] = {
                "kind": place, "place": place, "thing": "keys", "device": d.name, "state": "sent", "quote": None, "also": None, "thread": None, "name": None,
                "moment": "none", "ending": "send", "trouble": "none", "engine": d.engine, "hand": d.hand, "keys": True,
            }
            d.type(f"r{self.count}.ally {word}")
            d.page.wait_for_timeout(pace)
            for key in ("Enter", "r", "q"):
                press(key)
            self.say(d.name, "answers", word, "in", place, "then presses r and q")
        self.pump(500)
        d.quiet()

    def step_aimed(self, p):
        """The person goes to press something, and as their hand is on its way another device
        answers. They press where it stood."""
        if len(self.devices) < 2:
            raise No("one device only")
        d, far = p.of([self.devices, self.devices[::-1]])
        if d.hand == "keys" or d.offline or far.offline or self.broken or self.waiting(d) or self.waiting(far):
            raise No("no hand to aim with")
        name, thing = self.draw(p, {k: v for k, v in acts.PRESSES.items() if k not in ("move", "resolve", "said")})
        stood = since = None
        # What this device sent before is in the log before it aims.
        self.settle()

        def meanwhile(ids):
            nonlocal stood, since
            with suppress(No, Late):
                near = thing if p.chance(75) else None
                self.press(far, *self.draw(p, acts.PRESSES, near), p, quick=True)
            self.pump(p.of([700, 1200, 2000]))
            d.page.bring_to_front()
            stood, since = ids, len(self.events())

        if d.view()["place"]:
            d.quiet()
        if thing in PLACE:
            acts.reach(self, d, thing)
        d.aimed = meanwhile
        try:
            self.press(d, name, thing, p, quick=True)
        finally:
            d.aimed = None
            self.forget()
        if stood is None:
            raise No("nothing aimed at")
        self.count_as("pressed where a control stood, as another device answered")
        self.pump(1500)
        for e in self.events()[since:]:
            if e["kind"] == "action" and e.get("author") == "user" and e["widget"] not in stood:
                self.say(d.name, "aimed at", stood, "and answered", e["widget"])
                known.stop(self, True, "a press that answers what the person didn't aim at", stood, e)

    def step_undone(self, p):
        """No signal. The person presses one thing and then another by mistake, and takes that
        back. Another device may set something meanwhile, and the browser may end. The undo
        takes back its own act and no other."""
        d = self.someone(p)
        if d.hand == "touch":
            raise No("no key to undo with")
        far = self.other(d)
        kinds = {k: v for k, v in acts.PRESSES.items() if k in ("pick", "set", "row", "move")}
        name, thing = self.draw(p, kinds)
        self.mend_all()
        self.rest()
        self.net(d, "offline")
        self.forget()
        want, first = {}, d.state()
        if p.chance(65):
            key, value = self.press(d, name, thing, p, quick=True)
            want[key] = value
            self.pump(p.of([100, 700]))
        before = d.state()
        key, mistake = self.press(d, name, thing, p, quick=True)
        want[key] = before[key[0]].get(key[1])
        self.pump(p.of([100, 700, 1500]))
        self.undo(d)
        self.pump(p.of([100, 700]))
        ended = p.chance(40)
        if far and p.chance(60):
            with suppress(No):
                other, value = self.press(far, name, thing, p, quick=True)
                self.pump(p.of([300, 1000]))
                if other in want and other[0] == "chosen":
                    # A question's answer is one, and either device's may stand.
                    del want[other]
                elif other == key and value == mistake:
                    del want[other]
                else:
                    want[other] = value
        self.count_as("an undo with no signal" + (", and the browser ended" if ended else ""))
        if ended:
            self.say(d.name, "has", known.CLOSED)
            d.drop(False, p.chance(50))
            self.pump(800)
            self.notices += d.js("mx.said")
        else:
            self.net(d, "pass")
        self.forget()
        if ended and any(x.startswith("Not sent: Changed") for x in self.notices):
            # The form changed on the other device since, and the page says what didn't go.
            self.count_as("a form's setting named as not sent")
            return
        wrong = []
        for _ in range(40):
            self.pump(250)
            shown = {x.name: x.state() for x in self.devices}
            wrong = [(x, k, v, s[k[0]].get(k[1])) for x, s in shown.items() for k, v in want.items() if k[1] in s[k[0]] and s[k[0]].get(k[1]) != v]
            if ended and thing != "pg":
                # An answer that never went is lost with the browser, and the page says so.
                wrong = [x for x in wrong if x[1] == key and x[3] == mistake and mistake != first[key[0]].get(key[1])]
            if not wrong:
                break
        if wrong:
            self.say("an undo took back more or less than its own act:", wrong, "want", want)
            known.stop(self, True, "an undo that takes back more or less than its own act", wrong, [*want.items()])

    def step_digits(self, p):
        """The agent has asked something about a card of the deck. Someone who knows Leaf's
        keys answers one card after another by their digits."""
        d = self.someone(p)
        deck = [q for q in ("da", "dm", "db") if q in self.source.there()]
        if d.hand == "touch" or d.offline or self.broken or len(deck) < 2:
            raise No("no deck to answer by digits")
        # Mostly the cards from the second on are answered, one of which the agent asks about.
        order = d.state()["deck"]
        deck = [q for q in deck if f"g-{q}" in order]
        if len(deck) < 2:
            raise No("no deck to answer by digits")
        first, *later = sorted(deck, key=lambda q: order.index(f"g-{q}"))
        for q in later if p.chance(70) else []:
            with suppress(No):
                if not d.state()["chosen"][q]:
                    self.press(d, "pick", q, p, quick=True)
                    self.pump(900)
                if q in acts.MANY and not d.state()["done"][q]:
                    self.press(d, "done", q, p, quick=True)
                    self.pump(900)
        asked = p.of(later or deck)
        self.leaf.run("thread", "create", self.leaf.page, "--element", asked if p.chance(50) else f"g-{asked}", "--title", "About this", "--question", "--text", "Is this one right?")
        self.pump(p.of([600, 1500]))
        d.quiet()
        self.forget()
        self.acted |= {*deck}
        acts.reach(self, d, first if p.chance(70) else p.of(deck))
        if not d.js("(at) => mx.focus(at)", f"#{d.state()['card']}"):
            raise No("the card takes no keys")
        pace = p.of([60, 150, 400])
        self.count_as(f"a deck answered by digits, {pace} ms apart")
        done = set()
        for _ in range(p.of([3, 4, 5])):
            card = d.state()["card"]
            done.add(card)
            since = len(self.events())
            for key in [p.of(["1", "2", "3"]), *(["Enter"] if card == "g-dm" else [])]:
                d.key(key)
                d.page.wait_for_timeout(pace)
            view = d.view()
            into = d.js("mx.into()")
            self.say(d.name, "answers", card, "and is in", view["place"], "in a thread" if into else "")
            if into:
                # To be a fault once its mend is on main.
                self.count_as("KNOWN a deck answered by digits that goes on into a thread")
                break
            self.pump(300)
            # An answer may reach the log only as the next card is answered.
            for e in self.events()[since:]:
                if e["kind"] == "action" and e.get("author") == "user" and e["widget"] in deck:
                    known.stop(self, len(self.devices) == 1 and "g-" + e["widget"] not in done, "a digit that answers another card than the one shown", card, e)
        d.quiet()

    def step_clash(self, p):
        """The agent writes on the line of the file that the person is typing in, and on
        another. The person then answers the editor's question, one way or the other."""
        if "ed" not in self.source.there() or "ed" in self.source.gone or self.broken:
            raise No("no file to clash over")
        d = self.someone(p)
        also = p.chance(75)
        word = self.write(d, "file", "ed", p, amid=lambda: self.agent_writes_file(-1, also), ending="stay")
        clash = "#ed .lf-file-editor-conflict"
        if not acts.waits(self, d, lambda: d.sees(clash), 30):
            raise No("no clash")
        self.count_as("a clash in a file")
        if p.chance(35):
            self.agent_writes_file(0)
            self.pump(p.of([100, 800]))
        how = p.of(["Save draft", "Use file version", "Compare", "Compare"])
        for how in [how] if how != "Compare" else [how, p.of(["Save draft", "Use file version"])]:
            if not d.press(clash):
                raise No("no menu to choose from")
            self.pump(250)
            if not d.choose(how):
                raise No("the menu lacks a choice")
            self.say(d.name, "chooses", how)
            self.count_as("a clash in a file: " + how)
            self.pump(400)
        if how == "Save draft":
            # What the other device saved on the same line goes, as this one chose.
            for entry in self.typed.values():
                if entry["place"] == "file" and entry["device"] != d.name:
                    entry["chosen against"] = True
            self.against |= {w for w, at in self.wrote if at == -1}
        for entry in self.typed.values():
            if how != "Save draft" and entry["place"] == "file" and entry["device"] == d.name:
                entry["state"] = "forgiven"
        self.pump(1000)
        if how == "Use file version" and d.hand != "touch" and p.chance(50):
            acts.open_file(self, d, "ed", p)
            d.key("ControlOrMeta+z")
            self.pump(300)
            self.say(d.name, "takes the choice back")
            # What the other device saved there goes from the box by the person's own Ctrl+Z.
            for entry in self.typed.values():
                if entry["place"] == "file" and entry["device"] != d.name:
                    entry["chosen against"] = True
            text = d.view()["text"] or ""
            if word in words_in(text):
                self.against |= {w for w, _ in self.wrote if w not in text}
            else:
                known.stop(self, True, "Ctrl+Z after Use file version gives nothing back", word, text)

    def check_file(self):
        """What the agent wrote in the file stands there, but for what was chosen against."""
        if self.wrote and not any(d.sees("#ed .lf-file-editor-conflict") for d in self.devices):
            has = (self.leaf.root / "notes.md").read_text()
            gone = [w for w, _ in self.wrote if w not in has and w not in self.against]
            known.stop(self, gone, "what the agent wrote in a file is gone", gone, has, self.wrote, [d.js("mx.said.slice(-6)") for d in self.devices])

    def step_agent(self, p):
        with suppress(No):
            self.agent(self.something(p, lambda t: True), p)

    def step_undo(self, p):
        self.undo(self.someone(p))

    def step_trouble(self, p):
        """Something goes wrong and stays so, over the steps that follow."""
        self.trouble(self.someone(p), None, p, "nothing under way", stays=True)

    def step_reload(self, p):
        self.reload(self.someone(p))

    def step_rest(self, p):
        self.rest()

    # At rest

    def settle(self):
        """Everything mended, every send answered and the log no longer growing."""
        self.mend_all()
        until, same, was = time.monotonic() + 40, 0, None
        while same < 3:
            self.pump(150)
            if time.monotonic() > until:
                stuck = [d for d in self.devices if self.waiting(d)]
                if not stuck:
                    raise TimeoutError("the log goes on growing")
                for d in stuck:
                    self.say(d.name, "still waits for an answer", d.js("mx.traffic()"))
                    self.count_as("a page whose sends never landed until it was loaded again")
                    d.goto()
                until = time.monotonic() + 40
            now = [len(self.events()), [self.waiting(d) for d in self.devices], sum(not c.ended for c in self.commands)]
            same = same + 1 if now == was and not any(now[1]) and not now[2] else 0
            was = now
        for c in self.commands:
            if c.code:
                self.say("the agent's command failed", repr(c)[:400])
                self.count_as("an agent's command that failed")
        self.commands = []

    def rest(self):
        self.count_as("came to rest and looked")
        self.settle()
        self.check_alive()
        self.settle()
        for look in (self.check_events, self.check_words, self.check_answers, self.check_heard):
            look()
        self.say("at rest")

    def check_alive(self):
        """Every page shows the version the server has, if need be once it is loaded again."""
        base = self.leaf.url.partition("?")[0]
        live = lambda: self.devices[0].page.request.get(f"{base}api/state", timeout=10000).json()["active"]["revision"]
        until = time.monotonic() + 8
        while True:
            with suppress(Error, KeyError, json.JSONDecodeError):
                old = [d for d in self.devices if d.view()["revision"] != live()]
                if not old:
                    return
                if time.monotonic() > until:
                    break
            if time.monotonic() > until + 20:
                raise Stop("the page goes down for good", "the server doesn't say what it has")
            self.pump(250)
        for d in old:
            self.count_as("a page that kept an old version until it was loaded again")
            self.say(d.name, "keeps an old version", d.view()["revision"], live())
            try:
                d.goto()
            except Error as error:
                raise Stop("the page goes down for good", d.name, str(error)[:300]) from None
            self.pump(500)
            if d.view()["revision"] != live():
                raise Stop("the page goes down for good", d.name, d.view(), live())

    def told(self, before=None):
        """The acts the agent has been handed or has begun work on, by the log."""
        got = set()
        for e in self.events()[:before]:
            if e["kind"] == "pickup" and e.get("phase") == "opened":
                got |= {*e["events"]}
            elif e["kind"] in ("start", "task_status"):
                got.add(e["item"])
        return got

    def standing(self):
        events = self.events()
        gone = {e["undoes"] for e in events if e["kind"] == "undo"}
        return [e for e in events if e["id"] not in gone]

    def check_events(self):
        """Every act in the log is one the person did, on what they did it to."""
        for e in self.events():
            if e.get("author") != "user" or e["kind"] in ("read", "seen", "activation"):
                continue
            words = [w for w in words_in(e.get("text") or "") if w in self.typed]
            if e["kind"] == "action":
                known.stop(self, e["widget"] not in self.acted, "an answer nobody gave", e, {d.name: d.js("mx.clicks.slice(-8)") for d in self.devices})
                for w in words_in(e["detail"]):
                    if w in self.typed and not self.typed[w].get("keys"):
                        known.stop(self, self.typed[w]["thing"] != e["widget"], "words sent to the wrong place", w, self.typed[w], e)
            elif e["kind"] in ("comment", "reply", "edit"):
                rest = re.sub(r"r\d+|w\d+|[aly.\s]", "", e["text"])
                cut = any("cut" in x for x in self.typed.values())
                known.stop(self, not words and not cut, "a message nobody wrote", e)
                known.stop(self, rest and not cut, "a message holds letters nobody typed there", e)
                for w in words:
                    self.check_place(w, self.typed[w], e)
            elif e["kind"] in ("resolve", "reopen"):
                keyed = any(x.get("keys") for x in self.typed.values())
                known.stop(self, "thread:" + str(e.get("thread")) not in self.acted and not keyed, "a thread resolved by nobody", e)

    def check_place(self, w, entry, e):
        if e["kind"] == "reply" and entry["place"] == "reply":
            if entry.get("keys"):
                before = [x for x in self.events()[: self.events().index(e)] if x["kind"] in ("resolve", "reopen") and x.get("thread") == e["parent"]]
                known.stop(self, before and before[-1]["kind"] == "resolve", "q goes back to a thread just resolved", w, entry, e)
            else:
                known.stop(self, entry["thread"] != e["parent"], "words sent to the wrong place", w, entry, e)
        if e["kind"] == "comment" and entry["place"] == "comment" and entry["quote"]:
            quote = (e.get("anchor") or {}).get("quote") or ""
            missing = [x for x in (entry["quote"], entry["also"]) if x and x not in quote]
            known.stop(self, missing, "a comment lost the words it was on", w, entry, e)

    def check_words(self):
        """Every word typed stands somewhere, and a message's in one place."""
        for turn in range(12):
            found = self.places()
            lost = [w for w, x in self.typed.items() if x["state"] != "forgiven" and not found.get(w)]
            if not lost:
                break
            self.pump(250)
        for w in lost:
            entry = self.typed[w]
            why = known.lost(self, w, entry)
            if why:
                self.count_as("KNOWN " + why)
                entry["state"] = "forgiven"
                continue
            rule = "letters typed in a box ran as keys" if "cut" in entry else "words lost"
            entry["cause"] = known.cause(self, w, entry)
            log = [e for e in self.events() if w in words_in(e)][-3:]
            self.found.append(Stop(rule, w, entry, "drafts", self.drafts(), "in the log", log, "the page said", [d.js("mx.said.slice(-6)") for d in self.devices]))
        if self.found:
            raise self.found[0]
        self.check_letter()
        self.check_file()
        files = [x for x in self.typed.items() if x[1]["place"] == "file"]
        if any(d.sees("#ed .lf-file-editor-conflict") for d in self.devices):
            files = []
        if files and len({x["device"] for _, x in files}) == 1:
            # Words typed with nothing broken are saved by themselves, whatever failed before.
            w, entry = files[-1]
            if any("Leaf changed while" in x for d in self.devices for x in d.js("mx.said")):
                # After an update the file is saved once the page has loaded the new Leaf.
                self.count_as("a file's words saved only by the page of an updated Leaf")
                for _ in range(30):
                    if "file" in self.places().get(w, []):
                        break
                    self.pump(1000)
                found = self.places()
            if entry.get("calm") == self.hurts and entry["state"] != "forgiven" and "file" not in found.get(w, []):
                raise Stop("words typed in a file that are never saved", w, entry, found.get(w), [d.js("mx.said.slice(-6)") for d in self.devices])
        for w, entry in self.typed.items():
            if entry["kind"] != "letter" or not entry.get("away") or "dr" in self.rewritten:
                continue
            # Words an undo took back wait for Resume writing, and a save that the other device's
            # own came before is refused, with its words kept in the box.
            if entry.get("undone") or any(x["kind"] == "letter" and x["device"] != entry["device"] for x in self.typed.values()):
                continue
            d = next(d for d in self.devices if d.name == entry["device"])
            # The editor stands open without the caret, and nothing by it says "Not saved".
            if [x for x in found.get(w, []) if x not in ("draft widget", f"box letter:dr on {d.name}")] or not d.js("mx.kept('#dr')"):
                continue
            raise Stop("words kept in a letter over a reload, and not saved as they click away", w, entry, found.get(w))
        for w, places in found.items():
            entry = self.typed.get(w)
            if not entry or entry["state"] == "forgiven" or entry["place"] not in ("comment", "reply"):
                continue
            sent = [x for x in places if x in ("comment", "reply")]
            drafts = {x for x in places if x.startswith("draft") and "edit" not in x and "rewrite" not in x}
            known.stop(self, len(sent) > 1, "a message sent twice", w, entry, places, [e for e in self.standing() if e["kind"] in ("comment", "reply") and w in words_in(e["text"])])
            known.stop(self, sent and drafts, "a message sent and still in a box as unsent", w, entry, places, self.drafts())

    def check_letter(self):
        """What stood in the letter's box, and that no version took out, was saved, once."""
        saves = [e for e in self.standing() if e.get("widget") == "dr" and e.get("verb") == "edit"]
        if self.holds:
            self.check_held(saves)
        if not saves:
            return
        saved = SENTENCE.findall(saves[-1]["detail"]["value"].lower())
        # Before #12096: a version written before the agent has read a save takes
        # the words out of the letter, and a save leaves out what the agent changed meanwhile.
        shows = [d.js("() => document.getElementById('dr')?.textContent") for d in self.devices]
        for w in set() if self.holds else {w for w in words_in(saves[-1]["detail"]) if w in self.typed} - self.gone:
            if saves[-1]["id"] in self.unread and all(x and w not in words_in(x) for x in shows):
                self.gone.add(w)
                self.count_as("KNOWN a letter's saved words gone as the agent's version came")
        boxed = {x for e in self.typed.values() for x in SENTENCE.findall((e.get("box") or "").lower())}
        left = {x for x in SENTENCE.findall(self.source.letter_text().lower()) if x not in saved and x not in boxed} - self.gone
        if not self.holds and left and any(all(x not in SENTENCE.findall(t.lower()) for t in shows if t) for x in left):
            self.gone |= left
            self.count_as("KNOWN what the agent changed in a letter left out of a save")
        still = {*SENTENCE.findall(self.source.letter_text().lower())}
        # What the person wrote over, on either device, is theirs to take out.
        for entry in self.typed.values():
            if entry.get("box") is not None:
                still &= {*SENTENCE.findall(entry["box"].lower())}
        twice = {x for x in saved if saved.count(x) > 1}
        boxes = {e["device"] for e in self.typed.values() if e.get("box")}
        if twice and len(boxes) > 1 and any(all(SENTENCE.findall(e["box"].lower()).count(x) > 1 for x in twice) for e in self.typed.values() if e.get("box")):
            # Where both devices wrote one paragraph, the save that the server refused puts
            # its own back in the box beside the other's, and the person sees both there.
            self.count_as("KNOWN a refused paragraph back in the box beside the one that stands")
            return
        if twice and len({x["device"] for x in self.typed.values() if x["kind"] == "letter"}) > 1:
            # Nothing is lost, and the person sees both.
            self.count_as("KNOWN a letter saved with two devices' copies of it joined")
            return
        for w, entry in self.typed.items():
            if entry.get("box") and w in words_in(saves[-1]["detail"]):
                known.stop(self, [x for x in SENTENCE.findall(entry["box"].lower()) if x in still and x not in saved], "a sentence of a letter lost", w, entry, "saved", saves[-1]["detail"]["value"], "the agent has", self.source.letter_text())
                known.stop(self, len(saved) != len({*saved}), "a letter that says a sentence twice", w, entry, "saved", saves[-1]["detail"]["value"], "the agent has", self.source.letter_text())

    def revision(self, activation):
        """The page's markup as it stood in a version."""
        at = self.leaf.page / "revisions"
        parts = json.loads((at / f"{activation.partition('-')[2]}.json").read_text())
        return (at / f"{parts['html'].partition(':')[2]}.html").read_text()

    def check_held(self, saves):
        """#12096: the letter shows the person's last save until the agent knows of it, what a
        save left out of the agent's changes is named in it, and an undone save gives the
        agent's version back."""
        if "dr" not in self.source.there():
            return
        events = self.events()
        at = {e["id"]: n for n, e in enumerate(events)}
        standing = saves[-1] if saves else None
        for n, e in enumerate(events):
            if e["kind"] == "activation" and "dr" in e.get("restated", ()) and standing and n > at[standing["id"]]:
                known = standing["id"] in self.told(n)
                if not known and e.get("kept", {}).get("dr") != standing["id"]:
                    raise Stop("a version replaces a letter's save that the agent wasn't told of", standing, e)
                self.count_as("a letter written anew over a save, " + ("which the agent knew" if known else "held back"))
                if known:
                    standing = None
        if any("letter" in place for d in self.devices for place, _ in d.js("mx.boxes()")) or any(k.startswith("widget") and ":dr" in k for k in self.drafts()):
            return
        want = standing["detail"]["value"] if standing else self.source.letter_text()
        parts = lambda text: sorted({*SENTENCE.findall(text.lower()), *words_in(text)})
        for look in range(20):
            shows = [d.js("() => document.querySelector('#dr .lf-draft-body')?.textContent") for d in self.devices]
            if None in shows:
                return
            if all(parts(x) == parts(want) for x in shows):
                break
            self.pump(250)
        else:
            raise Stop("a letter shows neither the save that stands nor the agent's version", want, shows, saves[-2:], self.source.letter_text())
        if not saves and any(e.get("widget") == "dr" for e in events):
            self.count_as("a letter back to the agent's version after an undo")
        if not standing:
            return
        # What the agent wrote before the save, that no box held, and that the save left out.
        boxed = {x for e in self.typed.values() for text in (e.get("was"), e.get("box")) for x in SENTENCE.findall((text or "").lower())}
        # What a version held back brought is no save's to name: its own record has it.
        so_far = set()
        for e in events:
            if e["kind"] == "activation":
                now = {*SENTENCE.findall(self.revision(e["activation"]).lower())}
                if e.get("kept", {}).get("dr"):
                    boxed |= now - so_far
                so_far |= now
        told = json.dumps([e["detail"].get("unmerged") for e in events if e.get("widget") == "dr" and e.get("verb") == "edit"]).lower()
        written = [e for e in events[: at[standing["id"]]] if e["kind"] == "activation"]
        before = {*SENTENCE.findall(self.revision(written[-1]["activation"]).lower())} if written else set()
        left = {x for x in SENTENCE.findall(self.source.letter_text().lower()) if x in before and x not in want.lower() and x not in boxed}
        if left:
            untold = {x for x in left if x not in told}
            self.count_as("what the agent changed in a letter left out of a save, and named in it")
            if untold:
                raise Stop("what the agent changed in a letter is left out of a save, and it isn't told", sorted(untold), standing, self.source.letter_text())

    def places(self):
        found: dict[str, list] = {}
        standing = [e for e in self.standing() if e.get("author") == "user" and e["kind"] != "undo"]
        # Of a letter and a form only what stands last is what the agent works from, unless
        # the agent has written the thing anew since.
        last = {e["widget"]: e["id"] for e in standing if e.get("widget") in ("dr", "pg") and e["widget"] not in self.rewritten}
        for e in standing:
            if last.get(e.get("widget"), e["id"]) == e["id"]:
                for w in set(words_in([e.get("text"), e.get("detail")])):
                    found.setdefault(w, []).append(e["kind"] if e["kind"] != "action" else f"{e['widget']} {e['verb']}")
        for key, text in self.drafts().items():
            for w in set(words_in(text)):
                found.setdefault(w, []).append("draft " + key.split(":")[0])
        for d in self.devices:
            for place, text in d.js("mx.boxes()"):
                for w in set(words_in(text)):
                    found.setdefault(w, []).append(f"box {place} on {d.name}")
            # The file's editor keeps its unsaved words with the tab (lf-file-editor.ts).
            for w in set(words_in(d.js("JSON.stringify(Object.values(sessionStorage))"))):
                if self.typed.get(w, {}).get("place") == "file":
                    found.setdefault(w, []).append(f"kept by the tab on {d.name}")
        file = self.leaf.root / "notes.md"
        if file.exists():
            for w in set(words_in(file.read_text())):
                found.setdefault(w, []).append("file")
        return found

    def check_answers(self):
        """The pages show the same answers, and those the person gave."""
        for d in self.devices:
            # A page that says it turned an answer down has told the person to give it again.
            if any("The agent has rewritten this" in x for x in [*self.notices, *d.js("mx.said")]):
                self.count_as("an answer refused aloud, as the agent restated its question")
                self.expect = {k: v for k, v in self.expect.items() if v["device"] != d.name}
        wrong = None
        for look in range(26):
            states = [d.state() for d in self.devices]
            wrong = self.answers_wrong(states)
            if not wrong:
                return
            if look == 16:
                # What only loading the page again shows isn't lost, though it is counted.
                self.count_as("a page that showed old answers until it was loaded again")
                self.say("loaded again, as it shows", wrong)
                for d in self.devices:
                    d.goto()
            self.pump(250)
        # Loading again may have cleared what was owed, as each known find does.
        while wrong:
            if self.form_asleep and wrong[0] == "an answer lost" and wrong[1] in ("fields", "used"):
                wrong[4]["trouble"] = known.SLEPT
            known.stop(self, True, *wrong)
            self.expect.pop(wrong[1:3], None)
            wrong = self.answers_wrong(states) if wrong[0] != "the devices show different answers" else None

    def answers_wrong(self, states):
        for (name, key), owed in self.expect.items():
            for d, state in zip(self.devices, states):
                now = state[name] if key is None else state[name].get(key, "gone")
                if now != owed["value"] and now != "gone":
                    rule = "an answer lost"
                    if owed["times"] == 2:
                        heard = any(e.get("widget") == owed["thing"] or e["kind"] == "undo" for e in self.events()[owed["since"] :])
                        rule = "one double press counted as two" if heard else "a double press that records nothing"
                    return rule, name, key, "owed", owed, "but", d.name, "shows", now, self.last_acts(owed["thing"])
        for name in SLICES:
            if any(state[name] != states[0][name] for state in states):
                differ = {d.name: state[name] for d, state in zip(self.devices, states)}
                return "the devices show different answers", name, differ
        return None

    def last_acts(self, thing):
        return [{k: e.get(k) for k in ("kind", "widget", "verb", "detail", "undoes")} for e in self.events() if e.get("widget") == thing or e["kind"] == "undo"][-4:]

    # The agent

    def hear(self):
        """Take what the waiting agent was handed, once it is, and wait again."""
        if not self.waiter.ended:
            return False
        ran, self.waiter = self.waiter, None
        said = None
        with suppress(json.JSONDecodeError):
            said = json.loads(ran.out)
        if ran.code or not said:
            # The server went as it waited: an agent that is told so waits again.
            self.count_as("a wait that ended with the server")
            self.say("the agent's wait ended", repr(ran)[-300:])
        else:
            text = ""
            while "part" in said:
                text += said["text"]
                if not said["next"]:
                    said = json.loads(text)
                    break
                said = json.loads(self.leaf.run(*said["next"].split()[1:]).out)
            ack = self.leaf.run("delivery", "ack", said["id"])
            by_id = {e["id"]: e for e in self.events()}
            carried = [e for batch in said["batches"] for e in batch["events"] if e.get("author") == "user"]
            self.say("the agent hears", [(e["kind"], e["id"]) for e in carried])
            if ack.code == 0:
                self.heard.update({e["id"] for e in carried})
            for e in carried:
                told, log = json.dumps(e), by_id.get(e["id"])
                known.stop(self, log is None, "the agent hears what isn't in the log", e)
                if e["kind"] in ("comment", "reply") and not any(x["kind"] == "edit" and x.get("message") == e["id"] for x in by_id.values()):
                    known.stop(self, set(words_in(log["text"])) - {*words_in(told)}, "the agent hears other words than were sent", e, log)
                known.stop(self, self.heard[e["id"]] > 1 and e["kind"] in ("comment", "reply"), "the agent is told twice", e, self.heard[e["id"]])
        self.waiter = self.leaf.begin("wait", self.leaf.page)
        return True

    def due(self):
        events = self.events()
        gone = {e["undoes"] for e in events if e["kind"] == "undo"}
        # An undone act the agent never heard of has nothing to say, and neither has its undo.
        held = {x for e in events for x in (e.get("kept") or {}).values()}
        quiet = {e["id"] for e in events if e["kind"] == "undo" and not self.heard[e["undoes"]] and e["undoes"] not in held} | gone
        quiet |= {e["id"] for e in events if e["kind"] == "edit" and e.get("message") in gone}
        known = self.told()
        # A save held back for reaches the agent, unless it has since been told of a later one.
        later = max((n for n, e in enumerate(events) if e.get("widget") == "dr" and e["id"] in known and e["id"] not in gone), default=-1)
        owed = lambda n, e: e.get("attention") or e["id"] in held and e["id"] not in known and n > later
        return [e for n, e in enumerate(events) if e.get("author") == "user" and owed(n, e) and not self.heard[e["id"]] and e["id"] not in quiet]

    def check_heard(self):
        """An agent that waits is woken for all it hasn't heard."""
        until = time.monotonic() + 30
        while self.due():
            if not self.hear():
                self.pump(150)
            if time.monotonic() > until:
                known.stop(self, True, "the agent is never told", self.due(), repr(self.waiter))
                return
