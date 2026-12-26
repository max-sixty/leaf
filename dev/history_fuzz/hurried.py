"""A person in a hurry: bursts of acts and undos before the server has answered, presses
as a version arrives, two devices on one question, tabs closed with things unsent, search
and Back with words waiting in a box, and a form whose script changes its fields.

    python dev/history_fuzz/hurried.py --seed 110000000 --seconds 600 --jobs 4 --out DIR
    python dev/history_fuzz/hurried.py --replay FILE [--shrink 120] [--times 3]

Each round begins from the log as it stands, plays a burst, lets everything land, and then
holds the log, the page and the boxes to what the person did. Every word typed has a
number of its own, so each is found again: in the log, in a box, or named as not sent.
A step is `[name, numbers]`, and plays the same whichever other steps are left out."""

import argparse
import json
import os
import random
import re
import shutil
import signal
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

import world
from hurried_page import Source
from reader import Pick
from rules import Fault, hold, note

KEPT = "typed-words-are-kept"
TWICE = "words-stand-in-one-place"
ONCE = "each-act-reaches-the-log-once"
SHOWS = "the-page-shows-what-the-log-says"
SAYS = "an-undo-says-what-it-took-back"
NAMED = "what-was-not-sent-is-named"
PRESS = "a-press-takes-what-it-was-on"
STILL = "the-page-being-read-stays-still"
VIEW = "a-box-being-typed-in-stays-in-view"
SETTLES = "the-page-settles"

HELPER = r"""() => {
  if (window.fz) return;
  const near = (e, at) => { for (; e; e = e.parentNode ?? e.host) if (e.matches?.(at)) return e; return null; };
  const seen = (e) => e && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length > 0;
  const field = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return near(a, "leaf-text,input:not([type=radio]):not([type=checkbox]),textarea"); };
  const what = (e) => {
    const option = near(e, "lf-option");
    if (option) return option.hasAttribute("data-lf-gen") ? "own" : option.id;
    if (near(e, ".lf-done")) return "done";
    if (near(e, ".lf-table-done")) return "rowdone";
    if (near(e, "[data-lf-answer]")) return near(e, "tr").id;
    if (near(e, "lf-card")) return near(e, "lf-card").id;
    if (near(e, ".lf-resolve")) return "resolve";
    if (near(e, "#play input[type=radio],#play input[type=checkbox],#play label")) return "form";
    return near(e, "[id]")?.id ?? null;
  };
  window.fz = {
    said: [], pressed: [], moves: [],
    // Whether a send of the page's has yet to be answered.
    waits: () => { const t = JSON.parse(document.documentElement.getAttribute("data-lf-traffic") ?? "{}"); return Boolean(t.pending?.length || t.acked !== t.sends || t.received !== t.applied); },
    view: () => {
      const f = field(), a = document.activeElement, b = f?.getBoundingClientRect();
      return {
        revision: Number(document.querySelector('meta[name="lf-revision"]')?.content),
        writing: f ? (near(f, ".lf-anchored-comment-box") ? "box" : near(f, ".lf-msg-editor") ? "edit" : near(f, ".lf-options-write") ? "own"
          : near(f, "lf-playground") ? "form" : near(f, "lf-draft") ? "letter" : near(f, "[data-lf-thread]") || f.getAttribute("name") === "reply" ? "reply" : f.getAttribute("name") ?? "other") : null,
        text: f ? f.value : null, rect: b && [b.left, b.top, b.right, b.bottom].map(Math.round),
        focus: a?.cloneNode(false).outerHTML?.replace(/ (data-lf-key-scope|data-lf-attempt|data-tooltip-trigger)="[^"]*"/g, "").slice(0, 200),
        thread: near(a, "[data-lf-thread]")?.dataset.lfThread ?? null,
        threads: [...new Set([...document.querySelectorAll("#lf-margin-preview [data-lf-thread], .lf-fp-view [data-lf-thread]")].filter(seen).map((t) => t.dataset.lfThread))],
        search: seen(document.querySelector(".lf-page-search-box")), said: fz.said.slice(-14), window: [innerWidth, innerHeight], scroll: Math.round(scrollY), url: location.href.replace(/\?.*?(#|$)/, "$1").slice(-40),
      };
    },
    page: () => ({
      revision: Number(document.querySelector('meta[name="lf-revision"]')?.content),
      paras: Object.fromEntries([...document.querySelectorAll("main > p[id]")].map((p) => [p.id, p.textContent.trim()])),
      order: Object.fromEntries([...document.querySelectorAll("lf-options")].map((g) => [g.id, [...g.querySelectorAll(":scope > lf-option:not([data-lf-gen])")].map((o) => o.id)])),
      chosen: Object.fromEntries([...document.querySelectorAll("lf-options")].map((g) => [g.id, [...g.querySelectorAll(":scope > lf-option[selected]:not([data-lf-gen])")].map((o) => o.id).sort()])),
      own: Object.fromEntries([...document.querySelectorAll("lf-options")].map((g) => [g.id, [...g.querySelectorAll(":scope > lf-option[data-lf-gen] .lf-own-words")].map((o) => o.textContent.trim())])),
      fields: Object.fromEntries([...document.querySelectorAll("lf-options")].map((g) => [g.id, g.querySelector(".lf-options-write leaf-text")?.value ?? ""])),
      done: document.querySelector("#optm .lf-done")?.getAttribute("aria-pressed") === "true",
      letter: document.querySelector("#dr .lf-draft-body")?.dataset.lfSourceWords ?? null,
      editor: document.querySelector("#dr leaf-text")?.value ?? null,
      form: Object.fromEntries([...document.querySelector("#play form").elements].filter((e) => e.name && (e.type !== "radio" || e.checked)).map((e) => [e.name, e.type === "checkbox" ? e.checked : e.value])),
      rows: Object.fromEntries([...document.querySelectorAll("#rows tbody tr[id]")].map((r) => [r.id, r.querySelector("[role=radio][aria-checked=true]")?.closest("[data-lf-answer]").dataset.lfAnswer ?? null])),
      rowdone: document.querySelector("#rows .lf-table-done")?.getAttribute("aria-pressed") === "true",
      cards: Object.fromEntries([...document.querySelectorAll("#bd lf-card")].map((c) => [c.id, c.closest("lf-column").id])),
      sent: document.querySelector("#play form button:not([type=button])")?.getAttribute("aria-pressed") === "true",
    }),
    select: (id) => {
      const p = document.getElementById(id), t = p.firstChild, r = document.createRange();
      const b = p.getBoundingClientRect();
      if (b.top < 60 || b.bottom > innerHeight - 140) p.scrollIntoView({ block: "center", behavior: "instant" });
      r.setStart(t, 0); r.setEnd(t, t.data.indexOf(" "));
      document.activeElement?.blur(); getSelection().removeAllRanges(); getSelection().addRange(r);
    },
    box: (at) => { const e = document.querySelector(at); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; },
    word: (id) => { const t = document.getElementById(id).firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, t.data.indexOf(" ")); const b = r.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; },
    away: (at) => { const b = document.querySelector(at)?.getBoundingClientRect(); return Boolean(b && (b.top < 60 || b.bottom > innerHeight - 140)); },
    show: (at) => { const e = document.querySelector(at), b = e.getBoundingClientRect(); if (b.top < 60 || b.bottom > innerHeight - 140) e.scrollIntoView({ block: "center", behavior: "instant" }); },
    clear: (x, y, at) => { let e = document.elementFromPoint(x, y), own = document.querySelector(at); own = own.closest('.lf-options-write') ?? own; for (; e; e = e.parentNode ?? e.host) if (e === own) return true; return false; },
    under: (x, y) => what(document.elementFromPoint(x, y)),
  };
  addEventListener("scroll", () => { fz.moves.push([Math.round(performance.now()), Math.round(scrollY)]); if (fz.moves.length > 12) fz.moves.shift(); }, true);
  addEventListener("pointerdown", (e) => fz.pressed.push(["down", what(e.composedPath()[0]), Math.round(performance.now())]), true);
  addEventListener("click", (e) => fz.pressed.push(["click", what(e.composedPath()[0]), Math.round(performance.now())]), true);
  const hear = () => { for (const live of document.querySelectorAll(".lf-live, [role=alert]")) { const said = live.textContent.trim(); if (said && fz.said.at(-1) !== said) fz.said.push(said); } };
  new MutationObserver(hear).observe(document, { subtree: true, childList: true, characterData: true });
}"""

QUIET = ("read", "seen")


def words_in(text):
    return re.findall(r"\bw\d+\b", text or "")


