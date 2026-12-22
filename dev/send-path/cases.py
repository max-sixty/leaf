"""Directed schedules, each the reproduction of one suspected fault.

    python dev/send-path/cases.py NAME... [--engine firefox]     (no names: all of them)

`LEAF_TREE` names the Leaf under test (base.sh lays one out). A case that calls `check`
says after its readings whether each thing the user is owed held, and the run ends with a
line for each case."""

import json
import re
import sys
import tempfile
import time
import traceback
from contextlib import suppress
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ui
from leafpage import LeafPage
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright
from proxy import Proxy

CASES = {}
FAULTS = {}
CURRENT = None


def check(owed, held):
    """Whether the thing the user is owed held, printed and counted against the case."""
    print(f"   {'ok   ' if held else 'FAULT'} {owed}")
    if not held:
        FAULTS.setdefault(CURRENT, []).append(owed)


def case(function):
    CASES[function.__name__] = function
    return function


class World:
    def __init__(self, playwright, engine, **launch):
        self.leaf = LeafPage(Path(tempfile.mkdtemp(prefix="leaf-case-")))
        self.leaf.start()
        self.proxy = Proxy(self.leaf.port)
        self.browser = getattr(playwright, engine).launch(**launch)
        self.context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        self.dialogs = []

    def url(self, path="/"):
        return f"http://127.0.0.1:{self.proxy.port}{path}?t={self.leaf.token}"

    def tab(self, init=None):
        page = self.context.new_page()
        page.on("dialog", lambda d: (self.dialogs.append(d.type), d.accept()))
        page.on("pageerror", lambda e: print("   pageerror:", str(e)[:300]))
        if init:
            page.add_init_script(init)
        page.goto(self.url(), wait_until="domcontentloaded", timeout=60000)
        self.ready(page)
        return page

    def ready(self, page):
        self.until(lambda: ui.snap(page)["phase"] == "ready", 60)

    def until(self, fact, seconds):
        """Seconds until `fact` holds, or None."""
        started = time.monotonic()
        while time.monotonic() - started < seconds:
            with suppress(PlaywrightError):
                if fact():
                    return round(time.monotonic() - started, 1)
            time.sleep(0.15)
        return None

    def user(self):
        return [
            (
                e["kind"],
                e.get("text") or e.get("emoji") or e.get("detail") or e.get("undoes"),
            )
            for e in self.leaf.events()
            if e["kind"] not in ("version", "read", "seen", "activation")
        ]

    def made(self):
        """What the log holds of the user's own, as one line each."""
        return [
            e.get("text") or json.dumps(e.get("detail", {}).get("value"))
            for e in self.leaf.events()
            if e["kind"] in ("comment", "reply", "edit", "action")
        ]

    def count(self, kind):
        return sum(r["kind"] == kind for r in self.proxy.log)

    def first(self, kind, action):
        """Fault the next request of `kind` alone."""
        left = [action]
        self.proxy.rule = lambda r: left.pop() if r.kind == kind and left else "pass"

    def update(self, page):
        """The server restarted under an updated Leaf, once the page has found out and
        owes its reload."""
        self.leaf.stop()
        self.leaf.update()
        asked = len(self.proxy.log)
        self.leaf.start()
        found = self.until(
            lambda: any("registry.json" in r["path"] for r in self.proxy.log[asked:]),
            15,
        )
        page.wait_for_timeout(300)
        return found

    def close(self):
        with suppress(Exception):
            self.browser.close()
        self.leaf.stop()


def show(page, label):
    s = ui.snap(page)
    print(
        f"   {label}: unsent {[(u['kind'], u['text'][:40], u['state']) for u in s['unresolved']]}"
        f" reach {s['reach']} drafts waiting {s['waiting']}\n      says: {s['says'][:240]!r}"
    )
    return s


@case
def half_open(w):
    """The connection dies without a word while a pick is on its way, then comes back."""
    page = w.tab()
    w.proxy.go_blackhole()
    w.proxy.stall_news()
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    ui.page_comment(page, "Sent into a dead connection")
    time.sleep(20)
    show(page, "20 s in")
    w.proxy.heal()
    took = w.until(lambda: not ui.snap(page)["unresolved"], 90)
    show(page, "after healing")
    print("   sent after", took, "s; log", w.user())
    check(
        "both picks and the comment reach the log once",
        w.made() == ['["br-cedar"]', '["tl-torque"]', "Sent into a dead connection"],
    )


