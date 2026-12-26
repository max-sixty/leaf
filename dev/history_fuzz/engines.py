"""A person at a computer in Firefox or Safari's engine: Leaf's keys and Tab, words
selected in every way and place, things dropped and pasted, the browser's own undo beside
Leaf's, versions round what they read, and tabs that go.

    python dev/history_fuzz/engines.py --seed 220000000 --seconds 600 --jobs 4 --out DIR
    python dev/history_fuzz/engines.py --replay FILE [--shrink 120] [--times 3]

It plays `hurried.py`'s steps too, on the same page, in any order among its own."""

import json
import random
import sys
import time
from contextlib import suppress
from pathlib import Path

from playwright.sync_api import Error

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import hurried
from engines_page import SPARE, Page
from hurried import KEPT, ONCE, SAYS, STILL, VIEW, Hurried, words_in
from rules import hold, note
from shortest import PNG

EARLY = "typing-that-starts-as-focus-moves-is-kept"
QUOTES = "a-comment-is-on-the-words-selected"
OUT = "escape-leads-back-to-the-page"
TABS = "tab-goes-on-and-back"
SHOWN = "what-tab-lands-on-is-in-view"
NATIVE = "the-browsers-undo-takes-back-the-typing"
FOCUS = "focus-stays-as-a-version-arrives"
AGENT = "the-agent-hears-each-act-once"
LEAFUNDO = "undo-takes-back-an-act-only-where-the-box-has-none"

KEYS = (
    "t t Shift+T q q Shift+Q h Shift+H o . / ? g g s w l v p n Shift+N r e y j k 1 2 3 "
    "Tab Tab Tab Shift+Tab Shift+Tab ArrowDown ArrowDown ArrowUp ArrowLeft ArrowRight Home End "
    "Enter Enter Space Escape Escape Escape c c i"
).split()


def flat(text):
    return "".join((text or "").split())