class Tab:
    """One window on the page: a tab of a device the person keeps open."""

    def __init__(self, h, name, context):
        self.h, self.name, self.context = h, name, context
        self.mode: Any = "pass"
        self.held: list = []
        self.faults: list[str] = []
        self.asked = self.answered = 0
        self.said: list[str] = []
        self.open()

    def open(self):
        self.page = page = self.context.new_page()
        page.on("pageerror", lambda e: self.faults.append(str(e)[:500]))
        page.route("**/api/event*", self.route)
        self.held, self.offline = [], False
        self.goto()

    def goto(self):
        for turn in range(5):
            try:
                self.page.goto(self.h.w.url)
                self.page.wait_for_function("document.body?.hasAttribute('data-lf-presented')", timeout=30000)
                return
            except Error:
                if turn == 4:
                    raise
                self.h.pump(300)

    def route(self, route):
        how = self.mode
        with suppress(Error):
            if how == "pass":
                route.continue_()
            elif how == "hold":
                self.held.append(route)
            elif how == "refuse":
                route.abort("connectionreset")
            elif how == "deaf":
                route.fetch()
                route.abort("connectionreset")
            else:  # slow
                self.held.append((time.monotonic() + how, route))

    def tick(self):
        """Let go of what a slow network has carried far enough."""
        for one in [x for x in self.held if isinstance(x, tuple) and x[0] <= time.monotonic()]:
            self.held.remove(one)
            with suppress(Error):
                one[1].continue_()

    def release(self, how="pass"):
        self.mode = how
        held, self.held = self.held, []
        for one in held:
            with suppress(Error):
                (one[1] if isinstance(one, tuple) else one).continue_()

    def js(self, script, *args):
        return self.page.evaluate(script, *args)

    def view(self):
        view = self.js("fz.view()")
        return view

    def key(self, *keys):
        for key in keys:
            self.page.keyboard.press(key)

    def type(self, words):
        self.page.keyboard.type(words)

    def wheel(self):
        """The person's own turn of the wheel, which a scroll by script isn't: Leaf's late
        landings give way to it (dom/user-intent.ts)."""
        self.page.mouse.wheel(0, 1)
        self.h.pump(30)

    def show(self, at):
        """Scroll there, as the person does, where it is out of sight."""
        if self.js("(at) => fz.away(at)", at):
            self.wheel()
            self.js("(at) => fz.show(at)", at)
            self.h.pump(40)

    def press(self, at, spot=(20, 12), clicks=1, meets=None):
        """A press where the thing stands now, without waiting for it to rest."""
        # What was just sent is still being brought into sight, faster than a hand could
        # scroll away from it.
        self.h.pump(max(0, 130 - (time.monotonic() - self.h.sent_at) * 1000))
        for turn in range(4):
            self.show(at)
            box = self.js("(at) => fz.box(at)", at)
            hold(box, "driver:a-control-stands", at)
            x = box[0] + min(spot[0], box[2] / 2) if spot else box[0] + box[2] / 2
            y = box[1] + min(spot[1], box[3] / 2) if spot else box[1] + box[3] / 2
            if self.js("([x, y, at]) => fz.clear(x, y, at)", [x, y, at]):
                break
            # A card or the panel lies over it, which the person first puts away.
            self.h.really["put a card away"] += 1
            self.quiet()
            if turn:
                self.js("(at) => document.querySelector(at).scrollIntoView({ block: 'center', behavior: 'instant' })", at)
                self.h.pump(150)
        else:
            # At the page's end Leaf's bar can lie over it for good: the keyboard reaches it.
            self.h.really["pressed by the keyboard, under Leaf's bar"] += 1
            self.h.say("pressed by the keyboard", at)
            self.js("(at) => document.querySelector(at).focus()", at)
            if "leaf-text" not in at and "name=words" not in at and "name=size" not in at:
                self.key("Space")
            return
        self.js("() => fz.moves.push([Math.round(performance.now()), 'press'])")
        before = len(self.js("fz.pressed"))
        self.tap(x, y, clicks)
        for _ in range(20 if meets else 0):
            came = [w for k, w, _ in self.js("fz.pressed")[before:] if k == "click"]
            if came:
                if came[0] != meets and os.environ.get("HISTORY_FUZZ_TRACE"):
                    print(*self.js("__tr"), sep="\n")
                hold(came[0] == meets, "driver:a-press-lands", [at, meets, came, self.js("fz.moves"), self.view(), self.h.log[-6:]])
                break
            self.h.pump(20)
        else:
            hold(not meets, "driver:a-press-clicks", [at, self.js("fz.pressed")[before:], self.js("fz.moves"), self.h.log[-6:]])

    def hit(self, button):
        """A press on a button that stands in a card, which scrolls nothing."""
        box = was = None
        for _ in range(20):
            box = button.bounding_box()
            if box and box == was:
                break
            was = box
            self.h.pump(40)
        hold(box, "driver:a-button-stands", self.h.log[-6:])
        self.tap(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

    tapped = (-99, -99, 0.0)

    def tap(self, x, y, clicks=1):
        # A second press at once on one spot of the glass is a double one, whatever has
        # scrolled under it since, and no hand scrolls that fast.
        wx, wy, at = self.tapped
        if abs(x - wx) < 40 and abs(y - wy) < 40:
            self.h.pump(max(0, 600 - (time.monotonic() - at) * 1000))
        self.tapped = (x, y, time.monotonic())
        if self.h.touch:
            for _ in range(clicks):
                self.page.touchscreen.tap(x, y)
        else:
            self.page.mouse.click(x, y, click_count=clicks)

    def quiet(self):
        """Back to the page, a layer at a time."""
        for _ in range(7):
            view = self.view()
            if not view["writing"] and not view["threads"] and not view["search"] and view["focus"].startswith("<body"):
                break
            self.key("Escape")
            self.h.pump(40)
        self.js("document.activeElement?.blur()")


class Hurried:
    def __getattribute__(self, name):
        if name.startswith(("step_", "act_", "burst_")):
            self.really[name] += 1
        return super().__getattribute__(name)

    def __init__(self, root, setup, playwright, browser):
        self.really: Counter = Counter()
        self.w = world.World(root, None)
        self.setup, self.browser = setup, browser
        self.touch = setup["window"] == "phone"
        self.count = 0
        self.log: list[str] = []
        self.events: list[dict] = []
        self.noted: list[Fault] = []
        self.typed: dict[str, str] = {}
        self.source = Source()
        self.versions = 0
        self.tabs: list[Tab] = []
        # What stands before the round, then what the person did in it, oldest first.
        self.stack: list[dict] = []
        self.undone: list[dict] = []
        self.contexts: list = []
        self.began = time.monotonic()
        # Acts whose fate a closed tab leaves open.
        self.unsure = False
        self.sent_at = 0.0
        self.both: set[str] = set()
        # A letter typed in and not saved, which Escape or a press away saves.
        self.open_letter: dict | None = None

    def say(self, *words):
        self.log.append(f"{time.monotonic() - self.began:6.2f} " + " ".join(str(w) for w in words))

    # The machine

    def pump(self, ms):
        """Let the browsers go on for a while: they do only while their driver listens."""
        until = time.monotonic() + ms / 1000
        while True:
            for tab in self.tabs:
                tab.tick()
            left = until - time.monotonic()
            if left <= 0:
                return
            live = [t for t in self.tabs if not t.page.is_closed()]
            if live:
                live[0].page.wait_for_timeout(min(left * 1000, 20))
            else:
                time.sleep(min(left, 0.02))

    def run(self, *args):
        """A command of the agent's, while the browsers go on."""
        pid, args, base, trigger = self.w.begin(*args)
        until = time.monotonic() + 90
        while True:
            done, status = os.waitpid(pid, os.WNOHANG)
            if done:
                break
            hold(time.monotonic() < until, "command-returns", args)
            self.pump(20)
        out, err = (Path(f"{base}{n}").read_text() for n in (".out", ".err"))
        ran = world.Ran(args, os.waitstatus_to_exitcode(status), out, err)
        hold(ran.code == 0, "agent-command-lands", repr(ran))
        return ran

    def serve(self):
        for _ in range(20):
            ran = self.w.leaf("server", "start", self.w.page)
            if "Address already in use" not in ran.out + ran.err:
                break
            time.sleep(0.5)
        hold(ran.code == 0, "server-starts", repr(ran))
        self.w.url = ran.json["url"]
        hold(not ran.json.get("source_error"), "driver:the-page-is-taken", repr(ran))

    def save(self, source, what):
        path = self.w.page / "index.html"
        fresh = path.with_name("index.html~")
        fresh.write_text(source.html())
        fresh.replace(path)
        self.source = source
        self.versions += 1
        self.say("a version:", what)

    def version(self, p, kinds=("add", "drop", "reword", "options", "lead")):
        source = self.source.copy()
        self.save(source, source.change(p, kinds))

    def read_log(self):
        raw = (self.w.page / "events.jsonl").read_bytes()
        self.events = [{**json.loads(x), "seq": n} for n, x in enumerate(raw.split(b"\n")[:-1], 1) if x]
        return self.events

    def mine(self):
        return [e for e in self.read_log() if e["author"] == "user" and e["kind"] not in QUIET]

    def sign(self, e):
        """An act as both sides name it."""
        kind = e["kind"]
        if kind in ("comment", "edit"):
            return (kind, e["text"])
        if kind == "reply":
            return (kind, e["text"], e["parent"])
        if kind in ("resolve", "reopen"):
            return (kind, e["thread"])
        if kind == "undo":
            return (kind, e["undoes"])
        if e["widget"] in ("opt", "how", "optm") and e["verb"] == "choose":
            return ("choose", e["widget"], tuple(sorted(e["detail"]["value"])), tuple(e["detail"].get("words", [])))
        if e["widget"] == "rows":
            d = e["detail"]
            return ("row", d["row"], d["answer"]) if e["verb"] == "answer" else ("rowdone", tuple(sorted(d["answered"].items())))
        if e["widget"] == "bd":
            return ("move", e["detail"]["unit"], e["detail"]["value"])
        if e["widget"] == "dr":
            return ("letter", e["detail"]["value"])
        if e["widget"] == "play":
            return ("form", e["verb"])
        return (e["verb"], e["widget"])

    def standing(self):
        gone = {e["undoes"] for e in self.events if e["kind"] == "undo"}
        return [e for e in self.events if e["author"] == "user" and e["kind"] not in (*QUIET, "undo") and e["id"] not in gone]

    def answer(self, group):
        """The question's answer as the log leaves it: options, own words."""
        for e in reversed(self.standing()):
            if e["kind"] == "action" and e["widget"] == group and e["verb"] == "choose":
                return sorted(e["detail"]["value"]), e["detail"].get("words", [])
        return [], []

    def drafts(self):
        page = next(t for t in self.tabs if not t.page.is_closed()).page
        base = self.w.url.partition("?")[0]
        answer = page.request.get(f"{base}api/drafts").json()
        return {k: v for k, v in answer["drafts"].items() if v.get("text")}

    # Letting everything land

    def settle(self):
        """Every tab back online and at rest, with the log no longer growing."""
        for tab in self.tabs:
            if tab.offline:
                tab.context.set_offline(False)
                tab.offline = False
            tab.release()
        self.pump(150)
        until, was, same = time.monotonic() + 45, None, 0
        while time.monotonic() < until:
            now = []
            for tab in self.tabs:
                with suppress(Error):
                    now.append(tab.js("[document.body.dataset.lfReading, document.body.dataset.lfApplied, fz.page().revision, JSON.stringify(fz.page()), fz.waits()]"))
            state = self.tabs[0].page.request.get(self.w.url.partition("?")[0] + "api/state").json()
            live = (state.get("active") or {}).get("revision")
            now.append(len(self.read_log()))
            now.append(json.dumps(self.drafts(), sort_keys=True))
            at = all(row[2] == live for row in now[:-2]) or same > 30
            same = same + 1 if now == was and not any(row[4] for row in now[:-2]) else 0
            was = now
            if same >= 5 and at:
                return live
            self.pump(120)
        self.say("never at rest", str(was)[:800])
        note(self.noted, False, SETTLES, [self.log[-12:], str(was)[:600]])

    def sync(self):
        """What stands, as the next round's beginning."""
        self.read_log()
        self.stack = [{"sign": self.sign(e), "id": e["id"], "old": True} for e in self.standing()]
        self.undone, self.open_letter = [], None
        self.first = len(self.events)
        for tab in self.tabs:
            tab.js("() => { fz.said.length = 0; fz.pressed.length = 0; }")
            tab.said = []

    def threads(self):
        """The person's open threads: id, words, the paragraph each is on."""
        shut: dict = {}
        found = []
        texts = {}
        for e in self.standing():
            if e["kind"] in ("resolve", "reopen"):
                shut[e["thread"]] = e["kind"] == "resolve"
            if e["kind"] == "edit":
                texts[e["message"]] = e["text"]
        for e in self.standing():
            if e["kind"] == "comment" and not shut.get(e["id"]) and (e.get("anchor") or {}).get("element"):
                at = e["anchor"]["element"]
                if self.source.paras.get(at, "").startswith(e["anchor"].get("quote") or "?"):
                    found.append({"id": e["id"], "text": texts.get(e["id"], e["text"]), "at": at})
        return found

    # What the person does. Each returns the act, or None where there was nothing to do.

    def fresh(self, what):
        self.count += 1
        return f"{what} w{self.count}"

    def did(self, tab, sign, **more):
        act = {"sign": sign, "tab": tab, **more}
        self.stack.append(act)
        self.sent_at = time.monotonic()
        self.say(tab.name, "did", sign)
        return act

    def spare(self):
        taken = {(e.get("anchor") or {}).get("element") for e in self.read_log() if e["kind"] == "comment"}
        left = [i for i in ("p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8") if i not in taken and i not in self.drafted]
        return left

    drafted: set = set()

    def writing(self, tab, kind, how):
        """The box the person is in, which must be the one they opened."""
        for _ in range(25):
            view = tab.view()
            if view["writing"] == kind:
                return view
            self.pump(40)
        hold(False, "driver:a-box-opens", [kind, how, view, self.log[-6:]])

    def act_comment(self, tab, p, send=True):
        spare = self.spare()
        if not spare:
            return None
        at = p.of(spare)
        self.drafted = self.drafted | {at}
        tab.quiet()
        tab.wheel()
        tab.js("(i) => fz.select(i)", at)
        self.pump(60)
        tab.key("c")
        self.pump(120)
        if tab.view()["writing"] != "box":
            self.really["the first c opened no box"] += 1
            self.say("the first c opened no box", at, tab.js("[String(getSelection()), fz.moves.slice(-4)]"), tab.view()["focus"][:60])
            tab.js("(i) => fz.select(i)", at)
            self.pump(300)
            tab.key("c")
        view = self.writing(tab, "box", at)
        hold(not view["text"], KEPT, ["a box opens on other words", view])
        words = self.fresh("Remark")
        tab.type(words)
        self.typed[words_in(words)[0]] = "comment"
        if not send:
            self.say(tab.name, "typed", words, "on", at)
            return {"left": words}
        tab.key("Control+Enter")
        return self.did(tab, ("comment", words), text=words, at=at)

    def into_thread(self, tab, thread):
        """Bring its card up by a press on the words it is about."""
        # A card that the last press closes, or a message just sent brings, takes a moment.
        self.pump(max(0, 160 - (time.monotonic() - self.sent_at) * 1000))
        view = tab.view()
        if thread["id"] in view["threads"] or thread.get("fresh") and view["threads"]:
            if view["writing"]:
                tab.key("Escape")
                self.pump(150)  # Escape can put the card away with its box.
            if tab.view()["threads"]:
                return True
        tab.quiet()
        tab.show("#" + thread["at"])
        self.pump(80)
        box = tab.js("(at) => fz.word(at)", thread["at"])
        tab.tap(box[0] + 5, box[1] + box[3] / 2)
        for _ in range(25):
            self.pump(40)
            if tab.view()["threads"]:
                return True
        self.say("no card opened", thread, tab.view()["focus"][:80])
        self.really["no card opened"] += 1
        return False

    def some_thread(self, tab, p):
        """A thread to work in: the one just made, or one that stands in the log."""
        fresh = [a for a in self.stack if a["sign"][0] == "comment" and not a.get("old") and a["tab"] is tab]
        shut = {a["about"] for a in self.stack if a["sign"][0] == "resolve" and "about" in a}
        if fresh and fresh[-1]["text"] not in shut and p.chance(80):
            return {"id": None, "text": fresh[-1]["text"], "at": fresh[-1]["at"], "fresh": True}
        found = [t for t in self.threads() if t["text"] not in shut]
        if not found:
            act = self.act_comment(tab, p)
            return act and {"id": None, "text": act["text"], "at": act["at"], "fresh": True}
        return p.of(found)

    def act_reply(self, tab, p, send=True):
        thread = self.some_thread(tab, p)
        if not thread or not self.into_thread(tab, thread):
            return None
        if tab.view()["writing"] != "reply":
            tab.key("c")
        view = self.writing(tab, "reply", thread)
        held = view["text"] or ""
        words = self.fresh("Reply")
        self.typed[words_in(words)[0]] = "reply"
        tab.key("Control+End")
        tab.type((" " if held else "") + words)
        words = held + (" " if held else "") + words
        if not send:
            self.say(tab.name, "typed", words, "under", thread["text"])
            return {"left": words}
        tab.key("Control+Enter")
        return self.did(tab, ("reply", words, thread["text"]), text=words, under=thread["text"])

    def act_edit(self, tab, p, send=True):
        thread = self.some_thread(tab, p)
        if not thread or not self.into_thread(tab, thread):
            return None
        message = tab.page.locator("#lf-margin-preview .lf-msg:visible, .lf-fp-view .lf-msg:visible").first
        # A message still on its way can't be rewritten yet (`editable`, state/thread/model.ts).
        for _ in range(30):
            if not tab.js("fz.waits()"):
                break
            self.pump(50)
        else:
            self.really["an edit became a reply, as its message was still on its way"] += 1
            return self.act_reply(tab, p, send)
        self.pump(60)
        if self.touch:
            press = message.get_by_role("button", name="Edit message", exact=True)
            if not press.count() or not press.first.is_visible():
                message.locator(".lf-msg-text").first.dblclick(timeout=5000)
            else:
                tab.hit(press.first)
        else:
            message.locator(".lf-msg-text").first.dblclick(timeout=5000)
        for _ in range(12):
            view = tab.view()
            if view["writing"] == "edit":
                break
            self.pump(40)
        if view["writing"] != "edit":
            self.really["no edit box"] += 1
            self.say("no edit box", view["focus"][:90])
            return None
        words = self.fresh("Edited")
        self.typed[words_in(words)[0]] = "edit"
        held = view["text"]
        tab.key("Control+End")
        tab.type(" " + words)
        words = f"{held} {words}"
        if not send:
            self.say(tab.name, "typed an edit", words)
            return {"left": words}
        tab.key("Control+Enter")
        return self.did(tab, ("edit", words), text=words, of=thread["text"])

    def act_resolve(self, tab, p, send=True):
        thread = self.some_thread(tab, p)
        if not thread or not self.into_thread(tab, thread):
            return None
        press = tab.page.locator("#lf-margin-preview .lf-resolve:visible, .lf-fp-head .lf-resolve:visible, .lf-fp-thread-controls .lf-resolve:visible").first
        if not press.count():
            self.really["no resolve"] += 1
            return None
        tab.js("() => { fz.pressed.length = 0; }")
        tab.hit(press)
        for _ in range(25):
            if ["click", "resolve"] in [x[:2] for x in tab.js("fz.pressed")]:
                break
            self.pump(20)
        else:
            hold(False, "driver:the-press-meets-resolve", [tab.js("fz.pressed"), tab.view(), self.log[-6:]])
        return self.did(tab, ("resolve", thread["text"]), about=thread["text"])

    def value(self, group):
        for a in reversed(self.stack):
            if a["sign"][:2] == ("choose", group):
                return a["sign"]
        return ("choose", group, (), ())

    def act_pick(self, tab, p, send=True, group=None, option=None):
        group = group or p.of(["opt", "how", "optm"])
        option = option or p.of(self.source.options[group])
        _, _, held, own = self.value(group)
        # A second press at once is a double click, which counts as the one press.
        last, at = getattr(tab, "picked", ("", 0))
        if last == option:
            self.pump(max(0, 700 - (time.monotonic() - at) * 1000))
        tab.press(f"#{option}", meets=option)
        tab.picked = (option, time.monotonic())
        if group == "optm":
            value = tuple(sorted({*held} ^ {option}))
        else:
            value, own = (() if option in held else (option,)), ()
        return self.did(tab, ("choose", group, value, own))

    def act_own(self, tab, p, send=True, group=None):
        group = group or p.of(["opt", "how", "optm"])
        box = f"#{group} .lf-options-write leaf-text"
        tab.press(box, (110, 10), meets=group)
        view = self.writing(tab, "own", group)
        held = view["text"] or ""
        words = self.fresh("Own")
        self.typed[words_in(words)[0]] = "own"
        tab.key("Control+End")
        tab.type((" " if held else "") + words)
        words = held + (" " if held else "") + words
        if not send:
            self.say(tab.name, "typed", words, "in", group)
            return {"left": words}
        # Enter starts a line under a finger, where a press on Send is what sends.
        tab.key("Control+Enter" if self.touch else "Enter")
        _, _, value, own = self.value(group)
        value, own = (value, (*own, words)) if group == "optm" else ((), (words,))
        return self.did(tab, ("choose", group, value, own), text=words)

    def act_done(self, tab, p, send=True):
        last = [a["sign"] for a in self.stack if a["sign"][-1] == "optm" or a["sign"][:2] == ("choose", "optm")]
        if tab.js("fz.page()")["done"] or last and last[-1][0] == "answer":
            return None
        if tab.js("fz.page()")["fields"]["optm"]:
            return None  # Done sends the words in the box too, which `worded` plays.
        tab.press("#optm .lf-done", None, meets="done")
        return self.did(tab, ("answer", "optm"))

    def act_letter(self, tab, p, send=True):
        tab.quiet()
        if tab.js("fz.page()")["editor"] is None:
            tab.show("#dr")
            tab.js("getSelection().removeAllRanges()")
            if not self.touch:
                tab.page.mouse.move(2, 2)
                tab.page.locator("#dr").hover(position={"x": 30, "y": 12}, timeout=5000)
            else:
                tab.press("#dr", (30, 12))
            self.pump(80)
            if tab.js("fz.page()")["editor"] is None:
                tab.hit(tab.page.locator('#dr [data-lf-draft-action="edit"]'))
        else:
            tab.press("#dr leaf-text", (30, 12))
        self.pump(40)
        if tab.js("fz.page()")["editor"] is None:
            # Its last save is still on its way, and Edit waits for it.
            self.really["a letter's Edit still waits"] += 1
            return None
        view = self.writing(tab, "letter", "edit")
        # A new edit takes the place of words an undo took back, which waited for Resume
        # writing (#11256).
        stands = {w for a in self.stack for w in words_in(json.dumps(a["sign"]))}
        for word in [w for w, how in self.typed.items() if how == "letter" and w not in {*stands, *words_in(view["text"])}]:
            del self.typed[word]
            self.really["undone letter words replaced by a new edit"] += 1
        words = self.fresh("Mine")
        self.typed[words_in(words)[0]] = "letter"
        tab.key("Control+End")
        tab.type(f" {words}.")
        words = f"{view['text']} {words}."
        if not send:
            self.say(tab.name, "typed in the letter", words.split()[-1])
            self.open_letter = {"sign": ("letter", words), "tab": tab, "text": words}
            return {"left": words}
        tab.key("Control+s")
        return self.did(tab, ("letter", words), text=words)

    def act_form(self, tab, p, send=True):
        before = tab.js("fz.page().form")
        kind = p.of(["take", "refuse", "thanks", "preset", "size", "words", "words"])
        if kind in ("take", "refuse") and before.get("dust") == kind:
            kind = "thanks"
        if kind == "words":
            tab.press("#play [name=words]", None)
            tab.key("Control+End")
            word = self.fresh("Typed")
            tab.type(f" {word}.")
            tab.key("Tab")
        elif kind in ("take", "refuse"):
            tab.press(f"#play [value={kind}]", None)
        elif kind == "thanks":
            tab.press("#play [name=thanks]", None)
        elif kind == "preset":
            if before["size"] == "9" and before["words"] == "Nine sheets.":
                return None
            tab.press("#preset", None)
        else:
            tab.press("#play [name=size]", None)
            tab.key("End")
            tab.type("7")
            tab.key("Tab")
        self.pump(30)
        after = tab.js("fz.page().form")
        if after == before:
            self.really["a form press changed nothing"] += 1
            self.say("a form press changed nothing", kind, tab.js("fz.pressed")[-3:])
            stray = [w for k, w, _ in tab.js("fz.pressed")[-1:]]
            hold(stray == ["form"], "driver:a-form-press-lands", [kind, stray, tab.js("fz.moves"), self.log[-6:]])
            return None
        self.say("form", kind, after)
        return self.did(tab, ("form", "tune"), before=before, after=after, kind=kind)

    def act_send(self, tab, p, send=True):
        if tab.js("fz.page()")["sent"]:
            return None
        form = tab.js("fz.page().form")
        tab.press("#play form button:not([type=button])", None)
        return self.did(tab, ("form", "choose"), before=form, after=form, kind="send")

    def rows_now(self):
        now: dict = {}
        for a in self.stack:
            if a["sign"][0] == "row":
                now[a["sign"][1]] = a["sign"][2]
        return {r: a for r, a in now.items() if a}

    def act_row(self, tab, p, send=True):
        row, answer = p.of(["r1", "r2", "r3"]), p.of(["Delete", "Keep"])
        at = f"#{row} [data-lf-answer={answer}] [role=radio]"
        last, when = getattr(tab, "picked", ("", 0))
        if last == at:
            self.pump(max(0, 700 - (time.monotonic() - when) * 1000))
        tab.press(at, None, meets=row)
        tab.picked = (at, time.monotonic())
        return self.did(tab, ("row", row, None if self.rows_now().get(row) == answer else answer))

    def act_rowdone(self, tab, p, send=True):
        now = self.rows_now()
        if not now or tab.js("fz.page()")["rowdone"]:
            return self.act_row(tab, p)
        tab.press("#rows .lf-table-done", None, meets="rowdone")
        return self.did(tab, ("rowdone", tuple(sorted(now.items()))))

    def act_move(self, tab, p, send=True):
        card = p.of(["k1", "k2", "k3"])
        to = "ca" if tab.js("fz.page()")["cards"][card] == "cb" else "cb"
        if self.touch:
            tab.quiet()
            tab.show(f"#{card}")
            button = tab.page.locator(f"#{card}").get_by_role("button", name=re.compile("Now" if to == "cb" else "Later"))
            tab.hit(button.first)
        else:
            tab.quiet()
            tab.show(f"#{card}")
            tab.page.locator(f"#{card} .lf-grip").focus()
            for key in ("Enter", "ArrowRight" if to == "cb" else "ArrowLeft", "Enter"):
                tab.key(key)
        return self.did(tab, ("move", card, to))

    ACTS = ["row", "row", "rowdone", "move", "comment", "comment", "reply", "reply", "edit", "pick", "pick", "own", "done", "resolve", "letter", "form", "form", "send"]

    def act(self, tab, p, but=(), **more):
        name = p.of([a for a in self.ACTS if a not in but])
        try:
            return getattr(self, f"act_{name}")(tab, p, **more)
        except Error as error:
            if "Timeout" not in str(error):
                raise
            hold(False, f"driver:act-{name}", [str(error)[:500], tab.view(), self.log[-6:]])

    def undo(self, tab):
        """One press of Undo. It takes back the newest thing the person did."""
        view = tab.view()
        if view["writing"] and view["text"]:
            if view["writing"] == "letter" and self.open_letter:
                self.stack.append(self.open_letter)
                self.open_letter = None
                self.say("Escape saves the letter")
            tab.key("Escape")
            self.pump(30)
            view = tab.view()
            if view["writing"] and view["text"]:
                tab.js("document.activeElement?.blur()")
        tab.key("Control+z")
        act = self.stack.pop() if self.stack else None
        self.say(tab.name, "undid", act and act["sign"], "at", tab.js("Math.round(scrollY)"))
        if act:
            self.undone.append(act)
            act["undid_by"] = tab
        self.really["undo"] += 1
        return act

    # What it comes to

    def named(self, e):
        """An act of the log's as the person's side names it."""
        sign = self.sign(e)
        by_id = {x["id"]: x for x in self.events}
        if sign[0] == "reply":
            root = e["parent"]
            while by_id[root]["kind"] == "reply":
                root = by_id[root]["parent"]
            return ("reply", e["text"], root)
        return sign

    def same(self, act, e):
        """Whether an event says what the act was."""
        sign, got = act["sign"], self.named(e)
        if act.get("old"):
            return act["id"] == e["id"]
        if sign[0] in ("reply", "resolve"):
            by_id = {x["id"]: x for x in self.events}
            root = by_id.get(got[-1], {})
            texts = {root.get("text")} | {x["text"] for x in self.events if x["kind"] == "edit" and x["message"] == root.get("id")}
            return got[:-1] == sign[:-1] and sign[-1] in texts
        if sign[0] == "choose":
            return got == (*sign[:2], tuple(sorted(sign[2])), tuple(sign[3]))
        if sign[0] == "letter":
            return got[0] == "letter" and all(w in got[1] for w in words_in(sign[1]))
        return got == sign

    def check_log(self):
        """What stands in the log is what the person did and didn't take back, once each
        and in order."""
        found = self.standing()
        lines = lambda: [[a["sign"] for a in self.stack if not a.get("old")], [[self.named(e), e["id"]] for e in self.events[self.first :] if e["author"] == "user" and e["kind"] not in QUIET], self.log[-24:]]
        old = [a for a in self.stack if a.get("old")]
        new = [a for a in self.stack if not a.get("old")]
        ids = {e["id"] for e in found}
        lost = [a["sign"] for a in old if a["id"] not in ids]
        hold(not lost, ONCE, ["an older act is gone", lost, *lines()])
        was = {a["id"] for a in old}
        came = [e for e in found if e["id"] not in was]
        if self.open_letter:
            saved = next((n for n, e in enumerate(came) if self.same(self.open_letter, e)), None)
            if saved is not None:
                new.insert(saved, self.open_letter)
                self.really["a letter saved by leaving it"] += 1
        hold(len(came) == len(new) and all(map(self.same, new, came)), ONCE, ["did", *lines()])

    def places(self):
        """Every place each typed word stands: the acts in force, and the drafts."""
        found: dict[str, list] = {}
        for e in self.standing():
            text = json.dumps([e.get("text"), e.get("detail")])
            for word in set(words_in(text)):
                found.setdefault(word, []).append(e["kind"] if e["kind"] != "action" else f"{e['widget']} {e['verb']}")
        for key, draft in self.drafts().items():
            for word in words_in(draft["text"]):
                found.setdefault(word, []).append(f"draft {key.split(':')[0]}{' ' + key.split(':', 1)[1][:20] if key.startswith('widget') else ''}")
        return found

    def check_words(self):
        found = self.places()
        lost = {w: how for w, how in self.typed.items() if w not in found}
        hold(not lost, KEPT, [lost, "drafts", self.drafts(), self.log[-26:]])
        for word, at in found.items():
            if word in self.both:
                continue
            drafts = [x for x in at if x.startswith("draft") and "rewrite" not in x and "edit" not in x]
            sent = [x for x in at if x in ("comment", "reply")]
            if drafts and any(word in words_in(str(a["sign"])) for a in self.undone):
                # The undo never landed, so the words it put back stand beside their act.
                self.really["words in a box and in the act whose undo was lost"] += bool(sent)
                self.both.add(word)
                continue
            if len(self.tabs) > 1 and len(set(drafts)) == 1 and "choose" in drafts[0] and len(drafts) > 1:
                # Words two devices wrote in one field stand after each other (`adopt`,
                # records/drafts.ts), some twice: histories.md, 2.
                self.really["KNOWN words twice in a field two devices wrote in"] += 1
                self.both.add(word)
                continue
            note(self.noted, len(drafts) + len(sent) <= 1, TWICE, [word, self.drafts(), at, self.log[-26:]])

    def check_page(self, tab):
        """What the tab shows is what the log and the drafts say."""
        for turn in range(12):
            wrong = self.apart(tab)
            if not wrong:
                return
            self.pump(250)
        note(self.noted, False, SHOWS, [tab.name, wrong, self.log[-26:]])

    def apart(self, tab):
        shown, wrong = tab.js("fz.page()"), []
        self.read_log()
        for group in ("opt", "how", "optm"):
            value, own = self.answer(group)
            if shown["chosen"][group] != value:
                wrong.append([group, "shows", shown["chosen"][group], "log", value])
            if [" ".join(w.split()) for w in shown["own"][group]] != [" ".join(w.split()) for w in own]:
                wrong.append([group, "shows words", shown["own"][group], "log", own])
        stood = [self.sign(e) for e in self.standing()]
        rows = {"r1": None, "r2": None, "r3": None} | {x[1]: x[2] for x in stood if x[0] == "row"}
        if shown["rows"] != rows:
            wrong.append(["rows", shown["rows"], "log", rows])
        sent = [dict(x[1]) for x in stood if x[0] == "rowdone"][-1:]
        if shown["rowdone"] != (sent == [{r: a for r, a in rows.items() if a}]):
            wrong.append(["rows done", shown["rowdone"], sent, rows])
        cards = {"k1": "ca", "k2": "ca", "k3": "ca"} | {x[1]: x[2] for x in stood if x[0] == "move"}
        if shown["cards"] != cards:
            wrong.append(["cards", shown["cards"], "log", cards])
        done = [e for e in self.standing() if e["kind"] == "action" and e["widget"] == "optm"]
        asked = [e for e in self.events if e["kind"] == "undo" or e.get("widget") == "optm"]
        if done and shown["done"] != (done[-1]["verb"] == "answer") and not (asked and asked[-1]["kind"] == "undo"):
            # A pick after Done asks for Done again, unless it leaves what Done sent.
            sent = next((e for e in reversed(done) if e["verb"] == "answer"), None)
            same = sent and (sorted(sent["detail"].get("value", [])), sent["detail"].get("words", [])) == self.answer("optm")
            if shown["done"] != bool(same):
                wrong.append(["done", shown["done"], done[-1]["verb"], done[-1].get("answered")])
            elif same and not done[-1].get("answered"):
                self.really["KNOWN Done stands on a question still asked"] += 1
        held = {k.split(":")[-1]: v["text"] for k, v in self.drafts().items() if k.startswith("widget:choose")}
        for group, text in shown["fields"].items():
            if (text or "") != held.get(group, ""):
                wrong.append([group, "field", text, "draft", held.get(group)])
        form = [e for e in self.standing() if e["kind"] == "action" and e["widget"] == "play"]
        want = {"words": "Keep it down.", "size": "1", "close": "", "thanks": False} | (form[-1]["detail"]["values"] if form else {})
        want = {k: v for k, v in want.items() if v is not None}
        if shown["form"] != want:
            wrong.append(["form", shown["form"], "log", want])
        return wrong

    def check_said(self, tab, undos):
        """An undo says what it took back."""
        said = tab.js("fz.said")
        if undos:
            note(self.noted, any(s.startswith(("Undone", "Not undone")) for s in said), SAYS, [said, self.log[-12:]])

    def check(self, undos=(), log=True):
        self.settle()
        for tab in self.tabs:
            hold(not tab.faults, "a-tab-reports-no-fault", [tab.faults, self.log[-12:]])
        self.read_log()
        if log:
            self.check_log()
        self.check_words()
        for tab in self.tabs:
            self.check_page(tab)
        for tab in undos:
            self.check_said(tab, True)

    # The rounds

    def network(self, tab, p, kinds=("pass", "pass", "slow", "slow", "hold", "hold", "offline", "deaf")):
        kind = p.of(kinds)
        if kind == "offline":
            tab.context.set_offline(True)
            for other in self.tabs:
                if other.context is tab.context:
                    other.offline = True
        elif kind == "slow":
            tab.mode = p.of([0.05, 0.15, 0.4, 1.0, 2.5])
            kind += f" {tab.mode}"
        elif kind == "deaf":
            tab.mode = "deaf"
        elif kind == "hold":
            tab.mode = "hold"
        self.say(tab.name, "network", kind)
        return kind

    def start_round(self, name):
        self.say(f"[{name}]")
        self.settle()
        self.sync()
        self.drafted = {json.loads(k.split(":", 1)[1]).get("element") if "{" in k else None for k in ()} | self.drafted

    def step_undo(self, p):
        """One to four acts, then as many undos in quick succession."""
        self.start_round("undo")
        tab = self.tabs[0]
        before = p.of([0, 0, 0, 1])  # Some acts the server has already answered.
        for _ in range(before):
            self.act(tab, p)
            self.pump(700)
        self.network(tab, p)
        made = 0
        for _ in range(1 + p.below(4)):
            made += self.act(tab, p) is not None
            self.pump(p.of([0, 0, 30, 120, 400]))
        begun = None
        if p.chance(35):
            # Words begun under what is about to be taken back.
            begun = p.of([self.act_reply, self.act_reply, self.act_own, self.act_comment])(tab, p, send=False)
            self.really["words begun before an undo"] += begun is not None
        if p.chance(20):
            self.version(p)
            self.pump(p.of([0, 50, 200]))
        presses = min(1 + p.below(4), len([a for a in self.stack if not a.get("old")]))
        gap = p.of([0, 0, 40, 120, 250])
        for _ in range(presses):
            self.undo(tab)
            self.pump(gap)
        then = p.of(["wait", "wait", "wait", "act", "version", "reload", "answer"])
        self.say("then", then)
        if then == "act":
            self.act(tab, p, but=("edit",))
        elif then == "version":
            self.version(p)
        elif then == "reload":
            # What waited is lost with the tab, and named.
            return self.leave(tab, p, "reload", presses)
        self.pump(p.of([0, 100, 600]))
        self.check([tab] if presses else [])

    def leave(self, tab, p, how, undos=0):
        """The tab goes, and the page is opened again."""
        lost_network = tab.offline or tab.mode in ("hold", "deaf") or not isinstance(tab.mode, str)
        self.say(tab.name, "leaves by", how)
        for other in self.tabs:
            if other.context is tab.context and other.offline:
                other.context.set_offline(False)
                other.offline = False
        if tab.mode == "hold" and p.chance(50):
            # Some of what waited lands, and the page never hears.
            for route in tab.held[: 1 + p.below(2)]:
                with suppress(Error):
                    route.fetch()
        held, tab.held = tab.held, []
        if not isinstance(tab.mode, str) and p.chance(50):
            for _, route in held:  # A slow network had them already.
                with suppress(Error):
                    route.continue_()
        if how == "reload":
            with suppress(Error):
                tab.page.evaluate("() => { window.fzGone = true; setTimeout(() => location.reload(), 0); }")
            self.pump(50)
            tab.mode = "pass"
            until = time.monotonic() + 60
            while time.monotonic() < until:
                with suppress(Error):
                    if tab.page.evaluate("() => !window.fzGone && Boolean(document.body?.hasAttribute('data-lf-presented'))"):
                        break
                self.pump(50)
        else:
            if how == "close at once":
                tab.page.close(run_before_unload=False)
            else:
                tab.page.close(run_before_unload=True)
                with suppress(Error):
                    tab.page.close()
            self.pump(p.of([0, 300, 1500]))
            tab.mode = "pass"
            tab.open()
        # A request the browser goes on with after its tab has gone would wait here for good.
        for route in held:
            with suppress(Error):
                (route[1] if isinstance(route, tuple) else route).abort()
        self.pump(500)
        said = " / ".join(tab.js("fz.said"))
        self.settle()
        self.check_left(tab, said + " / " + " / ".join(tab.js("fz.said")), lost_network)

    def check_left(self, tab, said, lost_network):
        """What the log lacks is in a box, or named; what it holds is what was done."""
        found = self.standing()
        ids = {a["id"] for a in self.stack if a.get("old")}
        came = [e for e in found if e["id"] not in ids]
        acts = [a for a in self.stack if not a.get("old")]
        if self.open_letter and any(self.same(self.open_letter, e) for e in came):
            acts.append(self.open_letter)
        later = {}
        for a in acts:
            later[self.place(a)] = a
        left = list(came)
        for a in acts:
            hit = next((e for e in left if self.same(a, e)), None)
            if hit:
                left.remove(hit)
                continue
            if "text" in a or later[self.place(a)] is not a:
                continue  # Its words are looked for below, or a later act stands for it.
            self.really["lost and must be named"] += 1
            note(self.noted, "Not sent" in said and self.about(a) in said, NAMED, [a["sign"], said, self.log[-20:]])
        for e in left:
            # histories.md, 1: a setting that was undone, recorded again after the reload.
            twin = next((x for x in self.events[: e["seq"] - 1] if x.get("detail") == e.get("detail") and x["kind"] == "action" and x["widget"] == "play"), None)
            if e["kind"] == "action" and e["widget"] == "play" and twin and twin["id"] not in {x["id"] for x in found}:
                self.really["KNOWN an undone setting recorded again"] += 1
                continue
            taken = next((a for a in self.undone if not a.get("old") and self.same(a, e)), None)
            if taken is None:
                # A pick made over one that never landed says less than it would have.
                loose = e["kind"] == "action" and any(a["sign"][0] == "choose" and a["sign"][1] == e["widget"] for a in acts)
                note(self.noted, loose, ONCE, ["not the person's", self.named(e), [a["sign"] for a in acts], self.log[-20:]])
            else:
                self.really["an undo lost with its tab"] += 1
                self.really["and named"] += "Not undone" in said
        old = {a["id"] for a in self.stack if a.get("old")} - {e["id"] for e in found}
        note(self.noted, not old, ONCE, ["an older act is gone", old, self.log[-20:]])
        self.check(log=False)

    def place(self, a):
        sign = a["sign"]
        return (sign[0], sign[1]) if sign[0] in ("choose", "row", "move") else ("rowdone",) if sign[0] == "rowdone" else ("answer", "optm") if sign[0] == "answer" else ("form",) if sign[0] == "form" else sign

    def about(self, a):
        """What a notice of it says."""
        sign = a["sign"]
        if sign[0] == "choose":
            return {"opt": "Which one?", "how": "How then?", "optm": "Which of these?"}[sign[1]]
        return {"answer": "Which of these?", "resolve": "esolved", "form": "letter"}.get(sign[0], "")

    def step_leave(self, p):
        """The tab goes with things typed, picked or sent and not yet answered."""
        self.start_round("leave")
        tab = self.tabs[0]
        self.network(tab, p, ("pass", "slow", "slow", "hold", "hold", "offline", "deaf"))
        for _ in range(1 + p.below(3)):
            self.act(tab, p)
            self.pump(p.of([0, 0, 40, 300]))
        if p.chance(50):
            self.act(tab, p, but=("pick", "done", "resolve", "form", "send", "row", "rowdone", "move"), send=False)
        if p.chance(20):
            self.undo(tab)
        self.pump(p.of([0, 0, 20, 150, 700]))
        self.leave(tab, p, p.of(["reload", "close", "close at once"]))

    def step_back(self, p):
        """After a reload, or from a second device, undo what stood before it, with words
        begun somewhere, and redo nothing."""
        self.start_round("back")
        tab = self.tabs[0]
        for _ in range(1 + p.below(3)):
            self.act(tab, p)
            self.pump(p.of([0, 100, 700]))
        self.check()
        known = {e["id"] for e in self.events}
        how = p.of(["reload", "reload", "new tab", "stay"])
        self.say("then", how)
        if how == "reload":
            tab.page.reload()
            tab.page.wait_for_function("document.body?.hasAttribute('data-lf-presented')", timeout=30000)
        elif how == "new tab":
            tab.page.close()
            tab.open()
        self.settle()
        # histories.md, 1: a setting that was undone, recorded again by the reload. An undo
        # now takes that back first.
        self.read_log()
        for e in self.standing():
            if e["id"] not in known and e.get("widget") == "play" and any(x.get("detail") == e["detail"] for x in self.events if x["id"] in known):
                self.really["KNOWN an undone setting recorded again"] += 1
                self.stack.append({"sign": self.sign(e), "id": e["id"], "old": True})
        tab.js("() => { fz.said.length = 0; fz.pressed.length = 0; }")
        if p.chance(30):
            p.of([self.act_reply, self.act_own, self.act_comment])(tab, p, send=False)
        self.network(tab, p, ("pass", "slow", "hold", "offline", "deaf"))
        gap = p.of([0, 0, 40, 120, 400])
        presses = min(1 + p.below(4), len(self.stack))
        for _ in range(presses):
            self.undo(tab)
            self.pump(gap)
        self.check([tab] if presses else [])

    def step_race(self, p):
        """A press just before, during or just after a new version."""
        self.start_round("race")
        tab = self.tabs[0]
        group = p.of(["opt", "how", "optm"])
        option = p.of(self.source.options[group])
        tab.quiet()
        tab.show(f"#{option}")
        self.pump(100)
        x, y, *_ = tab.js("(at) => fz.box(at)", f"#{option}")
        x, y = x + 20, y + 14
        rests = not self.touch and p.chance(70)
        if rests:
            tab.page.mouse.move(x, y)
            self.pump(p.of([30, 200]))
        before = tab.js("([x, y]) => fz.under(x, y)", [x, y])
        self.version(p, p.of([("options",), ("lead",), ("add",), ("options", "lead", "add", "drop", "reword")]))
        wait = p.of([0, 0, 40, 80, 120, 160, 200, 250, 300, 400, 500, 700, 1100])
        self.pump(wait)
        how = p.of(["once", "once", "double", "key", "undo", "again"])
        at = tab.js("([x, y]) => [fz.under(x, y), fz.page().revision]", [x, y])
        tab.tap(x, y, 2 if how == "double" else 1)
        if how == "key":
            tab.key(p.of(["Tab", "j", "Escape", "ArrowDown"]))
        elif how == "undo":
            tab.key("Control+z")
        elif how == "again":
            self.pump(p.of([60, 300, 900]))
            tab.tapped = (-99, -99, 0.0)
            tab.tap(x, y)
        self.say("race", how, "waited", wait, "rested" if rests else "", "on", before, "then", at)
        self.settle()
        pressed = tab.js("fz.pressed")
        self.read_log()
        came = [e for e in self.events[self.first :] if e["author"] == "user" and e["kind"] not in QUIET]
        self.say("pressed", pressed, "log", [self.named(e) for e in came])
        self.really[f"race {how}, {len(came)} recorded"] += 1
        acts = [e for e in came if e["kind"] != "undo"]
        clicks = [w for k, w, _ in pressed if k == "click"]
        names = [o for g in self.source.options.values() for o in g]
        if how in ("once", "key") and clicks and clicks[0] in names and clicks[0] == before == at[0]:
            # It was over the same option all along, so it counts.
            note(self.noted, len(acts) == 1, PRESS, ["a press recorded", [self.named(e) for e in came], self.log[-6:]])
        if how in ("once", "key"):
            hold(len(acts) <= 1, ONCE, ["one press", [self.named(e) for e in came], self.log[-6:]])
        was = {g: v for g, v in self.values_before.items()}
        for e in acts[:1]:
            if e["kind"] == "action" and e["verb"] == "choose" and e["widget"] in was:
                turned = {*e["detail"]["value"]} ^ {*was[e["widget"]]}
                note(self.noted, clicks[0] in turned, PRESS, ["it records another", clicks, self.named(e), self.log[-6:]])
        self.check(log=False)

    @property
    def values_before(self):
        return {g: self.value(g)[2] for g in ("opt", "how", "optm")}

    def step_devices(self, p):
        """Two devices answer the same question, one of them with no signal."""
        self.start_round("devices")
        if len(self.tabs) < 2:
            self.tabs.append(Tab(self, "B", self.context() if p.chance(70) else self.tabs[0].context))
            self.settle()
            self.sync()
        a, b = self.tabs[:2]
        if p.chance(50) and a.context is not b.context:
            a, b = b, a
        group = p.of(["opt", "optm", "optm", "how"])
        same = a.context is b.context
        kind = self.network(a, p, ("hold", "slow") if same else ("offline", "offline", "hold", "slow"))
        lines = []
        for tab, times in ((a, 1 + p.below(2)), (b, 1 + p.below(2))) if p.chance(50) else ((b, 1 + p.below(2)), (a, 1 + p.below(2))):
            for _ in range(times):
                before = len(self.stack)
                self.stack_of(tab)
                name = p.of(["pick", "pick", "own", "done"] if group == "optm" else ["pick", "own"])
                if name == "done":
                    self.act_done(tab, p)
                else:
                    getattr(self, f"act_{name}")(tab, p, group=group)
                lines += self.stack[before:]
                self.pump(p.of([0, 50, 400]))
        undid = p.chance(15)
        self.pump(p.of([0, 200, 900]))
        if undid:
            self.undo(b)
        for tab in (a, b):
            if tab.offline:
                tab.context.set_offline(False)
                tab.offline = False
            tab.release()
        self.settle()
        self.read_log()
        came = [e for e in self.events[self.first :] if e["author"] == "user" and e["kind"] not in (*QUIET, "undo")]
        said = {t.name: " / ".join(t.js("fz.said")) for t in (a, b)}
        self.say("log", [self.named(e) for e in came], "said", said)
        missing = len(lines) - len(came)
        self.really["a late answer refused"] += missing > 0
        hold(missing >= 0, ONCE, ["more than was done", [x["sign"] for x in lines], [self.named(e) for e in came], self.log[-20:]])
        if missing and not undid:
            note(self.noted, any("Not saved" in s or "Not sent" in s for s in said.values()), NAMED, [kind, "one never landed, and nothing says so", said, self.log[-20:]])
        self.check(log=False)

    def stack_of(self, tab):
        """An answer is made over what this device shows."""
        shown = tab.js("fz.page()")
        for group in ("opt", "how", "optm"):
            held = [a for a in self.stack if a["sign"][:2] == ("choose", group)]
            now = ("choose", group, tuple(shown["chosen"][group]), tuple(shown["own"][group]))
            if not held or held[-1]["sign"][2:] != now[2:]:
                self.shown = now

    def step_wander(self, p):
        """Words wait in a box while the person searches, goes back and moves between
        threads, and are there when they come back."""
        self.start_round("wander")
        tab = self.tabs[0]
        left = p.of([self.act_comment, self.act_reply, self.act_own, self.act_letter, self.act_edit])(tab, p, send=False)
        if not left:
            return
        did = []
        for _ in range(2 + p.below(5)):
            what = p.of(["search", "search and take", "back", "next thread", "previous thread", "question", "resume", "link", "version", "escape", "panel"])
            did.append(what)
            view = tab.view()
            if view["writing"] and what not in ("version", "back"):
                tab.key("Escape")
                self.pump(p.of([0, 30, 200]))
                if tab.view()["writing"]:
                    # Letters would go into the box.
                    self.pump(200)
                    if tab.view()["writing"]:
                        tab.quiet()
            if what.startswith("search"):
                tab.key("/")
                self.pump(p.of([0, 80, 200]))
                where = tab.view()
                if where["writing"] in (None, "box", "reply", "own", "letter", "edit"):
                    self.say("no search box", where["writing"], where["focus"][:80])
                    self.really["no search box"] += 1
                    continue
                self.really["searched"] += 1
                tab.type(p.of(["kelp", "amber", "zzz", "choice"]))
                self.pump(p.of([0, 120, 300]))
                if what == "search":
                    tab.key("Escape")
                else:
                    tab.key(p.of(["Tab", "Enter"]), "Enter")
            elif what == "back":
                tab.js("history.length > 2 && history.back()")
                self.pump(100)
            elif what in ("next thread", "previous thread"):
                tab.key("t" if what[0] == "n" else "Shift+T")
            elif what == "question":
                tab.key("q")
            elif what == "resume":
                tab.key("g")
                self.pump(150)
                if not tab.view()["writing"]:
                    tab.key("i")
            elif what == "link":
                tab.js("location.hash = '#p7'")
            elif what == "version":
                self.version(p)
            elif what == "panel":
                tab.key("o")
            self.pump(p.of([0, 60, 250]))
        self.say("wandered", did)
        self.settle()
        with suppress(Error):
            tab.quiet()
        if tab.page.url.startswith("about:"):
            tab.goto()
        self.check(log=True)

    def step_form(self, p):
        """Presses in the form whose script changes its fields, and undos of them."""
        self.start_round("form")
        tab = self.tabs[0]
        self.network(tab, p, ("pass", "pass", "slow", "hold", "deaf"))
        for _ in range(1 + p.below(3)):
            act = p.of([self.act_form, self.act_form, self.act_form, self.act_send])(tab, p)
            self.pump(p.of([0, 0, 50, 300]))
            if p.chance(15):
                self.version(p)
        forms = [a for a in self.stack if not a.get("old")]
        presses = min(p.below(4), len(forms))
        for _ in range(presses):
            tab.js("document.activeElement?.blur()")
            took = self.undo(tab)
            self.pump(p.of([30, 60, 250]))
            shown = tab.js("fz.page().form")
            note(self.noted, shown == took["before"], "an-undo-puts-the-form-back", [took["kind"], shown, took["before"], self.log[-10:]])
        self.check([tab] if presses else [])

    def step_chatter(self, p):
        """Reply after reply in one thread, without waiting, as the agent answers, closes or
        moves it, and then some of it taken back."""
        self.start_round("chatter")
        tab = self.tabs[0]
        found = self.threads()
        if not found:
            self.act_comment(tab, p)
            self.settle()
            self.sync()
            found = self.threads()
        thread = p.of(found)
        self.network(tab, p, ("pass", "slow", "slow", "hold", "offline"))
        how = p.of(["reply", "reply", "resolve", "version", "nothing"])
        begun = None
        if how in ("reply", "resolve"):
            words = ["--text", "The agent says so."] if how == "reply" else []
            begun = self.w.begin("thread", how, self.w.page, thread["id"], *words)
        elif how == "version":
            self.version(p)
        self.say("meanwhile the agent:", how, thread["text"])
        self.some_thread = lambda *_: thread
        try:
            for _ in range(1 + p.below(4)):
                self.act_reply(tab, p)
                self.pump(p.of([0, 0, 60, 300]))
            if p.chance(40):
                self.act_reply(tab, p, send=False)
        except Fault as fault:
            # The agent closed the thread as the person reached for its box.
            if how != "resolve" or fault.rule != "driver:a-box-opens":
                raise
            self.really["a thread closed under the person"] += 1
        finally:
            del self.some_thread
            if begun:
                pid, args, base, _ = begun
                until = time.monotonic() + 90
                while os.waitpid(pid, os.WNOHANG)[0] == 0 and time.monotonic() < until:
                    self.pump(20)
                said = Path(f"{base}.err").read_text()
                self.really[f"agent {how}{' was refused' if said.strip() else ''}"] += 1
        undos = min(p.of([0, 0, 1, 2, 3]), len([a for a in self.stack if not a.get("old")]))
        for _ in range(undos):
            self.undo(tab)
            self.pump(p.of([0, 40, 200]))
        self.check([tab] if undos else [])

    def step_again(self, p):
        """Words taken back, gone back to with Resume writing, added to and sent again."""
        self.start_round("again")
        tab = self.tabs[0]
        kind = p.of(["comment", "reply", "own", "letter"])
        act = getattr(self, f"act_{kind}")(tab, p)
        if not act or "text" not in act or act["sign"][0] != ("choose" if kind == "own" else kind):
            self.really["nothing to send again"] += 1
            return self.check()
        self.network(tab, p, ("pass", "pass", "slow", "hold", "offline"))
        self.pump(p.of([0, 100, 700]))
        self.undo(tab)
        self.pump(p.of([60, 200, 900]))
        tab.quiet()
        tab.key("g")
        tab.key("i")
        self.pump(400)
        view = tab.view()
        missing = [w for w in words_in(act["text"]) if w not in words_in(view["text"] or "")]
        note(self.noted, not missing, KEPT, ["Resume writing", kind, act["text"], view, self.log[-8:]])
        self.really[f"resumed a {kind}"] += 1
        self.settle()
        self.sync()
        self.check_words()
        tab.quiet()

    def step_settled(self, p):
        """The agent answers a thread, or closes the server and starts it again."""
        self.start_round("agent")
        found = self.threads()
        if found and p.chance(70):
            self.run("thread", "reply", self.w.page, p.of(found)["id"], "--text", "The agent says so.")
            self.say("the agent answers")
        else:
            pid = self.w.server_pid()
            os.kill(pid, signal.SIGKILL)
            while Path(f"/proc/{pid}").exists() and self.w.state_of(pid) != "Z":
                time.sleep(0.02)
            time.sleep(0.2)
            self.serve()
            self.say("the server restarts")
        self.check()

    # The history

    def context(self):
        size = {"width": 390, "height": 760} if self.touch else dict(zip(("width", "height"), self.setup.get("size", (1280, 800))))
        context = self.browser.new_context(viewport=size, has_touch=self.touch)
        context.add_init_script(f"({HELPER})()")
        if os.environ.get("HISTORY_FUZZ_TRACE"):
            # What scrolls the page or moves the focus, and from where.
            context.add_init_script(path=HERE / "trace.js")
        self.contexts.append(context)
        return context

    def start(self):
        ran = self.w.leaf("page", "init", self.w.page, "--package", "ui", "--package", "playground", "--package", "table")
        hold(ran.code == 0, "page-init", repr(ran))
        (self.w.page / "index.html").write_text(self.source.html())
        self.serve()
        self.tabs.append(Tab(self, "A", self.context()))

    def close(self):
        for context in self.contexts:
            with suppress(Error):
                context.close()
        self.w.close()


STEPS = {"undo": 34, "back": 10, "leave": 16, "race": 18, "devices": 12, "wander": 12, "form": 12, "settled": 6, "chatter": 14, "again": 6}


def window_of(seed, rng):
    """From 220000000 a window at a computer, of any width one has."""
    phone = rng.random() < 0.33
    if seed >= 220000000:
        return {"window": "wide", "size": [rng.randrange(900, 1701, 10), rng.choice([700, 800, 950])]}
    return {"window": "phone" if phone else "wide"}


def generate(seed, engine, only=None):
    rng = random.Random(seed)
    steps = {k: v for k, v in STEPS.items() if not only or k in only}
    return {
        "seed": seed,
        "setup": {"player": "hurried", "browser": engine, **window_of(seed, rng)},
        "steps": [
            [rng.choices(list(steps), list(steps.values()))[0], [rng.randrange(10**6) for _ in range(60)]]
            for _ in range(rng.randint(3, 8))
        ],
    }


def play(history, playwright, browser):
    root = Path(tempfile.mkdtemp(prefix="lq", dir="/dev/shm"))
    h: Any = None
    done, began, result = 0, time.monotonic(), {}
    try:
        h = Hurried(root / "w", history["setup"], playwright, browser)
        h.start()
        for name, numbers in history["steps"]:
            getattr(h, f"step_{name}")(Pick(numbers))
            done += 1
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
            result |= {"log": h.log, "really": {k: v for k, v in h.really.items() if v}}
            result["events"] = [{k: v for k, v in e.items() if k in ("id", "kind", "author", "widget", "verb", "detail", "text", "undoes", "parent", "thread", "message", "revision", "answered")} for e in h.events[-24:]]
            result["noted"] = sorted({f.rule for f in h.noted})
            h.close()
        shutil.rmtree(root, ignore_errors=True)
    return {**result, "steps": done, "took": round(time.monotonic() - began, 1)}


def shrink(history, rule, playwright, browser, budget):
    until = time.monotonic() + budget
    fails = lambda steps: play({**history, "steps": steps}, playwright, browser).get("rule") == rule
    steps = history["steps"]
    at = 0
    while at < len(steps) and time.monotonic() < until:
        fewer = steps[:at] + steps[at + 1 :]
        if fewer and fails(fewer):
            steps = fewer
        else:
            at += 1
    return {**history, "steps": steps}


def engine_of(seed):
    return ("chromium", "firefox", "chromium", "webkit")[(seed // 4) % 4]


def work(options, job, until):
    with open(options.out / f"job{job}.jsonl", "a") as rows, sync_playwright() as playwright:
        browsers: dict = {}
        seed = options.seed + job
        while time.monotonic() < until:
            engine = options.browser or engine_of(seed)
            if engine not in browsers or not browsers[engine].is_connected():
                browsers[engine] = getattr(playwright, engine).launch()
            history = generate(seed, engine, options.only)
            result = play(history, playwright, browsers[engine])
            row = {k: v for k, v in result.items() if k in ("ok", "rule", "steps", "took", "really", "noted")}
            row |= {"seed": seed, "browser": engine, "window": history["setup"]["window"]}
            row["names"] = [s[0] for s in history["steps"][: result["steps"]]]
            if not result["ok"]:
                keep = {k: result[k] for k in ("rule", "said", "log", "events", "noted") if k in result}
                Path(options.out / f"fail-{seed}.json").write_text(json.dumps({**history, **keep}, indent=1))
                if result["rule"].startswith("driver:"):
                    with suppress(Exception):
                        browsers.pop(engine).close()
            rows.write(json.dumps(row) + "\n")
            rows.flush()
            seed += options.jobs


def tell(out):
    rows = [json.loads(x) for f in out.glob("job*.jsonl") for x in f.read_text().splitlines()]
    print(len(rows), "histories", sum(r["steps"] for r in rows), "steps", dict(Counter(f"{r['browser']} {r['window']}" for r in rows)))
    print(Counter(r["rule"] for r in rows if not r["ok"]).most_common())
    really: Counter = Counter()
    for r in rows:
        really.update(r.get("really", {}))
    print("really ran", dict(sorted(really.items())))


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--seconds", type=float, default=55)
    ask.add_argument("--jobs", type=int, default=4)
    ask.add_argument("--seed", type=int, default=110000000)
    ask.add_argument("--browser", choices=["chromium", "firefox", "webkit"])
    ask.add_argument("--only", type=lambda s: s.split(","))
    ask.add_argument("--out", type=Path, default=Path("/tmp/hurried"))
    ask.add_argument("--replay", type=Path)
    ask.add_argument("--shrink", type=float, default=0)
    ask.add_argument("--times", type=int, default=1)
    ask.add_argument("--quiet", action="store_true")
    options = ask.parse_args()
    world.preload()
    if options.replay:
        history = json.loads(options.replay.read_text())
        with sync_playwright() as playwright:
            engine = options.browser or history["setup"]["browser"]
            browser = getattr(playwright, engine).launch()
            if options.shrink:
                history = shrink(history, history["rule"], playwright, browser, options.shrink)
                options.replay.write_text(json.dumps(history, indent=1))
            ended = []
            for _ in range(options.times):
                result = play(history, playwright, browser)
                ended.append("held" if result["ok"] else result["rule"])
                print(ended[-1], result.get("said", "")[:900], flush=True)
            browser.close()
        print(*(s[0] for s in history["steps"]))
        if not options.quiet:
            print(*result["log"], sep="\n")
            if not result["ok"]:
                print(result["said"][:5000])
        print(ended)
        sys.exit(not result["ok"])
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
    tell(options.out)


if __name__ == "__main__":
    main()