@case
def update_drops_queue(w):
    """Picks made while the server is down for an update that changes the page's layer."""
    page = w.tab()
    w.leaf.stop()
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    ui.page_comment(page, "Written while Leaf updated")
    time.sleep(3)
    show(page, "server down")
    w.leaf.update()
    w.leaf.start()
    time.sleep(12)
    w.ready(page)
    s = show(page, "server back under another layer")
    print("   log", w.user(), "options", s["options"], "fields", s["fields"])
    print("   dialogs", w.dialogs)
    check(
        "both picks and the comment reach the log once",
        w.made() == ['["br-cedar"]', '["tl-torque"]', "Written while Leaf updated"],
    )
    print(
        "   wire",
        [
            (r["t"], r["kind"], r["status"], (r.get("attempt") or "")[:6])
            for r in w.proxy.log
            if r["kind"] in ("event", "document")
        ][-12:],
    )


@case
def reload_drops_queue(w):
    """A reload while picks wait for a server that is away."""
    page = w.tab()
    w.leaf.stop()
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    time.sleep(3)
    show(page, "server down")
    w.leaf.start()
    w.proxy.rule = lambda r: "drop_before" if r.kind == "event" else "pass"
    page.reload(wait_until="commit")
    w.proxy.heal()
    w.ready(page)
    time.sleep(3)
    s = show(page, "after the reload")
    print("   dialogs", w.dialogs, "log", w.user(), "options", s["options"])


@case
def reload_behind_slow_send(w):
    """Two quick picks on a slow link, then a reload: is the second kept or asked about?"""
    page = w.tab()
    w.proxy.rule = lambda r: "delay_before:2" if r.kind == "event" else "pass"
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    show(page, "both picks made")
    page.reload(wait_until="commit")
    w.proxy.heal()
    w.ready(page)
    time.sleep(5)
    s = show(page, "after the reload")
    print("   dialogs", w.dialogs, "log", w.user(), "options", s["options"])


@case
def two_tabs_send_one_draft(w):
    """One draft open in two tabs scrolled to different places, sent from both."""
    a, b = w.tab(), w.tab()
    b.mouse.move(600, 500)
    b.mouse.wheel(0, 900)
    ui.quiet(a)
    box = a.locator('.lf-fp-field leaf-text[name="comment"]')
    box.click()
    a.keyboard.insert_text("One thought, two tabs")
    other = b.locator('.lf-fp-field leaf-text[name="comment"]')
    print(
        "   other tab holds it after",
        w.until(lambda: "One thought" in other.evaluate("b => b.value"), 15),
    )
    w.proxy.rule = lambda r: "delay_before:1" if r.kind == "event" else "pass"
    other.click()
    a.keyboard.press("Enter")
    b.keyboard.press("Enter")
    time.sleep(5)
    show(a, "first tab")
    s = show(b, "second tab")
    print("   fields", s["fields"], "log", w.user())
    print(
        "   wire",
        [
            (r["action"], r["status"], r["attempt"][:6])
            for r in w.proxy.log
            if r["kind"] == "event" and r["event"] == "comment"
        ],
    )
    check("the log holds the comment once", w.made() == ["One thought, two tabs"])
    check(
        "neither tab says it wasn't saved",
        not any("not saved" in ui.snap(p)["says"] for p in (a, b)),
    )


@case
def resend_after_reload(w):
    """A comment on a slow link, a reload before it lands, and Send pressed again."""
    page = w.tab()
    w.proxy.rule = lambda r: "delay_before:4" if r.kind == "event" else "pass"
    ui.page_comment(page, "Slow link comment")
    time.sleep(0.6)
    page.reload(wait_until="commit")
    w.ready(page)
    s = show(page, "after the reload")
    print("   fields", s["fields"])
    page.mouse.move(600, 500)
    page.mouse.wheel(0, 900)
    page.wait_for_timeout(300)
    box = page.locator('.lf-fp-field leaf-text[name="comment"]')
    box.click()
    page.keyboard.press("Enter")
    time.sleep(9)
    s = show(page, "after sending again")
    print("   fields", s["fields"], "log", w.user())
    print(
        "   wire",
        [
            (r["action"], r["status"], r["attempt"][:6])
            for r in w.proxy.log
            if r["kind"] == "event" and r["event"] == "comment"
        ],
    )


