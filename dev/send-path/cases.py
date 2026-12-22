"""Directed schedules, each the reproduction of one suspected fault.

    python .tmp/fuzz/cases.py NAME... [--engine firefox]     (no names: all of them)"""

import json
import re
import signal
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
            (e["kind"], e.get("text") or e.get("emoji") or e.get("detail") or e.get("undoes"))
            for e in self.leaf.events()
            if e["kind"] not in ("version", "read", "seen", "activation")
        ]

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
    print("   wire", [(r["t"], r["kind"], r["status"], (r.get("attempt") or "")[:6]) for r in w.proxy.log if r["kind"] in ("event", "document")][-12:])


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
    print("   other tab holds it after", w.until(lambda: "One thought" in other.evaluate("b => b.value"), 15))
    w.proxy.rule = lambda r: "delay_before:1" if r.kind == "event" else "pass"
    other.click()
    a.keyboard.press("Enter")
    b.keyboard.press("Enter")
    time.sleep(5)
    show(a, "first tab")
    s = show(b, "second tab")
    print("   fields", s["fields"], "log", w.user())
    print("   wire", [(r["action"], r["status"], r["attempt"][:6]) for r in w.proxy.log if r["kind"] == "event" and r["event"] == "comment"])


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
    print("   wire", [(r["action"], r["status"], r["attempt"][:6]) for r in w.proxy.log if r["kind"] == "event" and r["event"] == "comment"])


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
    (shim / "sitecustomize.py").write_text("import time\n_real = time.time\ntime.time = lambda: _real() - 60\n")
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
    took = w.until(lambda: "The agent answers" in json.dumps(ui.snap(page)["threads"]), 90)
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
        print("   undo", press, "focus", page.evaluate(where), ui.snap(page)["fields"], w.user()[-1])


def main():
    names = [a for a in sys.argv[1:] if not a.startswith("--")]
    engine = re.search(r"--engine[= ](\w+)", " ".join(sys.argv))
    names = [n for n in names if n in CASES] or list(CASES)
    with sync_playwright() as playwright:
        for name in names:
            launch = {}
            if name == "back_forward" and not (engine and engine[1] == "firefox"):
                launch = {"ignore_default_args": ["--disable-back-forward-cache"]}
            print(f"== {name}: {CASES[name].__doc__}", flush=True)
            w = World(playwright, engine[1] if engine else "chromium", **launch)
            try:
                CASES[name](w)
            except Exception:
                traceback.print_exc()
            finally:
                w.close()
            sys.stdout.flush()


if __name__ == "__main__":
    main()
