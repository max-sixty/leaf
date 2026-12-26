"""Does the agent hear a pick on a question it has settled?

    python3 dev/history_fuzz/settled.py [asked|restated|born]

A person opens a settled question in Chromium and picks another option. `asked`: the agent
settled it for what they chose in chat, as `lf-options` says to. `restated`: the same
version also marks the whole question `restated`. `born`: the page's first version has it
settled. Prints the event and whether `leaf wait` answers within 15 seconds."""

import json
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import driver
import world


def main():
    from playwright.sync_api import sync_playwright

    how = sys.argv[1] if len(sys.argv) > 1 else "restated"
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    w, source = h.w, h.source
    page = w.page / "index.html"

    def settle():
        source.chosen, source.settled = {"ob"}, {"opt"}

    try:
        w.leaf("page", "init", w.page)
        if how == "born":
            settle()
        page.write_bytes(source.files()["index.html"])
        w.url = w.leaf("server", "start", w.page).json["url"]
        if how != "born":
            w.leaf("page", "state", w.page)
            settle()
            source.restated = {"opt"} if how == "restated" else set()
            page.write_bytes(source.files()["index.html"])
        w.leaf("page", "state", w.page)
        with sync_playwright() as p:
            browser = p.chromium.launch()
            tab = browser.new_page()
            tab.goto(w.url)
            tab.locator("#opt .lf-options-settled, #opt summary, #opt [aria-expanded]").first.click()
            tab.locator("#oc").click()
            tab.wait_for_timeout(1500)
            ticked = tab.eval_on_selector_all("#opt lf-option[selected]", "all => all.map(o => o.id)")
            browser.close()
        for line in (w.page / "events.jsonl").read_text().splitlines():
            e = json.loads(line)
            if e["kind"] == "action":
                print(how, "| the page ticks", ticked, "| the log has", e["detail"], "attention", e["attention"])
        try:
            told = w.leaf("wait", w.page, timeout=15).json
            print(how, "| the agent hears", [e.get("detail") for b in told["batches"] for e in b["events"]])
        except AssertionError:
            print(how, "| the agent hears nothing in 15 s")
    finally:
        w.close()
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    world.preload()
    main()