@case
def odd_json(w):
    """Something between the page and its server answers with JSON of its own."""
    for body in ("null", "json"):
        page = w.tab()
        w.proxy.rule = lambda r, body=body: body if r.kind == "event" else "pass"
        ui.pick(page, "br-cedar" if body == "null" else "br-oak")
        time.sleep(5)
        show(page, f"answered {body}")
        w.proxy.heal()
        took = w.until(lambda page=page: not ui.snap(page)["unresolved"], 30)
        show(page, f"healed ({took} s)")
        page.close()
    print("   log", w.user())


@case
def clock_back(w):
    """The server's clock steps back a minute, as after a correction."""
    page = w.tab()
    ui.pick(page, "br-cedar")
    time.sleep(2)
    w.leaf.stop()
    shim = w.leaf.home / "shim"
    shim.mkdir()
    (shim / "sitecustomize.py").write_text(
        "import time\n_real = time.time\ntime.time = lambda: _real() - 60\n"
    )
    w.leaf.env["PYTHONPATH"] += f":{shim}"
    w.leaf.start()
    time.sleep(6)
    ui.pick(page, "br-oak")
    comment = "After the clock moved"
    ui.page_comment(page, comment)
    time.sleep(3)
    show(page, "clock 60 s back")
    said = next(e["id"] for e in w.leaf.events() if e.get("text") == comment)
    w.leaf.reply(said, "The agent answers")
    took = w.until(
        lambda: "The agent answers" in json.dumps(ui.snap(page)["threads"]), 90
    )
    show(page, "waited")
    print("   the answer showed after", took, "s")


@case
def no_storage(w):
    """Storage that throws on every write, and storage that throws on access."""
    full = "Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); };"
    blocked = """for (const name of ['localStorage', 'sessionStorage'])
      Object.defineProperty(window, name, {get() { throw new DOMException('denied', 'SecurityError'); }});"""
    for label, script in (("full", full), ("blocked", blocked)):
        page = w.tab(init=script)
        try:
            ui.pick(page, "br-cedar" if label == "full" else "br-oak")
            ui.page_comment(page, f"With storage {label}")
            time.sleep(2)
            show(page, label)
            page.reload()
            w.ready(page)
            show(page, f"{label}, reloaded")
        except PlaywrightError as error:
            print("   ", label, str(error)[:300])
            print("   ", page.evaluate("document.body.innerText.slice(0, 300)"))
        page.close()
    print("   log", w.user())


@case
def close_mid_send(w):
    """Closing the tab at once after a pick and a comment."""
    page = w.tab()
    w.proxy.rule = lambda r: "delay_before:1" if r.kind == "event" else "pass"
    ui.pick(page, "br-cedar")
    ui.page_comment(page, "Closing straight after")
    show(page, "about to close")
    page.close(run_before_unload=True)
    time.sleep(6)
    w.proxy.heal()
    fresh = w.tab()  # which also lets Playwright deliver the closing tab's events
    print("   dialogs", w.dialogs, "log", w.user())
    print("   fields", show(fresh, "a new tab")["fields"])


@case
def back_forward(w):
    """A pick on its way as the user follows a link, then Back."""
    page = w.tab()
    w.proxy.rule = lambda r: "delay_before:2" if r.kind == "event" else "pass"
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    ui.page_comment(page, "Then followed a link")
    page.evaluate("window.__kept = true")
    page.goto(f"http://127.0.0.1:{w.proxy.port}/media/none", wait_until="commit")
    time.sleep(6)
    w.proxy.heal()
    page.go_back(wait_until="commit")
    time.sleep(5)
    print("   from the back/forward cache:", page.evaluate("Boolean(window.__kept)"))
    w.ready(page)
    w.until(lambda: not ui.snap(page)["unresolved"], 30)
    s = show(page, "back")
    print("   dialogs", w.dialogs, "log", w.user(), "fields", s["fields"])


