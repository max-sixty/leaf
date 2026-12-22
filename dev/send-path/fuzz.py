"""Randomised schedules of a user, an agent, a network and a server against one page.

    python .tmp/fuzz/fuzz.py --seeds 1-40 [--engine firefox] [--steps 10] [--only NAME]

Each seed makes a page of its own, opens one or two tabs through the fault proxy, runs
its steps, clears the faults, and then checks, without a reload:

  once       every attempt the page took stands in the log exactly once, unless the page
             said it was refused or the tab was left while the page asked to keep it open
  order      each tab's gestures stand in the log in the order made
  settled    no tab still holds an unsent gesture, or an unsent draft
  caught-up  every tab holds the log's last event
  converged  every tab draws what a fresh tab draws
  words      every word typed is in the log, a draft on the server, or a field on screen
  dup        no words the user sent once stand twice
"""

import argparse
import contextlib
import json
import os
import random
import shutil
import signal
import sys
import tempfile
import time
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import ui
from leafpage import BODY, LeafPage
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright
from proxy import Proxy

EVENT_FAULTS = [
    "drop_before",
    "drop_after",
    "cut",
    "500",
    "500_after",
    "502",
    "502_after",
    "503",
    "504",
    "portal",
    "portal_after",
    "redirect",
    "json",
    "null",
    "404",
    "hang_before",
    "hang_after",
    "delay_before:1.5",
    "delay_after:1.5",
]
READ_FAULTS = [
    "drop_before",
    "cut",
    "500",
    "502",
    "503",
    "portal",
    "redirect",
    "json",
    "404",
    "hang_before",
    "delay_after:2",
]
NO_NEWS = BODY + "<p id='p9'>Added by the agent: {n}.</p>"


class Tab:
    def __init__(self, run, page, name):
        self.run, self.page, self.name = run, page, name
        self.known = {}  # attempt -> its first reading, in the order made
        self.left = {}  # attempts unresolved as the tab was left
        self.dialogs = []
        self.errors = []
        page.on("dialog", self._dialog)
        page.on("pageerror", lambda e: self.errors.append(str(e)[:400]))

    def _dialog(self, dialog):
        self.dialogs.append(dialog.type)
        with contextlib.suppress(PlaywrightError):
            dialog.accept()

    def snap(self):
        return ui.snap(self.page)

    def learn(self):
        """Take in what the page has taken from the user since the last look."""
        with contextlib.suppress(PlaywrightError):
            state = self.snap()
            for entry in state["unresolved"]:
                self.known.setdefault(entry["attempt"], {**entry, "tab": self.name})
            return state
        return None