class Engines(Hurried):
    def __init__(self, *args):
        super().__init__(*args)
        self.source = Page()
        self.heard: dict[str, int] = {}
        self.busy: set[str] = set()

    def context(self):
        context = super().context()
        context.add_init_script(f"({(HERE / 'engines.js').read_text()})()")
        return context

    def sign(self, e):
        try:
            return super().sign(e)
        except KeyError:
            return (e["kind"], e.get("target") or e.get("event") or e["id"])

    # Bits

    def spare_at(self, p):
        left = [q for q in SPARE if q not in self.busy]
        return p.of(left) if left else None

    def field(self, tab):
        return tab.js("fe.focus()")

    def seat(self, tab, at, spot=0.5):
        """Scroll a thing to somewhere in the window, as the person does."""
        tab.wheel()
        tab.js("([at, f]) => { const b = document.querySelector(at).getBoundingClientRect(); window.scrollBy({ top: b.top - innerHeight * f, behavior: 'instant' }); }", [at, spot])
        self.pump(80)

    def open_box(self, tab, p, kind):
        """A box to write in, opened by a press or a key. Returns what it holds, or None."""
        if kind == "comment":
            q = self.spare_at(p)
            if not q:
                return None
            self.busy.add(q)
            tab.quiet()
            self.seat(tab, f"#{q}", 0.4)
            self.mark(tab, p, f"#{q}", "double")
            tab.key("c")
        elif kind == "own":
            tab.quiet()
            tab.press(f"#{p.of(['opt', 'how', 'optm'])} .lf-options-write leaf-text", (110, 10))
        elif kind == "reply":
            found = self.threads()
            if not found or not self.into_thread(tab, p.of(found)):
                return None
            if tab.view()["writing"] != "reply":
                tab.key("c")
        elif kind == "letter":
            tab.quiet()
            tab.show("#dr")
            tab.page.locator("#dr").hover(position={"x": 30, "y": 12}, timeout=5000)
            self.pump(80)
            if tab.js("fz.page()")["editor"] is None:
                tab.hit(tab.page.locator('#dr [data-lf-draft-action="edit"]'))
            else:
                tab.press("#dr leaf-text", (30, 12))
        return kind

    KINDS = {"comment": "box", "own": "own", "reply": "reply", "letter": "letter"}

    def in_box(self, tab, p, kinds=("comment", "own", "own", "reply", "letter")):
        kind = p.of(kinds)
        if kind == "letter" and self.open_letter:
            kind = "own"
        if not self.open_box(tab, p, kind):
            kind = "own"
            self.open_box(tab, p, kind)
        for _ in range(30):
            view = tab.view()
            if view["writing"] == self.KINDS[kind]:
                self.really[f"wrote in {kind}"] += 1
                return kind, view["text"] or ""
            self.pump(40)
        if kind == "letter":
            # Its last save is still on its way, and Edit waits for it.
            self.really["a letter's Edit still waits"] += 1
            return None, ""
        hold(False, "driver:a-box-opens", [kind, view, self.log[-6:]])

    def hold_words(self, text, kind):
        """The words a box holds now are to be found somewhere from now on."""
        for word in words_in(text):
            self.typed[word] = kind

    def mark(self, tab, p, at, how):
        """Select words of an element with the mouse or the keyboard. Says what is selected."""
        n = max(1, tab.js("(at) => fe.count(at)", at))
        i = p.below(n)
        a = tab.js("(a) => fe.word(a)", [at, i])
        hold(a, "driver:a-word-stands", [at, i])
        if not 40 < a[1] < tab.page.viewport_size["height"] - 130:
            self.seat(tab, at, 0.35)
            a = tab.js("(a) => fe.word(a)", [at, i])
        mouse = tab.page.mouse
        self.pump(max(0, 600 - (time.monotonic() - tab.tapped[2]) * 1000))
        x, y = a[0] + min(4, (a[2] - a[0]) / 2), (a[1] + a[4]) / 2
        if how == "double":
            mouse.dblclick(x, y)
        elif how == "triple":
            mouse.click(x, y, click_count=3)
        elif how == "keys":
            mouse.dblclick(x, y)
            for _ in range(1 + p.below(4)):
                tab.key(p.of(["Control+Shift+ArrowRight", "Shift+ArrowRight", "Shift+ArrowDown"]))
        else:
            b = tab.js("(a) => fe.word(a)", [at, min(n - 1, i + p.of([0, 1, 2, 5, 9]))])
            mouse.move(a[0] + 0.5, y)
            mouse.down()
            mouse.move((a[0] + b[2]) / 2, (y + (b[5] + b[3]) / 2) / 2, steps=3)
            mouse.move(b[2] - 0.5, (b[5] + b[3]) / 2, steps=4)
            mouse.up()
        tab.tapped = (x, y, time.monotonic())
        return tab.js("fe.chosen()")

    def meanwhile(self, p, near=None):
        """A version above, at or below a paragraph."""
        q = near if near in SPARE else p.of(SPARE)
        where = p.of(["above", "above", "at", "below"])
        source = self.source.copy()
        said = source.place(p, q, where)
        self.save(source, f"{where}: {said}")
        self.really[f"a version {where}"] += 1
        return where

    def shows_live(self, tab, patience=12):
        """Wait for the tab to show the version just saved."""
        until = time.monotonic() + patience
        while time.monotonic() < until:
            with suppress(Error):
                state = tab.page.request.get(self.w.url.partition("?")[0] + "api/state").json()
                if self.published(state) and tab.js("fz.page().revision") == (state.get("active") or {}).get("revision"):
                    return True
            self.pump(60)
        return False

    def published(self, state):
        """Whether the server has the file as it was last saved."""
        # The newest words of the page, somewhere in the version it serves.
        return (state.get("active") or {}).get("revision", 0) >= self.versions + 1 or time.monotonic() - self.saved_at > 2.5

    saved_at = 0.0

    def save(self, source, what):
        super().save(source, what)
        self.saved_at = time.monotonic()

    def undos(self):
        return len([e for e in self.read_log() if e["kind"] == "undo" and e["author"] == "user"])

    # Its steps

    def step_early(self, p):
        """Typing that starts with the press that opens a box, or as a version comes."""
        self.start_round("early")
        tab = self.tabs[0]
        kind = p.of(["comment", "comment", "own", "reply", "reply", "letter", "edit"])
        if kind == "letter" and self.open_letter:
            kind = "own"
        coming = p.of(["", "", "before", "during"])
        gap = p.of([0, 0, 0, 5, 20, 60])
        if kind == "edit":
            found = self.threads()
            if not found or not self.into_thread(tab, p.of(found)):
                return self.check()
            message = tab.page.locator("#lf-margin-preview .lf-msg:visible, .lf-fp-view .lf-msg:visible").first
            if coming == "before":
                self.meanwhile(p)
            message.locator(".lf-msg-text").first.dblclick(timeout=5000)
        else:
            if coming == "before":
                self.meanwhile(p)
                self.pump(p.of([0, 40, 120, 250]))
            if not self.open_box(tab, p, kind):
                kind = "own"
                self.open_box(tab, p, kind)
        words = self.fresh("Soon")
        self.pump(gap)
        if coming == "during":
            tab.type(words[:3])
            self.meanwhile(p)
            tab.type(words[3:])
        else:
            tab.type(words)
        self.pump(700)
        view = tab.view()
        self.say(f"typed at once in {kind}, after {gap} ms", coming, repr(view["text"]), view["writing"])
        self.really[f"typed at once in {kind}"] += 1
        got = view["text"] or ""
        if kind == "letter" and view["writing"] != "letter":
            self.really["a letter's Edit still waits"] += 1
            return self.check(log=False)
        note(self.noted, words in got, EARLY, [kind, words, "gap", gap, coming, view, self.log[-8:]])
        self.hold_words(got, kind)
        self.ends(tab, p)

    def ends(self, tab, p):
        """The box is sent, put down, or left by a press elsewhere."""
        view = tab.view()
        how = p.of(["send", "send", "escape", "press", "stay", "tab"])
        self.say("ends by", how, view["writing"])
        if how == "send" and view["writing"]:
            tab.key("Control+s" if view["writing"] == "letter" else "Control+Enter")
        elif how == "escape":
            tab.key("Escape")
        elif how == "press":
            tab.page.mouse.click(6, 300)
        elif how == "tab":
            tab.key(p.of(["Tab", "Shift+Tab"]))
        self.pump(p.of([0, 100, 500]))
        self.open_letter = None
        self.check(log=False)
        self.once()

    def once(self):
        """No words were sent twice, wherever they went."""
        sent: dict = {}
        for e in self.mine():
            if e["kind"] in ("comment", "reply") or e["kind"] == "action" and e.get("verb") == "choose" and e["widget"] == "opt":
                key = (e["kind"], e.get("text") or json.dumps(e.get("detail")))
                if e["kind"] != "action":
                    sent.setdefault(key, []).append(e["id"])
        gone = {e["undoes"] for e in self.events if e["kind"] == "undo"}
        twice = {k: v for k, v in sent.items() if len([i for i in v if i not in gone]) > 1}
        hold(not twice, ONCE, ["sent twice", [[k, v] for k, v in twice.items()], self.log[-10:]])

    PLACES = ("q", "q", "q", "across", "across", "#tb", "#tb", "#cd", "#cd", "#dr .lf-draft-body", "#rows table", "#h", "#oa", "#k1", "#g-how h2")

    def step_select(self, p):
        """Words selected somewhere, and commented on as versions come."""
        self.start_round("select")
        tab = self.tabs[0]
        tab.quiet()
        place = p.of(self.PLACES)
        how = p.of(["drag", "drag", "drag", "double", "triple", "keys", "keys"])
        near = None
        if place in ("q", "across"):
            near = self.spare_at(p)
            if not near:
                return self.check()
            self.busy.add(near)
        before = len(self.mine())
        if place == "across":
            # From one paragraph on into the next thing, or further.
            how = "across"
            self.seat(tab, f"#{near}", 0.3)
            order = tab.js("(a) => { const e = document.querySelector(a); let n = e; for (let i = 0; i < 2 && n.nextElementSibling?.matches('p,table'); i++) n = n.nextElementSibling; return [...e.parentNode.children].indexOf(n); }", f"#{near}")
            to = f"main > :nth-child({order + 1})"
            a = tab.js("(a) => fe.word(a)", [f"#{near}", p.below(8)])
            b = tab.js("(a) => fe.word(a)", [to, p.below(8)])
            if not a or not b or b[3] > tab.page.viewport_size["height"] - 90:
                return self.check()
            mouse = tab.page.mouse
            mouse.move(a[0] + 0.5, (a[1] + a[4]) / 2)
            mouse.down()
            mouse.move(b[0], (b[1] + b[3]) / 2, steps=5)
            mouse.move(b[2] - 0.5, (b[5] + b[3]) / 2, steps=2)
            mouse.up()
            tab.tapped = (b[2], b[3], time.monotonic())
            chose = tab.js("fe.chosen()")
        else:
            at = f"#{near}" if near else place
            self.seat(tab, at, 0.35)
            chose = self.mark(tab, p, at, how)
        self.pump(p.of([0, 0, 60, 250]))
        after = len(self.mine())
        note(self.noted, after == before, ONCE, ["selecting words did something", place, how, [self.sign(e) for e in self.events[-2:]]])
        self.say("selected in", place, how, repr(chose[:70]))
        self.really[f"selected in {'a paragraph' if place == 'q' else place} by {how}"] += 1
        if not flat(chose):
            self.really["nothing was selected"] += 1
            return self.check(log=False)
        if p.chance(35):
            self.meanwhile(p, near)
            self.pump(p.of([0, 60, 150, 300, 900]))
            still = tab.js("fe.chosen()")
            note(self.noted, flat(still) == flat(chose), "a-selection-stays-as-a-version-arrives", [place, how, chose, "then", still, self.log[-5:]])
        tab.key("c")
        words = self.fresh("Noted")
        slow = p.chance(50)
        if slow:
            for _ in range(25):
                if tab.view()["writing"] == "box":
                    break
                self.pump(40)
        tab.type(words[:4])
        if p.chance(45):
            self.meanwhile(p, near)
        tab.type(words[4:])
        self.pump(500)
        view = tab.view()
        note(self.noted, view["writing"] == "box" and words in (view["text"] or ""), KEPT if slow else EARLY, [place, how, repr(chose), words, view, self.log[-6:]])
        if view["writing"] != "box":
            return self.check(log=False)
        self.hold_words(view["text"], "comment")
        self.see(tab, "commenting on a selection")
        if p.chance(20):
            return self.ends(tab, p)
        tab.key(p.of(["Enter", "Control+Enter"]))
        for _ in range(100):
            if len(self.mine()) > before:
                break
            self.pump(50)
        came = [e for e in self.mine()[before:]]
        hold(len(came) == 1 and came[0]["kind"] == "comment", ONCE, ["one comment", [self.sign(e) for e in came], self.log[-8:]])
        quote = (came[0].get("anchor") or {}).get("quote")
        note(self.noted, flat(quote) == flat(chose), QUOTES, [place, how, "selected", chose, "the event says", came[0].get("anchor"), self.log[-8:]])
        self.check(log=False)
        self.once()

    def see(self, tab, when):
        """The box being typed in is in the window."""
        at = self.field(tab)
        if at["text"] is None:
            return
        left, top, right, bottom = at["rect"]
        wide, high = at["window"]
        note(self.noted, bottom > 12 and top < high - 12 and right > 12 and left < wide - 12, VIEW, [when, at, self.log[-6:]])

    def step_native(self, p):
        """The browser's own undo and redo in a box, and Leaf's beside it."""
        self.start_round("native")
        tab = self.tabs[0]
        if p.chance(50):
            self.act_pick(tab, p)  # Something for Leaf's undo to take back.
            self.settle()
        undos = self.undos()
        kind, held = self.in_box(tab, p)
        if not kind:
            return self.check(log=False)
        tab.key("Control+End")
        text = held
        for _ in range(1 + p.below(3)):
            words = self.fresh(" Said" if text else "Said")
            tab.type(words)
            text += words
            self.pump(p.of([0, 0, 200, 700]))
        got = tab.view()["text"]
        hold(got == text, KEPT, ["typed", text, "holds", got, self.log[-6:]])
        presses = 1 + p.below(5)
        states = [got]
        for _ in range(presses):
            tab.key("Control+z")
            self.pump(p.of([0, 30, 120]))
            now = tab.view()
            if now["writing"] != self.KINDS[kind]:
                break
            states.append(now["text"])
            if p.chance(12):
                self.meanwhile(p)
        self.say("typed", repr(text), "then undid to", states[1:])
        self.pump(100)
        took = self.undos() - undos
        inside = [s for s in states if s is not None]
        note(self.noted, all(a.startswith(b) for a, b in zip(inside, inside[1:])), NATIVE, ["each takes off the end", states, self.log[-5:]])
        note(self.noted, len(states) < 2 or states[1] != got or not got, NATIVE, ["the first press took nothing", states, self.log[-5:]])
        if took:
            self.really["Leaf's undo answered in a box"] += 1
            # It answers there only once the box has nothing of its own to take back.
            note(self.noted, inside[-1].strip() == held.strip() or len(states) > 2, LEAFUNDO, [kind, held, states, took, self.log[-6:]])
        else:
            redo = p.of(["Control+Shift+z", "Control+y"])
            if tab.view()["writing"] == self.KINDS[kind]:
                for _ in range(presses + 1):
                    tab.key(redo)
                    self.pump(p.of([0, 30]))
                back = tab.view()["text"]
                self.really[f"redid by {redo}"] += 1
                note(self.noted, back == got, NATIVE, ["redo brings the words back", redo, got, back, states, self.log[-5:]])
        for w in words_in(text):
            self.typed.pop(w, None)
        self.hold_words(tab.view()["text"] if tab.view()["writing"] == self.KINDS[kind] else "", kind)
        self.pump(300)
        self.ends(tab, p)

    def step_paste(self, p):
        """Words pasted or dropped into a box, files too, and taken back by the browser."""
        self.start_round("paste")
        tab = self.tabs[0]
        tab.quiet()
        how = p.of(["clipboard", "clipboard", "cut", "drag", "drag", "drop words", "paste picture", "paste picture", "drop picture"])
        copied = ""
        if how == "clipboard":
            at = p.of(["#q0", "#tb", "#cd"])
            self.seat(tab, at, 0.35)
            copied = self.mark(tab, p, at, p.of(["double", "drag", "triple"]))
            tab.key("Control+c")
            self.pump(60)
        kind, held = self.in_box(tab, p, ("comment", "own", "reply", "letter") if how != "drag" else ("own",))
        if not kind:
            return self.check(log=False)
        tab.key("Control+End")
        words = self.fresh(" Put" if held else "Put")
        tab.type(words)
        text = held + words
        self.pump(p.of([0, 200]))
        self.really[f"gave by {how}"] += 1
        if how == "clipboard":
            tab.key("Control+v")
            self.pump(150)
            got = tab.view()["text"] or ""
            if flat(copied):
                note(self.noted, got.startswith(text) and flat(copied) in flat(got), KEPT, ["pasted", copied, "after", text, "holds", got, self.log[-5:]])
        elif how == "cut":
            tab.key("Control+a", "Control+x")
            self.pump(80)
            left = tab.view()["text"]
            note(self.noted, not left, KEPT, ["cut leaves", left])
            tab.key("Control+v")
            self.pump(120)
            got = tab.view()["text"] or ""
            note(self.noted, got.strip() == text.strip(), KEPT, ["cut and pasted", text, "holds", got, self.log[-5:]])
        elif how == "drag":
            got = self.drag_in(tab, p, text)
        elif how == "drop words":
            taken = tab.js("(a) => fe.give(a)", ["drop", " dropped here", ""])
            self.pump(150)
            got = tab.view()["text"] or ""
            self.really["a drop of words was taken"] += taken[-1]
            note(self.noted, flat(words) in flat(got.replace(" dropped here", "")), KEPT, ["dropped words", text, "holds", got, taken])
        else:
            given = "paste" if "paste" in how else "drop"
            taken = tab.js("(a) => fe.give(a)", [given, "", PNG])
            self.say(how, "taken", taken)
            self.pump(p.of([0, 50, 400]))
            got = tab.view()["text"] or ""
            note(self.noted, flat(words) in flat(got), KEPT, [how, text, "holds", got, self.log[-5:]])
            if given == "drop":
                self.really["a dropped picture was taken"] += bool(taken[-1] if isinstance(taken, list) else taken)
        if p.chance(50):
            tab.key("Control+z")
            self.pump(100)
            now = tab.view()["text"] or ""
            self.say("undid the", how, repr(got), "->", repr(now))
            self.really[f"undid what {how} gave"] += 1
            if how in ("clipboard", "drag") and now != got:
                note(self.noted, words.strip() in now, NATIVE, [how, "undo takes the typing with it", got, now])
            if "picture" in how:
                note(self.noted, words.strip() in now, KEPT, [how, "undo took the words", got, now])
            if p.chance(50):
                tab.key("Control+Shift+z")
                self.pump(80)
        now = tab.view()
        for w in words_in(text + got):
            self.typed.pop(w, None)
        if now["writing"]:
            self.hold_words(now["text"], kind)
        self.say("gave by", how, "and the box holds", repr(now["text"]))
        self.ends(tab, p)

    def drag_in(self, tab, p, text):
        """Words of the box dragged from its start to its end, or from the page into it."""
        page = tab.page
        rect = self.field(tab)["rect"]
        inside = p.chance(40)
        if inside:
            y = rect[1] + (rect[3] - rect[1]) / 2 if rect[3] - rect[1] < 60 else rect[1] + 14
            page.mouse.dblclick(rect[0] + 22, y)
            x0, y0 = rect[0] + 22, y
        else:
            q = self.spare_at(p) or "q0"
            at = "#" + q
            # A paragraph in the window beside the box, if one is.
            spot = tab.js("""(high) => { for (const e of document.querySelectorAll('main > p[id]')) { const b = e.getBoundingClientRect(); if (b.top > 70 && b.bottom < high - 140) return '#' + e.id; } return null; }""", tab.page.viewport_size["height"])
            if not spot:
                self.really["nothing to drag from"] += 1
                return text
            w = tab.js("(a) => fe.word(a)", [spot, p.below(5)])
            x0, y0 = (w[0] + w[2]) / 2, (w[1] + w[4]) / 2
            page.mouse.dblclick(x0, y0)
        picked = tab.js("fe.chosen()")
        self.pump(620)
        rect = tab.js("(at) => fz.box(at)", "leaf-text:focus") if inside else None
        box = tab.js("""(w) => { for (const e of document.querySelectorAll('.lf-options-write leaf-text')) if (e.value.includes(w)) { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height, innerHeight]; } return null; }""", words_in(text)[-1])
        hold(box, KEPT, ["the box holds its words before a drag", text, tab.view(), self.log[-6:]])
        if not 0 < box[1] < box[4] - 110:
            self.really["the box was out of the window for a drag"] += 1
            return text
        page.mouse.move(x0, y0)
        page.mouse.down()
        page.mouse.move(x0 + 9, y0 + 4, steps=3)
        x1, y1 = box[0] + min(box[2] - 60, 240), box[1] + box[3] / 2
        page.mouse.move(x1, y1, steps=6)
        page.mouse.move(x1 + 2, y1)
        page.mouse.up()
        tab.tapped = (x1, y1, time.monotonic())
        self.pump(250)
        got = tab.js("""(w) => [...document.querySelectorAll('leaf-text')].map((e) => e.value).filter((v) => v.includes(w))""", words_in(text)[-1])
        self.say("dragged", repr(picked), "from inside" if inside else "from the page", "holds", got)
        self.really["a drag changed the box"] += got != [text]
        note(self.noted, all(w in " ".join(got) for w in words_in(text)), KEPT, ["a drag lost words", text, got, self.log[-6:]])
        if not tab.view()["writing"]:
            tab.press("#" + next(g for g in ("opt", "how", "optm") if words_in(text)[-1] in tab.js("fz.page()")["fields"][g]) + " .lf-options-write leaf-text", (110, 10))
            self.pump(80)
        return " ".join(got)

    def step_place(self, p):
        """A version above, at or below, with the person reading or writing somewhere."""
        self.start_round("place")
        tab = self.tabs[0]
        where = p.of(["reading", "reading", "comment", "own", "reply", "letter", "note", "control", "selection"])
        near = p.of(SPARE)
        kind, text = None, ""
        tab.quiet()
        if where == "reading":
            self.seat(tab, f"#{near}", p.of([-0.05, 0, 0.1, 0.4, 0.7]))
        elif where == "selection":
            self.seat(tab, f"#{near}", 0.35)
            self.mark(tab, p, f"#{near}", "drag")
        elif where == "control":
            at = p.of(["#bt", "#ln", "#su", "#r1 [data-lf-answer] [role=radio]", "#optm .lf-done", "#nt", "#ha"])
            self.seat(tab, at, p.of([0.2, 0.5, 0.7]))
            tab.js("(at) => document.querySelector(at).focus({ preventScroll: true })", at)
        elif where == "note":
            tab.press("#nt", (20, 8))
            text = "Aside"
            tab.type(text)
        else:
            kind, held = self.in_box(tab, p, (where,))
            if not kind:
                return self.check(log=False)
            tab.key("Control+End")
            words = self.fresh(" Kept" if held else "Kept")
            tab.type(words)
            text = held + words
            if p.chance(40):
                tab.key("ArrowLeft", "ArrowLeft")
            if p.chance(30):
                # Scrolled on from the box, still in it.
                tab.page.mouse.move(8, 300)
                tab.page.mouse.wheel(0, p.of([-120, 90, 160]))
                self.pump(400)
        self.pump(p.of([150, 500, 900]))
        was, tops = self.field(tab), tab.js("fe.tops()")
        high = was["window"][1]
        for _ in range(p.of([1, 1, 1, 2, 3])):
            self.meanwhile(p, near)
            self.pump(p.of([0, 40, 300]))
        shown = self.shows_live(tab)
        self.pump(350)
        now, then = self.field(tab), tab.js("fe.tops()")
        self.really[f"a version came while in {where}"] += 1
        self.say("a version came while in", where, "" if shown else "and waits", was["rect"], "->", now["rect"], "scroll", was["scroll"], now["scroll"])
        if not was["body"]:
            note(self.noted, now["name"] == was["name"], FOCUS, [where, was, now, self.log[-6:]])
            note(self.noted, now["text"] == was["text"] and now["caret"] == was["caret"], KEPT, [where, was, now, self.log[-6:]])
            seen = was["rect"][3] > 0 and was["rect"][1] < high
            room = 60 < now["scroll"]
            if seen and room:
                note(self.noted, abs(now["rect"][1] - was["rect"][1]) <= 4 or abs(now["rect"][3] - was["rect"][3]) <= 4, STILL, ["what has the focus moved", where, was, now, self.log[-6:]])
            if seen and now["text"] is not None:
                self.see(tab, "a version came")
        else:
            moved = {n: round(then[n][0] - t[0], 1) for n, t in tops.items() if n in then and t[1] > 0 and t[0] < high - 120}
            end = tab.js("document.documentElement.scrollHeight - innerHeight - scrollY")
            if moved and was["scroll"] > 60 and now["scroll"] > 0 and end > 5:
                note(self.noted, min(abs(m) for m in moved.values()) <= 3, STILL, [where, moved, was["scroll"], now["scroll"], self.log[-6:]])
        if text:
            more = "more" if where == "note" else self.fresh(" And")
            tab.type(more)
            self.pump(150)
            view = self.field(tab)
            at = (was["caret"] or [len(text)])[0]
            want = (was["text"] or "")[:at] + more + (was["text"] or "")[at:]
            note(self.noted, view["text"] == want, KEPT, ["typing on after a version", where, want, view, self.log[-6:]])
            if kind:
                self.hold_words(view["text"] or "", kind)
                return self.ends(tab, p)
        self.check(log=False)

    def step_tabs(self, p):
        """Tab on through the page's controls and Leaf's, and Shift+Tab back."""
        self.start_round("tabs")
        tab = self.tabs[0]
        tab.quiet()
        before = len(self.mine())
        start = p.of(["top", "top", "press", "thread", "control", "end"])
        if start == "press":
            self.seat(tab, "#" + p.of(SPARE), 0.4)
            tab.page.mouse.click(6, 330)
        elif start == "thread" and (found := self.threads()):
            self.into_thread(tab, p.of(found))
        elif start == "control":
            at = p.of(["#bt", "#ln", "#ha", "#r2 [data-lf-answer] [role=radio]", "#preset", "#k2 .lf-grip"])
            self.seat(tab, at, 0.5)
            tab.js("(at) => document.querySelector(at).focus()", at)
        elif start == "end":
            tab.js("scrollTo(0, document.documentElement.scrollHeight)")
            tab.page.mouse.click(6, 330)
        else:
            tab.js("scrollTo(0, 0)")
        on, back = 2 + p.below(p.of([6, 14, 30])), p.below(12)
        came_at = p.below(on * 3)
        gap = p.of([0, 30, 120])
        path = [self.field(tab)]
        self.really[f"tabbed from {start}"] += 1
        version = None
        for n in range(on):
            tab.key("Tab")
            self.pump(gap)
            path.append(self.field(tab))
            if n == came_at:
                self.pump(200)
                path[-1] = self.field(tab)
                version = n + 1
                self.meanwhile(p)
                self.shows_live(tab, 6)
                self.pump(250)
                now = self.field(tab)
                note(self.noted, now["name"] == path[-1]["name"], FOCUS, ["tabbing", path[-1], now, self.log[-4:]])
            if gap:
                self.lands(tab, "Tab", path)
        self.really["pressed Tab"] += on
        self.pump(150)
        names = [x["name"] for x in path]
        still = [n for n in range(1, len(names)) if names[n] == names[n - 1] and names[n] != "body"]
        note(self.noted, len(still) < 2, TABS, ["Tab goes nowhere", still, names[-8:], self.log[-4:]])
        self.say("tabbed from", start, names[-8:])
        ways = [names[-1]]
        for _ in range(min(back, on)):
            tab.key("Shift+Tab")
            self.pump(max(gap, 20))
            ways.append(self.field(tab)["name"])
        self.really["pressed Shift+Tab"] += min(back, on)
        want = names[::-1][: len(ways)]
        if version is None and "body" not in want[:-1]:
            note(self.noted, ways == want, TABS, ["Shift+Tab goes back another way", want, ways, self.log[-4:]])
        note(self.noted, len(self.mine()) == before, ONCE, ["Tab did something", [self.sign(e) for e in self.mine()[before:]]])
        self.unwind(tab)
        self.check(log=False)

    def lands(self, tab, how, path):
        at = self.field(tab)
        if at["body"]:
            return
        self.pump(80)
        for _ in range(8):
            left, top, right, bottom = at["rect"]
            wide, high = at["window"]
            if at["body"] or (right > left and bottom > top and bottom > 4 and top < high - 4 and right > 2 and left < wide - 2):
                return
            self.pump(100)
            at = self.field(tab)
        note(self.noted, False, SHOWN, [how, at, [x["name"] for x in path[-4:]], self.log[-4:]])

    def unwind(self, tab):
        """Escape closes a step at a time and ends on the page with nothing open."""
        seen = []
        for n in range(12):
            view, at = tab.view(), self.field(tab)
            now = [at["name"], view["threads"], view["search"], tab.js("fe.dialogs()")]
            if at["body"] and not view["threads"] and not view["search"]:
                self.really[f"Escape led out in {n}"] += 1
                return
            seen.append(now)
            tab.key("Escape")
            self.pump(140)
        note(self.noted, False, OUT, [seen[-4:], self.log[-6:]])
        tab.quiet()

    def step_keys(self, p):
        """Any of Leaf's keys, wherever the last one led, with words begun on the way."""
        self.start_round("keys")
        tab = self.tabs[0]
        if p.chance(50):
            tab.quiet()
        before = len(self.mine())
        pressed, acted = [], 0
        for _ in range(4 + p.below(14)):
            view = tab.view()
            if view["writing"] in self.KINDS.values() or view["writing"] == "edit":
                if p.chance(50):
                    words = self.fresh("Along") + " "
                    tab.type(words)
                    self.pump(60)
                    got = tab.view()
                    note(self.noted, words.strip() in (got["text"] or ""), KEPT, ["typed among keys", words, got, pressed[-6:]])
                    self.hold_words(got["text"] or "", view["writing"])
                    self.really["typed among keys"] += 1
                key = p.of(["Escape", "Escape", "Tab", "Shift+Tab", "Control+Enter", "ArrowUp", "ArrowLeft"])
            else:
                key = p.of(KEYS)
            if p.chance(6):
                self.meanwhile(p)
            pressed.append(key)
            tab.key(key)
            self.really[f"key {key}"] += 1
            self.pump(p.of([0, 0, 50, 200]))
        self.say("pressed", " ".join(pressed))
        self.pump(200)
        view = tab.view()
        if view["writing"] in self.KINDS.values() or view["writing"] == "edit":
            self.hold_words(view["text"] or "", view["writing"])
        self.unwind(tab)
        self.settle()
        came = self.mine()[before:]
        can = len([k for k in pressed if k in ("Enter", "Space", "Control+Enter", "r", "Shift+R", "1", "2", "3", "e", "Tab", "Escape")])
        self.say("came of it", [self.sign(e) for e in came])
        note(self.noted, len(came) <= can, ONCE, ["more acts than presses", [self.sign(e) for e in came], pressed])
        self.open_letter = None
        self.check(log=False)
        self.once()

    def step_quit(self, p):
        """A tab that goes the moment something is typed, picked or sent in it."""
        self.start_round("quit")
        tab = self.tabs[0]
        self.network(tab, p, ("pass", "pass", "pass", "slow", "hold", "offline", "deaf"))
        if p.chance(40):
            self.act(tab, p, but=("send", "letter"))
        kind, held = self.in_box(tab, p)
        if kind:
            tab.key("Control+End")
            words = self.fresh(" Last" if held else "Last")
            tab.type(words)
            text = tab.view()["text"]
            hold(text == held + words, KEPT, ["typed", held + words, "holds", text, self.log[-5:]])
            self.hold_words(text, kind)
            if p.chance(25) and kind != "letter":
                self.unsure_words = text
                tab.key("Control+Enter")
                self.say("sent", repr(text), "as the tab goes")
            elif kind == "letter":
                self.open_letter = {"sign": ("letter", text), "tab": tab, "text": text}
        self.pump(p.of([0, 0, 0, 10, 50, 200]))
        how = p.of(["reload", "close", "close at once", "close at once"])
        self.really[f"quit by {how}"] += 1
        self.quits(tab, p, how)

    def quits(self, tab, p, how):
        """`leave`, less what it holds of acts: the words, and the page against the log."""
        self.check_left = lambda *_: None
        try:
            self.leave(tab, p, how)
        finally:
            del self.check_left
        self.open_letter = None
        self.check(log=False)
        self.once()

    def step_hears(self, p):
        """The agent takes what the person did, and hears each act once."""
        self.start_round("hears")
        events = self.read_log()
        acked = max((e["through"] for e in events if e["kind"] == "ack"), default=0)
        gone = {e["undoes"] for e in events if e["kind"] == "undo"}
        due = [e for e in events if e["author"] == "user" and e.get("attention") and e["id"] not in self.heard and e["id"] not in gone]
        if not [e for e in due if e["seq"] > acked]:
            self.really["nothing for the agent"] += 1
            return
        said = self.run("wait", self.w.page).json
        text = ""
        while "part" in said:
            text += said["text"]
            if not said["next"]:
                said = json.loads(text)
                break
            said = self.run(*said["next"].split()[1:]).json
        carried = [e for batch in said["batches"] for e in batch["events"]]
        replaced = {i for batch in said["batches"] for i in batch.get("replaced", [])}
        self.run("delivery", "ack", said["id"])
        ids = [e["id"] for e in carried]
        hold(len(ids) == len(set(ids)), AGENT, ["one delivery holds an act twice", ids])
        again = [i for i in ids if i in self.heard]
        note(self.noted, not again, AGENT, ["heard again", again])
        missed = [self.sign(e) for e in due if e["id"] not in ids and e["id"] not in replaced]
        note(self.noted, not missed, AGENT, ["never heard", missed, ids, sorted(replaced)])
        for e in carried:
            logged = next(x for x in self.events if x["id"] == e["id"])
            if e["kind"] in ("comment", "reply"):
                note(self.noted, e.get("text") == logged["text"] or any(x["kind"] == "edit" and x["message"] == e["id"] and x["text"] == e.get("text") for x in self.events), AGENT, ["other words", e, logged])
        for i in [*ids, *replaced]:
            self.heard[i] = 1
        self.really["the agent heard"] += len(ids)
        self.check(log=False)

    def start(self):
        super().start()
        # Two threads to begin with, one of them with words of the agent's.
        tab = self.tabs[0]
        self.sync()
        for at in ("p1", "p4"):
            self.act_comment(tab, hurried.Pick([("p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8").index(at) - (at == "p4")]))
            self.settle()
        self.sync()


OWN = {"early": 16, "select": 24, "native": 14, "paste": 14, "place": 22, "tabs": 12, "keys": 18, "quit": 16, "hears": 8}
STEPS = OWN | {"undo": 7, "back": 4, "leave": 9, "race": 7, "devices": 2, "wander": 6, "form": 4, "settled": 3, "chatter": 3, "again": 3}


def generate(seed, engine, only=None):
    rng = random.Random(seed)
    steps = {k: v for k, v in STEPS.items() if not only or k in only}
    return {
        "seed": seed,
        "setup": {"player": "engines", "browser": engine, **hurried.window_of(seed, rng)},
        "steps": [
            [rng.choices(list(steps), list(steps.values()))[0], [rng.randrange(10**6) for _ in range(60)]]
            for _ in range(rng.randint(4, 9))
        ],
    }


hurried.Hurried = Engines
hurried.generate = generate
hurried.engine_of = lambda seed: ("firefox", "webkit")[(seed // 4) % 2]

if __name__ == "__main__":
    hurried.main()