@case
def undo_in_a_field(w):
    """Words typed in the page's box, Escape twice, then the undo key: what takes them away?"""
    page = w.tab()
    ui.edit_note(page, "An edit to take back")
    w.until(lambda: not ui.snap(page)["unresolved"], 20)
    ui.page_comment(page, "Typed, not sent", send=False)
    where = "document.activeElement?.outerHTML.slice(0, 60)"
    print("   typed, focus", page.evaluate(where), ui.snap(page)["fields"])
    ui.quiet(page)
    print("   Escape twice, focus", page.evaluate(where), ui.snap(page)["fields"])
    for press in range(1, 4):
        ui.undo(page)
        time.sleep(0.7)
        print(
            "   undo",
            press,
            "focus",
            page.evaluate(where),
            ui.snap(page)["fields"],
            w.user()[-1],
        )


def opened(page):
    """The Leaf menu open, where the page says its connection and what is saved."""
    page.locator(".lf-fp-leaf").click()
    tab = page.locator(".lf-fp-tab[data-lf-tab=menu]")
    if tab.count():
        tab.first.click(timeout=1500)
    page.wait_for_timeout(800)


def chrome(page):
    return re.sub(r"\s+", " ", page.locator(".lf-chrome").inner_text())


@case
def status_while_sending(w):
    """The menu, open while a pick hangs, and again once the page's news is back."""
    page = w.tab()
    w.until(lambda: w.count("news"), 8)
    w.proxy.rule = lambda r: "hang_before" if r.kind == "event" else "pass"
    ui.pick(page, "br-cedar")
    opened(page)
    print("   says", chrome(page)[:500])
    check(
        "nothing is called saved while the pick hangs",
        "Updates are saved" not in chrome(page),
    )
    w.proxy.close_news()
    page.wait_for_timeout(4300)
    print("   says", chrome(page)[:500], "log", w.made())
    check("nor after the news is back", "Updates are saved" not in chrome(page))
    w.proxy.heal()
    w.proxy.release_hung()
    took = w.until(
        lambda: w.made() == ['["br-cedar"]'] and "Updates are saved" in chrome(page), 30
    )
    print("   says", chrome(page)[:500])
    check("the pick is logged and then called saved", took is not None)


def _send_with_a_reload_owed(w, fault):
    page = w.tab()
    w.until(lambda: w.count("news"), 8)
    old = page.evaluate("performance.timeOrigin")
    w.proxy.rule = lambda r: "503" if r.kind == "event" else "pass"
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    ui.page_comment(page, "Sent as the server returns", send=False)
    print("   the page found the update after", w.update(page))
    show(page, "before Send")
    w.proxy.rule = lambda r: fault if r.kind == "event" else "pass"
    sent = time.monotonic()
    page.keyboard.press("ControlOrMeta+Enter")
    w.until(lambda: time.monotonic() - sent > 7, 8)
    w.proxy.heal()
    reloaded = w.until(lambda: page.evaluate("performance.timeOrigin") != old, 25)
    w.ready(page)
    page.wait_for_timeout(1500)
    s = show(page, "after")
    print(
        "   reloaded",
        reloaded,
        "log",
        w.made(),
        "fields",
        s["fields"],
        "dialogs",
        w.dialogs,
    )
    check(
        "both picks and the comment reach the log once",
        w.made() == ['["br-cedar"]', '["tl-torque"]', "Sent as the server returns"],
    )
    check("the page reloads onto the updated Leaf", reloaded is not None)
    check(
        "no copy of the comment waits as a draft",
        not any(value for _, value in s["fields"]),
    )


@case
def send_with_a_reload_owed_slow(w):
    """Two picks wait out an update; Send goes as the server returns, on a slow link."""
    _send_with_a_reload_owed(w, "delay_before:3")


@case
def send_with_a_reload_owed_failing(w):
    """The same, with every send failing for the first seven seconds."""
    _send_with_a_reload_owed(w, "drop_before")


WHERE = """() => { let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return [at?.localName, at?.getAttribute?.('name') ?? null, String(at?.value ?? '')]; }"""