class Run:
    def __init__(self, seed, args, playwright, browser, template):
        self.seed, self.args = seed, args
        self.random = random.Random(seed)
        self.browser = browser
        self.home = Path(tempfile.mkdtemp(prefix=f"leaf-fuzz-{seed}-"))
        shutil.copytree(template, self.home / "t")
        self.leaf = LeafPage.__new__(LeafPage)
        self.leaf.__dict__.update(self.made(self.home / "t"))
        self.script = []
        self.faults = [
            f for f in EVENT_FAULTS if not (args.no_hang and f.startswith("hang"))
        ]
        self.typed = []  # words the user typed, sent or not
        self.sent = []
        self.count = 0
        self.tabs = []
        self.closed = []
        self.faulted = False
        self.down = False
        self.updated = False

    def made(self, home):
        import os

        from leafpage import free_port

        env = json.loads((home / "env.json").read_text())
        env = {k: v.replace("@HOME@", str(home)) for k, v in env.items()}
        return {
            "home": home,
            "dir": home / "page",
            "body": BODY,
            "env": {**os.environ, **env},
            "port": free_port(),
            "process": None,
        }

    def say(self, *words):
        line = " ".join(map(str, words))
        self.script.append((round(time.monotonic() - self.began, 2), line))
        if self.args.verbose:
            print("   ", line, flush=True)

    def words(self, about):
        self.count += 1
        return f"{about} w{self.seed}x{self.count}q"

    def url(self):
        return f"http://127.0.0.1:{self.proxy.port}/?t={self.leaf.token}"

    def open(self, name=None):
        page = self.context.new_page()
        tab = Tab(self, page, name or f"T{len(self.tabs) + len(self.closed) + 1}")
        page.goto(self.url(), wait_until="domcontentloaded", timeout=60000)
        self.ready(tab)
        self.tabs.append(tab)
        return tab

    def ready(self, tab, seconds=45):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            with contextlib.suppress(PlaywrightError):
                if tab.snap()["phase"] == "ready":
                    return True
            time.sleep(0.1)
        return False

    # ---- steps ----
    def gesture(self, tab):
        choice = self.random.choice(
            [
                "comment",
                "comment",
                "page",
                "reply",
                "pick",
                "pick",
                "multi",
                "move",
                "note",
                "react",
                "resolve",
                "undo",
                "undo",
                "type",
                "burst",
            ]
        )
        page = tab.page
        try:
            tab.snap()  # a tab with no page yet has nothing to act on
            if choice == "comment":
                words = self.words("comment")
                passage = self.random.choice(["#p1", "#p2", "#p3", "#p4"])
                self.say(tab.name, "comment", passage, words)
                ui.comment_on(page, passage, words)
                self.typed.append(words)
                self.sent.append(words)
            elif choice == "page":
                words = self.words("pagecomment")
                self.say(tab.name, "page comment", words)
                ui.page_comment(page, words)
                self.typed.append(words)
                self.sent.append(words)
            elif choice == "reply":
                words = self.words("reply")
                self.say(tab.name, "reply", words)
                if page.locator('.lf-fp-field leaf-text[name="reply"]').count():
                    ui.reply_in_view(page, words)
                    self.typed.append(words)
                    self.sent.append(words)
            elif choice == "type":
                words = self.words("typedonly")
                self.say(tab.name, "types and leaves", words)
                ui.page_comment(page, words, send=False)
                self.typed.append(words)
            elif choice == "pick":
                option = self.random.choice(["br-steel", "br-cedar", "br-oak"])
                self.say(tab.name, "pick", option)
                ui.quiet(page)
                ui.pick(page, option)
            elif choice == "multi":
                option = self.random.choice(["tl-clamp", "tl-torque"])
                self.say(tab.name, "pick", option)
                ui.quiet(page)
                ui.pick(page, option)
            elif choice == "burst":
                self.say(tab.name, "picks cedar, moves, picks oak")
                ui.quiet(page)
                ui.pick(page, "br-cedar")
                ui.move(
                    page, "card-heater", self.random.choice(["ArrowRight", "ArrowLeft"])
                )
                ui.pick(page, "br-oak")
            elif choice == "move":
                card = self.random.choice(["card-heater", "card-baffle"])
                way = self.random.choice(
                    ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"]
                )
                self.say(tab.name, "move", card, way)
                ui.quiet(page)
                ui.move(page, card, way)
            elif choice == "note":
                words = self.words("note")
                self.say(tab.name, "edits the note", words)
                ui.quiet(page)
                ui.edit_note(page, words)
                self.typed.append(words)
                self.sent.append(words)
            elif choice == "react":
                self.say(tab.name, "reacts")
                ui.react(
                    page,
                    self.random.choice(["#p1", "#p2", "#p3"]),
                    self.random.randrange(3),
                )
            elif choice == "resolve":
                self.say(tab.name, "resolves")
                if page.locator(".lf-fp-thread-controls .lf-resolve").count():
                    ui.resolve_in_view(page)
            elif choice == "undo":
                self.say(tab.name, "undo")
                ui.quiet(page)
                before = json.dumps(ui.snap(page)["fields"])
                ui.undo(page)
                page.wait_for_timeout(150)
                after = json.dumps(ui.snap(page)["fields"])
                for words in list(self.typed):
                    if words in before and words not in after:
                        self.say("  the undo took back", words)
                        self.typed.remove(words)
        except PlaywrightError as error:
            self.say("  missed:", str(error).split("\n")[0][:140])
        tab.learn()

    def fault(self, tab):
        self.faulted = True
        kind = self.random.choice(
            [
                "events",
                "events",
                "events",
                "reads",
                "all",
                "stall",
                "close-news",
                "offline",
                "blackhole",
                "drafts",
            ]
        )
        if self.args.no_hang and kind == "blackhole":
            kind = "offline"
        if kind == "events":
            fault = self.random.choice(self.faults)
            some = self.random.choice([1.0, 0.5])
            self.say("fault events", fault, some)
            pick = random.Random(self.random.random())
            self.proxy.rule = lambda r: (
                fault if r.kind == "event" and pick.random() < some else "pass"
            )
        elif kind == "reads":
            fault = self.random.choice(
                [f for f in READ_FAULTS if f in self.faults or not f.startswith("hang")]
            )
            self.say("fault reads", fault)
            self.proxy.rule = lambda r: fault if r.kind in ("state", "news") else "pass"
        elif kind == "drafts":
            fault = self.random.choice(self.faults)
            self.say("fault drafts", fault)
            self.proxy.rule = lambda r: (
                fault if r.kind in ("draft", "drafts") else "pass"
            )
        elif kind == "all":
            pick = random.Random(self.random.random())
            faults = self.random.sample(self.faults, 3)
            self.say("fault all api", faults)
            self.proxy.rule = lambda r: (
                pick.choice([*faults, "pass"])
                if r.kind in ("state", "news", "event", "draft", "drafts")
                else "pass"
            )
        elif kind == "stall":
            self.say("stall news")
            self.proxy.stall_news()
        elif kind == "close-news":
            self.say("close news")
            self.proxy.close_news()
        elif kind == "offline":
            self.say("offline")
            self.proxy.go_offline()
        elif kind == "blackhole":
            self.say("blackhole")
            self.proxy.go_blackhole()

    def heal(self):
        self.say("heal")
        self.proxy.heal()
        self.faulted = False
        if self.down:
            return
        # A tab whose document never came is reloaded, as its user would.
        for tab in self.tabs:
            try:
                tab.snap()
            except PlaywrightError:
                self.say(tab.name, "shows no page, so it reloads")
                with contextlib.suppress(PlaywrightError):
                    tab.page.goto(self.url(), wait_until="commit", timeout=20000)
                self.ready(tab)

    def start(self):
        """The server back, with `--updates` under an updated Leaf the first time."""
        updates = self.args.updates and not self.updated
        if updates:
            self.updated = True
            self.leaf.update()
        self.say("server up", "under an updated Leaf" if updates else "")
        self.leaf.start()

    def server(self):
        if self.down:
            self.start()
            self.down = False
            return
        how = self.random.choice([signal.SIGTERM, signal.SIGKILL])
        self.say("server down", how.name)
        self.leaf.stop(how)
        if self.random.random() < 0.6:
            time.sleep(self.random.choice([0, 0.5, 3]))
            self.start()
        else:
            self.down = True

    def agent(self):
        choice = self.random.choice(["reply", "reply", "revise", "remove", "restate"])
        if choice == "reply":
            comments = [
                e
                for e in self.leaf.events()
                if e["kind"] == "comment" and e.get("text")
            ]
            if comments:
                target = self.random.choice(comments)
                self.say("agent replies to", target["id"])
                self.leaf.reply(target["id"], f"Agent answer {self.count}")
        elif choice == "revise":
            self.count += 1
            self.say("agent revises")
            self.leaf.revise(
                self.leaf.body + f"<p id='extra-{self.count}'>Added {self.count}.</p>"
            )
        elif choice == "remove":
            self.say("agent removes the board")
            start, end = (
                self.leaf.body.find("<lf-board"),
                self.leaf.body.find("</lf-board>"),
            )
            if start > 0:
                self.leaf.revise(self.leaf.body[:start] + self.leaf.body[end + 11 :])
        else:
            self.say("agent restates the bracket question")
            self.leaf.revise(
                self.leaf.body.replace(
                    '<lf-options id="bracket">', '<lf-options id="bracket" restated>'
                )
            )

    def lifecycle(self, tab):
        choice = self.random.choice(
            ["reload", "reload", "close", "hide", "freeze", "back", "duplicate"]
        )
        page = tab.page
        if choice in ("hide", "freeze", "duplicate") and tab.learn() is None:
            return
        if choice in ("reload", "close", "back"):
            state = tab.learn()
            pending = {
                e["attempt"]: e
                for e in (state or {}).get("unresolved", [])
                if e["state"].startswith("sending")
            }
            says = (state or {}).get("says", "")
            before = len(tab.dialogs)
        if choice == "reload":
            self.say(tab.name, "reloads with", len(pending), "unsent")
            with contextlib.suppress(PlaywrightError):
                page.reload(wait_until="commit", timeout=8000)
        elif choice == "back":
            self.say(tab.name, "goes away and Back with", len(pending), "unsent")
            with contextlib.suppress(PlaywrightError):
                page.goto("about:blank", timeout=8000)
                page.go_back(wait_until="commit", timeout=8000)
        elif choice == "close":
            if len(self.tabs) < 2:
                return
            self.say(tab.name, "closes with", len(pending), "unsent")
            with contextlib.suppress(PlaywrightError):
                page.close(run_before_unload=True)
            time.sleep(0.5)
            self.tabs.remove(tab)
            self.closed.append(tab)
        elif choice == "hide":
            self.say(tab.name, "hidden and shown")
            for state in ("hidden", "visible"):
                with contextlib.suppress(PlaywrightError):
                    page.evaluate(
                        """(state) => {
                      Object.defineProperty(document, "visibilityState", {value: state, configurable: true});
                      document.dispatchEvent(new Event("visibilitychange"));
                    }""",
                        state,
                    )
                time.sleep(self.random.choice([0, 1]))
            return
        elif choice == "freeze":
            if self.args.engine != "chromium":
                return
            self.say(tab.name, "frozen and thawed")
            with contextlib.suppress(PlaywrightError):
                cdp = self.context.new_cdp_session(page)
                cdp.send("Page.setWebLifecycleState", {"state": "frozen"})
                time.sleep(self.random.choice([0.5, 3]))
                cdp.send("Page.setWebLifecycleState", {"state": "active"})
                cdp.detach()
            return
        elif choice == "duplicate":
            if len(self.tabs) > 2:
                return
            self.say(tab.name, "is duplicated")
            with contextlib.suppress(PlaywrightError):
                kept = page.evaluate("() => ({...sessionStorage})")
                copy = self.context.new_page()
                copy.add_init_script(
                    "if (!sessionStorage.getItem('__dup')) { const kept = %s; for (const [k, v] of Object.entries(kept)) sessionStorage.setItem(k, v); sessionStorage.setItem('__dup', '1'); }"
                    % json.dumps(kept)
                )
                other = Tab(self, copy, f"{tab.name}'")
                self.tabs.append(other)
                try:
                    copy.goto(self.url(), wait_until="commit", timeout=8000)
                except PlaywrightError:  # opened with no server to answer
                    self.tabs.remove(other)
                    copy.close()
            return
        for attempt, entry in pending.items():
            tab.left[attempt] = {
                **entry,
                "how": choice,
                "asked": len(tab.dialogs) > before,
                "says": says,
            }

    def go(self):
        self.began = time.monotonic()
        self.leaf.start()
        self.proxy = Proxy(self.leaf.port)
        self.context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        try:
            self.open()
            if self.random.random() < 0.5:
                self.open()
            for _ in range(self.args.steps):
                tab = self.random.choice(self.tabs)
                roll = self.random.random()
                if roll < 0.55:
                    self.gesture(tab)
                elif roll < 0.70:
                    self.fault(tab)
                elif roll < 0.77:
                    self.heal()
                elif roll < (0.88 if self.args.updates else 0.84):
                    self.server()
                elif roll < 0.92:
                    self.agent()
                else:
                    self.lifecycle(tab)
                time.sleep(self.random.choice([0, 0, 0.2, 1]))
                for each in self.tabs:
                    each.learn()
            return self.check()
        finally:
            with contextlib.suppress(Exception):
                self.context.close()
            self.leaf.stop()

    # ---- the verdict ----
    def check(self):
        if self.down:
            self.server()
        self.heal()
        faults = []
        deadline = time.monotonic() + self.args.patience
        states = {}
        while time.monotonic() < deadline:
            last = len([e for e in self.leaf.events()])
            states = {tab.name: tab.learn() for tab in self.tabs}
            if all(
                s
                and not s["unresolved"]
                and s["seq"] == last
                and not s["waiting"]
                and s["reach"]["reach"] == "reached"
                for s in states.values()
            ):
                break
            time.sleep(0.3)
        settled = round(time.monotonic() - (deadline - self.args.patience), 1)
        log = self.leaf.events()
        for name, s in states.items():
            if not s:
                faults.append(("dead", name, "the tab answers nothing"))
                continue
            if s["unresolved"]:
                faults.append(("settled", name, s["unresolved"], s["says"]))
            if s["waiting"]:
                faults.append(("settled", name, "drafts waiting", s["waiting"]))
            if s["seq"] != len(log):
                faults.append(
                    (
                        "caught-up",
                        name,
                        f"holds {s['seq']} of {len(log)}",
                        s["reach"],
                        s["says"],
                    )
                )
        refused = {
            r["attempt"]
            for r in self.proxy.log
            if r["kind"] == "event" and r["status"] in ("400", "409")
        }
        by_attempt = {}
        for seq, event in enumerate(log, 1):
            if event.get("attempt"):
                by_attempt.setdefault(event["attempt"], []).append(seq)
        for attempt, seqs in by_attempt.items():
            if len(seqs) > 1:
                faults.append(("once", attempt, "logged at", seqs))
        for tab in [*self.tabs, *self.closed]:
            seqs = []
            for attempt, entry in tab.known.items():
                if entry["kind"] in ("read", "seen", "error"):
                    continue
                if attempt in refused and attempt not in by_attempt:
                    continue
                if attempt not in by_attempt:
                    left = tab.left.get(attempt)
                    faults.append(
                        (
                            "left-asked" if left and left["asked"] else "lost",
                            tab.name,
                            entry["kind"],
                            entry["text"],
                            {"left": left},
                        )
                    )
                else:
                    seqs.append(by_attempt[attempt][0])
            if seqs != sorted(seqs):
                faults.append(("order", tab.name, seqs))
            for error in tab.errors:
                faults.append(("pageerror", tab.name, error))
        # What a fresh tab draws.
        fresh = self.open("fresh")
        time.sleep(1)
        want = fresh.snap()
        for tab in self.tabs[:-1]:
            have = tab.learn()
            if not have:
                continue
            for part in ("threads", "options", "board", "note", "revision"):
                if have[part] != want[part]:
                    faults.append(("converged", tab.name, part, have[part], want[part]))
        texts = json.dumps(log)
        served = fresh.page.request.get(
            f"http://127.0.0.1:{self.leaf.port}/api/drafts?t={self.leaf.token}"
        ).json()
        held = json.dumps(served) + json.dumps(
            [s and s["fields"] for s in states.values()]
        )
        for words in self.typed:
            token = words.split()[-1]
            sent = sum(
                token in (e.get("text") or "")
                or token in str((e.get("detail") or {}).get("value"))
                for e in log
                if e.get("author") == "user"
            )
            if not sent and token not in held:
                faults.append(("words", words, "are nowhere"))
            if sent > 1:
                faults.append(("dup", words, "stand", sent, "times"))
        for event in log:
            if event["kind"] == "error":
                faults.append(("reported", event["text"][:500]))
        return settled, faults


