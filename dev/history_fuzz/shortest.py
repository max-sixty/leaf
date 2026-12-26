"""The faults that hurried.py met, each as the fewest steps, played by name.

    python dev/history_fuzz/shortest.py NAME [--browser firefox] [--times 3]

Each says `fault` with what stood wrong, or `held`. HISTORY_FUZZ_COPIES=PATH plays it on
another checkout of Leaf."""

import argparse
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from hurried import Hurried
from playwright.sync_api import sync_playwright


class Kind:
    """The numbers of a step, all of them answering `of` with one thing."""

    def __init__(self, what):
        self.what = what

    def of(self, _):
        return self.what

    def chance(self, _):
        return False


def undone_setting(h, tab):
    """Pick a setting in a playground, undo it before the server has answered, and reload."""
    tab.context.set_offline(True)
    h.act_form(tab, Kind("take"))
    h.pump(60)
    h.undo(tab)
    h.pump(60)
    tab.context.set_offline(False)
    h.settle()
    h.pump(2500)
    before = [e["kind"] for e in h.mine()]
    tab.page.reload()
    h.pump(1500)
    h.settle()
    after = [(e["kind"], e.get("detail", {}).get("values")) for e in h.mine()]
    return len(after) > len(before) and ["the log before the reload", before, "after it", after, "the form shows", tab.js("fz.page().form")]


def undone_words(h, tab):
    """Type in a playground's field, undo it before the server has answered, and reload."""
    tab.context.set_offline(True)
    h.act_form(tab, Kind("words"))
    h.pump(60)
    h.undo(tab)
    h.pump(60)
    tab.context.set_offline(False)
    h.settle()
    h.pump(2500)
    tab.page.reload()
    h.pump(1500)
    h.settle()
    kept = {k: v["text"] for k, v in h.drafts().items()}
    return kept and ["the comment box holds", kept, "the form shows", tab.js("fz.page().form")]


PLAYS = {"undone-setting": undone_setting, "undone-words": undone_words}


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("name", choices=list(PLAYS))
    ask.add_argument("--browser", choices=["chromium", "firefox", "webkit"], default="chromium")
    ask.add_argument("--window", choices=["wide", "phone"], default="wide")
    ask.add_argument("--times", type=int, default=3)
    options = ask.parse_args()
    found = 0
    with sync_playwright() as playwright:
        browser = getattr(playwright, options.browser).launch()
        for _ in range(options.times):
            root = Path(tempfile.mkdtemp(prefix="lq", dir="/dev/shm"))
            h = Hurried(root / "w", {"browser": options.browser, "window": options.window}, playwright, browser)
            try:
                h.start()
                h.start_round(options.name)
                wrong = PLAYS[options.name](h, h.tabs[0])
            finally:
                h.close()
                shutil.rmtree(root, ignore_errors=True)
            found += bool(wrong)
            print("fault" if wrong else "held", *(wrong or []), flush=True)
        browser.close()
    print(f"{found} of {options.times}")
    sys.exit(bool(found))


if __name__ == "__main__":
    main()