@case
def sent_then_waiting(w):
    """A comment sent as a reload is owed: the reload follows with nothing more done."""
    page = w.tab()
    w.until(lambda: w.count("news"), 8)
    old = page.evaluate("performance.timeOrigin")
    ui.page_comment(page, "Sent from the page's box", send=False)
    w.update(page)
    page.keyboard.insert_text(", finished later")
    page.wait_for_timeout(1500)
    check("the words hold the reload", page.evaluate("performance.timeOrigin") == old)
    page.keyboard.press("ControlOrMeta+Enter")
    where = None
    with suppress(PlaywrightError):  # a reload at once leaves no focus to read
        where = page.evaluate(WHERE)
    reloaded = w.until(lambda: page.evaluate("performance.timeOrigin") != old, 10)
    w.ready(page)
    page.wait_for_timeout(1000)
    s = show(page, "after")
    print(
        "   focus after Send",
        where,
        "after the reload",
        page.evaluate(WHERE),
        "reloaded",
        reloaded,
        "fields",
        s["fields"],
        "log",
        w.made(),
    )
    check(
        "Send reaches the log", w.made() == ["Sent from the page's box, finished later"]
    )
    check("the page reloads once it has", reloaded is not None)


@case
def attempt_across_revisions(w):
    """One attempt sent from two revisions: a comment's words, a `seen`, and a question
    asked again."""
    page = w.tab()

    def post(data):
        layer = page.request.get(w.url("/api/state")).json()["layer"]["identity"]
        r = page.request.post(
            w.url("/api/event"), headers={"Leaf-Layer": layer}, data=data
        )
        print(
            "  ",
            data["kind"],
            "from revision",
            data["revision"],
            "->",
            r.status,
            r.json().get("error"),
        )
        return r.status

    said = {
        "kind": "comment",
        "revision": 1,
        "text": "Same words",
        "attempt": "said-in-two-versions",
    }
    seen = {"kind": "seen", "revision": 1, "attempt": "seen-in-two-versions"}
    pick = {
        "kind": "action",
        "widget": "bracket",
        "verb": "choose",
        "detail": {"value": ["br-cedar"]},
        "revision": 1,
        "answered": True,
        "attempt": "pick-in-two-versions",
    }
    for event in (said, seen, pick):
        post(event)
    w.leaf.revise(w.leaf.body.replace('id="bracket"', 'id="bracket" restated'))
    check("the same words are the same send", post({**said, "revision": 2}) == 200)
    check(
        "a new `seen` is refused the old attempt", post({**seen, "revision": 2}) == 409
    )
    check(
        "an answer to the question asked again is refused it too",
        post({**pick, "revision": 2}) == 409,
    )
    check("the log holds the words once", w.made().count("Same words") == 1)


@case
def null_answer_during_update(w):
    """Something answers JSON `null` for the page's server as it updates."""
    page = w.tab()
    w.until(lambda: w.count("news"), 8)
    old = page.evaluate("performance.timeOrigin")
    w.leaf.stop()
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    w.proxy.rule = lambda r: "null" if r.kind == "event" else "pass"
    w.update(page)
    page.wait_for_timeout(5000)
    w.proxy.heal()
    reloaded = w.until(lambda: page.evaluate("performance.timeOrigin") != old, 12)
    show(page, "healed")
    print("   reloaded", reloaded, "log", w.made())
    check("both picks reach the log", w.made() == ['["br-cedar"]', '["tl-torque"]'])
    check("the page reloads onto the updated Leaf", reloaded is not None)


@case
def pick_as_the_reload_navigates(w):
    """A pick made while the reload waits for a slow document, its send dropped."""
    page = w.tab()
    w.until(lambda: w.count("news"), 8)
    old = page.evaluate("performance.timeOrigin")
    box = page.locator("#tl-clamp").bounding_box()
    asked = []

    def rule(r):
        if r.kind == "document":
            asked.append(True)
            return "delay_before:4"
        return "drop_before" if r.kind == "event" and asked else "pass"

    w.proxy.rule = rule
    w.leaf.stop()
    ui.pick(page, "br-cedar")
    w.leaf.update()
    w.leaf.start()
    print("   reloading after", w.until(lambda: asked, 20))
    page.mouse.click(box["x"] + 25, box["y"] + 20)
    with suppress(PlaywrightError):  # the reload can land as this reads
        show(page, "between")
    w.proxy.heal()
    w.until(lambda: page.evaluate("performance.timeOrigin") != old, 12)
    w.ready(page)
    page.wait_for_timeout(1500)
    show(page, "after")
    print("   log", w.made())
    check("the late pick reaches the log", '["tl-clamp"]' in w.made())