def make_template(where):
    leaf = LeafPage(where)
    env = {
        k: v.replace(str(where), "@HOME@")
        for k, v in leaf.env.items()
        if k.startswith(("XDG", "CODEX", "CLAUDE", "LEAF", "PYTHONPATH"))
    }
    (where / "env.json").write_text(json.dumps(env))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seeds", default="1-10")
    parser.add_argument("--engine", default="chromium")
    parser.add_argument("--steps", type=int, default=10)
    parser.add_argument("--patience", type=float, default=45)
    parser.add_argument("--no-hang", action="store_true")
    parser.add_argument(
        "--updates", action="store_true", help="restart once under an updated Leaf"
    )
    parser.add_argument("--verbose", action="store_true")
    parser.add_argument(
        "--out",
        default=str(
            Path(os.environ.get("OFFLOAD_OUT", tempfile.gettempdir())) / "runs.jsonl"
        ),
    )
    args = parser.parse_args()
    first, _, last = args.seeds.partition("-")
    template = Path(tempfile.mkdtemp(prefix="leaf-fuzz-template-")) / "t"
    template.mkdir()
    make_template(template)
    with sync_playwright() as playwright, open(args.out, "a") as out:
        browser = getattr(playwright, args.engine).launch()
        for seed in range(int(first), int(last or first) + 1):
            run = Run(seed, args, playwright, browser, template)
            try:
                settled, faults = run.go()
            except Exception:
                settled, faults = None, [("driver", traceback.format_exc()[-1500:])]
            kinds = sorted({f[0] for f in faults})
            print(f"seed {seed}: settled {settled}s {kinds or 'ok'}", flush=True)
            for fault in faults:
                print("    ", json.dumps(fault)[:700], flush=True)
            out.write(
                json.dumps(
                    {
                        "seed": seed,
                        "engine": args.engine,
                        "steps": args.steps,
                        "settled": settled,
                        "faults": faults,
                        "script": run.script,
                        "home": str(run.home),
                        "wire": [r for r in run.proxy.log if r["kind"] != "other"]
                        if hasattr(run, "proxy")
                        else [],
                    }
                )
                + "\n"
            )
            out.flush()
        browser.close()


if __name__ == "__main__":
    main()
