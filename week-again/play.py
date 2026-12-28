"""Play one person's acts on several checkouts of Leaf, in three browsers, and count fails.

    LEAF_TREES=old=/path,main=/path uv run --project /path/main python week-again/play.py \
        [--tries 4] [--browsers chromium,firefox,webkit] [--cases card,table] [--raw]

Each checkout serves its own copy of each page. Each try opens a fresh browser context.
A case answers None when the act did what the person needs, or what went wrong.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from playwright.sync_api import sync_playwright

TREES = dict(p.split("=", 1) for p in os.environ["LEAF_TREES"].split(","))
WORK = Path(os.environ.get("LEAF_WORK") or tempfile.mkdtemp(prefix="leaf-week-again-"))
ENV = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "CODEX"))}
DESKTOP = {"width": 1500, "height": 950}
PHONE = {"width": 390, "height": 844}


def doc(body, style=""):
    return (
        "<!doctype html><html lang='en'><head><title>Page</title>"
        f"<style>{style}</style></head><body>{body}</body></html>"
    )


LINE = "The nightly import reads every gauge file once and writes one row for each station."
CARD_CSS = (
    "body{margin:0;font:16px sans-serif}"
    "#card{width:340px;box-sizing:border-box;margin:120px auto;padding:16px;border:1px solid #999}"
)
CARD = "<div id='card'><h1 id='title'>Sign in</h1><p id='words'>Use the address you gave us.</p></div>"
TABLE = (
    f"<main class='layout-column'><h1 id='top'>Sizes</h1><p id='before'>{LINE}</p>"
    "<table id='sizes'><tr><th id='h1'>Name</th><td id='d1'>Small</td></tr>"
    "<tr><th id='h2'>Width</th><td id='d2'>40 px</td></tr></table>"
    f"<p id='after'>{LINE}</p></main>"
)
# Words in a bare `div`, which is no text block of its own, as CHIPS' are.
BADGE = (
    f"<main style='max-width:1200px;margin:40px auto'><p id='before'>{LINE}</p>"
    "<div style='width:90px;margin-left:200px;padding:4px;border:1px solid' id='badge'>Overdue</div>"
    f"<p id='after'>{LINE}</p></main>"
)
WIDE = (
    "<main style='margin:40px 20px'><table id='wide' style='width:1400px;table-layout:fixed'><tr>"
    + "".join(f"<td id='c{i}' style='width:100px'>Col {i}</td>" for i in range(14))
    + "</tr></table></main>"
)
CHIPS = (
    f"<main style='margin:16px'><p id='before'>{LINE}</p><div style='display:flex;gap:8px'>"
    + "".join(
        f"<div id='chip{i}' style='width:46px;border:1px solid;font-size:13px'>{w}</div>"
        for i, w in enumerate(("New", "Old", "Late", "Paid", "Lost"))
    )
    + f"</div><p id='after'>{LINE}</p></main>"
)
NUMBER = (
    f"<main style='max-width:1200px;margin:40px auto'><p id='before'>{LINE}</p>"
    "<p id='number' style='width:40px;margin:120px 0 120px 560px'>4172</p>"
    f"<p id='after'>{LINE}</p></main>"
)
ICON = (
    f"<main style='max-width:1200px;margin:40px auto'><p id='before'>{LINE}</p>"
    "<svg id='icon' width='60' height='60' viewBox='0 0 60 60' style='display:block;margin-left:560px'>"
    "<circle cx='30' cy='30' r='28' fill='#c33'/></svg>"
    f"<p id='after'>{LINE}</p></main>"
)


def settle(page, ms=350):
    page.wait_for_timeout(ms)


def say(page, words="Make this bigger"):
    page.keyboard.press("c")
    settle(page, 500)
    page.keyboard.type(words, delay=25)
    settle(page, 150)
    page.keyboard.press("Enter")
    settle(page, 900)


def viewing(*wanted, absent=()):
    """A comment on the whole page names every one of `wanted` as on the screen."""

    def play(page, served):
        page.mouse.move(700, 600, steps=4)
        say(page)
        comment = [e for e in served.events() if e["kind"] == "comment"][-1]
        got = comment.get("viewing", [])
        missing = [i for i in wanted if i not in got]
        extra = [i for i in absent if i in got]
        return (f"missing {missing}" if missing else "") + (f" extra {extra}" if extra else "") or None

    return play


def ring(page, box, grow_x, grow_y):
    """Draw a loose ring round a box, as a hand does."""
    import math

    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    rx, ry = box["width"] / 2 + grow_x, box["height"] / 2 + grow_y
    at = lambda i: (cx + rx * math.cos(i * math.pi / 16), cy + ry * math.sin(i * math.pi / 16))
    page.mouse.move(*at(0), steps=3)
    page.mouse.down()
    for i in range(1, 33):
        page.mouse.move(*at(i))
        page.wait_for_timeout(8)
    page.mouse.up()
    settle(page, 500)


def ringed(selector, words, grow_x=90, grow_y=24):
    """A ring drawn round something records the words it stands over (`says`)."""

    def play(page, served):
        box = page.locator(selector).bounding_box()
        page.keyboard.press("w")
        settle(page)
        ring(page, box, grow_x, grow_y)
        page.keyboard.type("Bigger", delay=25)
        settle(page, 200)
        page.keyboard.press("Enter")
        settle(page, 900)
        comments = [e for e in served.events() if e["kind"] == "comment" and e.get("drawing")]
        if not comments:
            return "no drawing was sent"
        says = comments[-1]["drawing"].get("says", "")
        return None if words in says else f"says {says!r}"

    return play


def column_page(first="", side="left:40px", width=260):
    """One narrow column at a side of a wide window, long enough to scroll."""
    items = "".join(
        f"<h2 id='h{i}'>Step number {i}</h2><p id='p{i}'>Reading {i} of the {i * 37}th gauge says "
        f"{i * 91} litres, and station {i * 13} agrees with it to within {i} parts.</p>"
        for i in range(1, 40)
    )
    return doc(
        f"<main style='position:relative;width:{width}px;{side.replace('left:', 'margin-left:')}'>{first}{items}</main>",
        "body{margin:0;font:16px sans-serif}",
    )


def kept(page, served):
    """A new version adds words above what they read: the line they read stays put."""
    page.mouse.move(900, 500, steps=4)
    for _ in range(5):
        page.keyboard.press("d")
        settle(page, 450)
    top = "() => { for (const p of document.querySelectorAll('p[id^=p]')) { const r = p.getBoundingClientRect(); if (r.top > 100) return [p.id, r.top]; } }"
    name, was = page.evaluate(top)
    served.write(column_page("".join(f"<p id='new{i}'>{LINE} {LINE}</p>" for i in range(4))))
    page.wait_for_selector("#new0", state="attached", timeout=15000)
    settle(page, 900)
    now = page.evaluate("i => document.getElementById(i).getBoundingClientRect().top", name)
    return None if abs(now - was) < 25 else f"{name} moved {round(now - was)} px"


def walked(page, served):
    """`t` from the middle of a narrow column goes on from there, not from the top."""
    for i in (2, 24, 36):
        served.leaf("thread", "create", served.dir, "--title", f"About {i}", "--text", "Is this right?", "--element", f"p{i}")
    settle(page, 900)
    page.mouse.move(900, 500, steps=4)
    for _ in range(3):
        page.keyboard.press("d")
        settle(page, 450)
    at = "() => [...document.querySelectorAll('p[id^=p]')].filter((p) => { const r = p.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }).map((p) => +p.id.slice(1))"
    before = page.evaluate(at)
    page.keyboard.press("t")
    settle(page, 1200)
    after = page.evaluate(at)
    return None if 24 in after else f"read {before[0]} to {before[-1]}, then showed {after[0]} to {after[-1]}"


def returned(width):
    """They follow a link away, a new version adds words above, and Back returns to the line."""

    def play(page, served):
        page.mouse.move(900, 500, steps=4)
        for _ in range(5):
            page.keyboard.press("d")
            settle(page, 450)
        top = "() => { for (const p of document.querySelectorAll('p[id^=p]')) { const r = p.getBoundingClientRect(); if (r.top > 100) return [p.id, r.top]; } }"
        name, was = page.evaluate(top)
        settle(page, 600)
        page.goto("data:text/html,<p>Another site</p>")
        served.write(column_page("".join(f"<p id='new{i}'>{LINE} {LINE}</p>" for i in range(4)), width=width))
        settle(page, 1500)
        page.go_back()
        page.wait_for_selector("#new0", state="attached", timeout=15000)
        settle(page, 1500)
        now = page.evaluate("i => document.getElementById(i).getBoundingClientRect().top", name)
        return None if abs(now - was) < 25 else f"{name} moved {round(now - was)} px"

    return play


CASES = {
    "card": (doc(CARD, CARD_CSS), DESKTOP, viewing("title", "words")),
    "table": (doc(TABLE), DESKTOP, viewing("before", "h1", "d1", "h2", "d2", "after")),
    "badge": (doc(BADGE), DESKTOP, viewing("before", "badge", "after")),
    "number": (doc(NUMBER), DESKTOP, viewing("before", "number", "after")),
    "wide-table": (doc(WIDE), DESKTOP, viewing(*(f"c{i}" for i in range(14)))),
    "icon": (doc(ICON), DESKTOP, viewing("before", "icon", "after")),
    "phone-chips": (doc(CHIPS), PHONE, viewing("before", *(f"chip{i}" for i in range(5)), "after")),
    "phone-labels": (doc(CHIPS.replace("<div id", "<p id").replace("</div><", "</p><").replace("</p><p id='after'", "</div><p id='after'")), PHONE, viewing("before", *(f"chip{i}" for i in range(5)), "after")),
    "wide-words": (doc(f"<main><p id='a'>{LINE * 9}</p></main>"), DESKTOP, viewing("a")),
    "ring-badge": (doc(BADGE), DESKTOP, ringed("#badge", "Overdue")),
    "ring-card": (doc(CARD, CARD_CSS), DESKTOP, ringed("#card", "Sign in", 40, 24)),
    "ring-number": (doc(NUMBER), DESKTOP, ringed("#number", "4172", 80, 24)),
    "kept-place": (column_page(), DESKTOP, kept),
    "walk": (column_page(), DESKTOP, walked),
    "back": (column_page(), DESKTOP, returned(260)),
    "back-wide": (column_page(width=1200), DESKTOP, returned(1200)),
}


class Served:
    def __init__(self, tree, name, html):
        self.tree = Path(TREES[tree])
        self.env = ENV | {"XDG_STATE_HOME": str(WORK / f"state-{tree}")}
        self.dir = Path(tempfile.mkdtemp(prefix=f"{tree}-{name}-", dir=WORK)) / "page"
        self.leaf("page", "init", self.dir)
        self.write(html)
        self.leaf("page", "stamp", self.dir, "--text", "First version")
        self.html = html
        self.url = self.leaf("server", "start", self.dir, "--lifetime", "persistent")["url"]

    def leaf(self, *args):
        run = subprocess.run(
            [self.tree / "bin/leaf", *map(str, args)], env=self.env, capture_output=True, text=True
        )
        if run.returncode:
            raise RuntimeError(f"leaf {args[:2]}: {run.stdout[-400:]} {run.stderr[-400:]}")
        try:
            return json.loads(run.stdout)
        except ValueError:
            return [json.loads(line) for line in run.stdout.splitlines() if line.strip()]

    def write(self, html):
        draft = self.dir / "index.html.tmp"
        draft.write_text(html)
        draft.replace(self.dir / "index.html")

    def events(self):
        got = self.leaf("page", "events", self.dir)
        return got if isinstance(got, list) else [got]

    def stop(self):
        self.leaf("server", "stop", self.dir)


def job(args):
    tree, browser, case, tries = args
    html, size, play = CASES[case]
    results = []
    served = None
    try:
        with sync_playwright() as pw:
            launched = getattr(pw, browser).launch()
            for _ in range(tries):
                served = Served(tree, case, html)
                context = launched.new_context(viewport=size, reduced_motion="reduce")
                page = context.new_page()
                try:
                    page.goto(served.url)
                    page.wait_for_selector(".lf-floating-panel", state="attached")
                    settle(page, 1200)
                    results.append(play(page, served))
                except Exception as error:
                    results.append(f"STOPPED {str(error)[:200]}")
                context.close()
                served.stop()
            launched.close()
    except Exception as error:
        results.append(f"STOPPED {str(error)[:300]}")
    return tree, browser, case, results


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--tries", type=int, default=4)
    ask.add_argument("--browsers", default="chromium,firefox,webkit")
    ask.add_argument("--cases", default=",".join(CASES))
    ask.add_argument("--jobs", type=int, default=4)
    ask.add_argument("--raw", action="store_true")
    a = ask.parse_args()
    browsers, cases = a.browsers.split(","), a.cases.split(",")
    jobs = [(t, b, c, a.tries) for c in cases for t in TREES for b in browsers]
    table = defaultdict(dict)
    with ProcessPoolExecutor(a.jobs) as pool:
        for tree, browser, case, got in pool.map(job, jobs):
            stopped = sum(str(r).startswith("STOPPED") for r in got)
            fails = sum(r is not None for r in got) - stopped
            table[case][tree, browser] = f"{fails}/{len(got)}" + (f" ({stopped} stopped)" if stopped else "")
            if a.raw or stopped:
                print(case, tree, browser, got, file=sys.stderr)
    print("| case | " + " | ".join(f"{t} {b}" for t in TREES for b in browsers) + " |")
    print("|---|" + "---|" * (len(TREES) * len(browsers)))
    for case, row in table.items():
        print(f"| {case} | " + " | ".join(row[t, b] for t in TREES for b in browsers) + " |")


if __name__ == "__main__":
    main()