@case
def refused_by_the_layer(w):
    """An update that changes the page's layer refuses what was made under the old one."""
    page = w.tab()
    w.until(lambda: w.count("news"), 8)
    old = page.evaluate("performance.timeOrigin")
    w.leaf.stop()
    ui.pick(page, "br-cedar")
    ui.page_comment(page, "Submitted while updated")
    w.leaf.update()
    layer = w.leaf.home / "updated-leaf/src/leaf/source/layer.py"
    source = layer.read_text()
    assert ').removeprefix("sha256:")[:16]' in source
    layer.write_text(
        source.replace(
            ').removeprefix("sha256:")[:16]', ').removeprefix("sha256:")[-16:]'
        )
    )
    said = []
    page.on(
        "console", lambda m: said.append(m.text) if m.text.startswith("SAYS") else None
    )
    page.evaluate("""() => {let last = ""; new MutationObserver(() => {
      const says = document.querySelector('.lf-chrome')?.innerText;
      if (says && says !== last && says.includes('not saved')) console.log('SAYS ' + says.replace(/\\s+/g, ' '));
      last = says;
    }).observe(document.body, {subtree: true, childList: true, characterData: true})}""")
    w.leaf.start()
    print(
        "   reloaded",
        w.until(lambda: page.evaluate("performance.timeOrigin") != old, 25),
    )
    w.ready(page)
    page.wait_for_timeout(1000)
    s = show(page, "after")
    print(
        "   said before the reload",
        [text[:200] for text in said][-3:],
        "fields",
        s["fields"],
        "log",
        w.made(),
    )
    check(
        "the words come back to their box",
        any("Submitted while updated" in value for _, value in s["fields"]),
    )
    check("the refusal was said", any("not saved" in text for text in said))
    check("the refusal still stands after the reload", "not saved" in s["says"])


@case
def slow_send_as_news_returns(w):
    """A healthy five-second send, out as the news stream connects again: sent once,
    with no failure announced."""
    page = w.tab()
    w.until(lambda: w.count("news"), 8)
    w.proxy.close_news()
    page.wait_for_timeout(350)
    w.first("event", "delay_before:5")
    before = w.count("event")
    ui.pick(page, "br-cedar")
    ui.pick(page, "tl-torque")
    page.wait_for_timeout(2600)
    s = show(page, "the news is back")
    check("no failure is announced", "Lost the connection" not in s["says"])
    w.until(lambda: len(w.made()) == 2, 15)
    print("   log", w.made(), "posts", w.count("event") - before)
    check("each pick is sent once", w.count("event") - before == 2)


def main():
    global CURRENT
    names = [a for a in sys.argv[1:] if not a.startswith("--")]
    engine = re.search(r"--engine[= ](\w+)", " ".join(sys.argv))
    names = [n for n in names if n in CASES] or list(CASES)
    with sync_playwright() as playwright:
        for name in names:
            launch = {}
            if name == "back_forward" and not (engine and engine[1] == "firefox"):
                launch = {"ignore_default_args": ["--disable-back-forward-cache"]}
            print(f"== {name}: {CASES[name].__doc__}", flush=True)
            CURRENT = name
            w = World(playwright, engine[1] if engine else "chromium", **launch)
            try:
                CASES[name](w)
            except Exception as error:
                traceback.print_exc()
                FAULTS.setdefault(name, []).append(f"raised {type(error).__name__}")
            finally:
                w.close()
            sys.stdout.flush()
    for name in names:
        print("RESULT", name, "; ".join(FAULTS.get(name, [])) or "ok")


if __name__ == "__main__":
    main()
