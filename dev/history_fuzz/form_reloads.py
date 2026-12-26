"""Random histories of a playground's settings and typed words over a slow or lost answer
and a reload.

    python dev/history_fuzz/form_reloads.py --browser webkit --seeds 120000000-120000009

Each history has three rounds. In a round the person sets fields or types, takes back
none, some or all of it, and reloads, before or after the server has answered. The form
must then show what it showed at the reload, the log must hold those values, and no words
of the form may stand in a draft. HISTORY_FUZZ_COPIES=PATH plays it on another checkout."""

import argparse
import json
import os
import random
import shutil
import sys
import tempfile
import time
import traceback
from contextlib import suppress
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from hurried import Hurried
from playwright.sync_api import Error, sync_playwright

START = {"words": "Keep it down.", "size": "1", "close": "", "thanks": False}


class Random:
    """A step's numbers, from a seeded generator."""

    def __init__(self, seed):
        self.r = random.Random(seed)

    def below(self, n):
        return self.r.randrange(n)

    def of(self, options):
        return self.r.choice(options)

    def chance(self, percent):
        return self.r.randrange(100) < percent


def reload(h, tab, p):
    """Reload; of what a slow or silent network held, some landed and some never did."""
    tab.context.set_offline(False)
    held, tab.held = tab.held, []
    fates = []
    for one in held:
        route = one[1] if isinstance(one, tuple) else one
        said = route.request.post_data_json or {}
        landed = p.chance(40) and not (fates and fates[-1][1] == "never landed")
        fates.append([said.get("kind"), "landed, not heard" if landed else "never landed"])
        if landed:
            with suppress(Error):
                route.fetch()
    with suppress(Error):
        tab.page.evaluate("() => { window.fzGone = true; setTimeout(() => location.reload(), 0); }")
    h.pump(50)
    tab.mode = "pass"
    until = time.monotonic() + 60
    while time.monotonic() < until:
        with suppress(Error):
            if tab.page.evaluate("() => !window.fzGone && Boolean(document.body?.hasAttribute('data-lf-presented'))"):
                break
        h.pump(50)
    for one in held:
        with suppress(Error):
            (one[1] if isinstance(one, tuple) else one).abort()
    h.pump(600)
    h.settle()
    h.pump(2500)
    h.settle()
    return fates


def play(h, tab, p, wrong, steps):
    form = lambda: tab.js("fz.page().form")
    for round_ in range(3):
        h.stack.clear()
        net = p.of([0.15, 0.4, 1.0, 2.5, "hold", "hold", "deaf", "refuse", "offline", "pass"])
        if net == "offline":
            tab.context.set_offline(True)
        else:
            tab.mode = net
        steps.append(["network", net])
        # The page redraws a form from the log a moment after its load.
        for _ in range(1 + p.below(3)):
            act = h.act_form(tab, p)
            steps.append(["set", act and act["kind"], form()])
            h.pump(p.of([0, 40, 300, 900]))
        for _ in range(min(p.below(4), len(h.stack))):
            tab.js("document.activeElement?.blur()")
            took = h.undo(tab)
            h.pump(p.of([40, 150, 600]))
            now = form()
            steps.append(["undo", took["kind"], now])
            if now != took["before"]:
                wrong.append(["an undo left the form otherwise", took["kind"], "shows", now, "before the act", took["before"], tab.js("fz.said")[-3:]])
        if p.chance(40):
            tab.context.set_offline(False)
            tab.release()
            h.pump(p.of([100, 700, 2500]))
            steps.append(["the network comes back"])
        shown = form()
        fates = reload(h, tab, p)
        after = form()
        steps.append(["reload", fates, after, tab.js("fz.said")])
        h.read_log()
        logged = [e for e in h.standing() if e["kind"] == "action" and e["widget"] == "play"]
        values = START | (logged[-1]["detail"]["values"] if logged else {})
        if after != shown:
            wrong.append(["the reload changed the form", "it showed", shown, "it shows", after, "said", tab.js("fz.said"), "requests at the reload", fates])
        if values != after:
            wrong.append(["the log and the form differ", values, after, tab.js("fz.said")])
        kept = {k: v["text"] for k, v in h.drafts().items()}
        if any("Typed" in t for t in kept.values()):
            wrong.append(["the form's words are in a draft", kept])
        if wrong:
            return


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--browser", choices=["chromium", "firefox", "webkit"], default="firefox")
    ask.add_argument("--window", choices=["wide", "phone"], default="wide")
    ask.add_argument("--seeds", required=True, help="FIRST-LAST")
    options = ask.parse_args()
    first, last = map(int, options.seeds.split("-"))
    with sync_playwright() as playwright:
        browser = getattr(playwright, options.browser).launch()
        for seed in range(first, last + 1):
            root = Path(tempfile.mkdtemp(prefix="lr", dir="/dev/shm"))
            h = Hurried(root / "w", {"browser": options.browser, "window": options.window}, playwright, browser)
            wrong, steps = [], []
            try:
                h.start()
                h.start_round("form")
                play(h, h.tabs[0], Random(seed), wrong, steps)
                log = [[e["kind"], e.get("undoes") or e.get("detail", {}).get("values"), e["id"]] for e in h.mine()]
            except Exception:
                wrong.append(["driver", traceback.format_exc()[-900:]])
                log = []
            finally:
                h.close()
                shutil.rmtree(root, ignore_errors=True)
            print(json.dumps({"seed": seed, "browser": options.browser, "wrong": wrong, "steps": steps, "log": log}), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
