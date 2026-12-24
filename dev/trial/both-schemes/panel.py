"""Open Leaf's panel on one page in a dark browser and a light one, and picture it.

    uv run --frozen --with numpy --with pillow python dev/trial/both-schemes/panel.py URL OUT

Run it on a copy of the page. It presses the leaf button, starts a comment on the page's
first paragraph, and judges what shows as `look.py` does.
"""

import json
import sys
from pathlib import Path

from look import judge
from playwright.sync_api import sync_playwright

url, out = sys.argv[1], Path(sys.argv[2])
with sync_playwright() as play:
    browser = play.chromium.launch()
    for scheme in ("dark", "light"):
        context = browser.new_context(
            viewport={"width": 1440, "height": 900}, color_scheme=scheme
        )
        page = context.new_page()
        page.set_default_timeout(8000)
        page.goto(url, wait_until="load")
        page.wait_for_timeout(1500)
        page.locator("main p").first.click(click_count=3)
        page.wait_for_timeout(300)
        page.keyboard.press("c")
        page.wait_for_timeout(500)
        page.keyboard.type("Is this right?")
        page.wait_for_timeout(500)
        page.screenshot(path=out / f"comment-{scheme}.png")
        page.keyboard.press("Control+Enter")
        page.wait_for_timeout(1200)
        page.screenshot(path=out / f"panel-{scheme}.png")
        seen = judge(page, None)
        faint = [(f["contrast"], f["text"][:40]) for f in seen["faint"] if f["shows"]]
        print(scheme, seen["ground"], {k: len(v) for k, v in seen["schemes"].items()},
              json.dumps(faint, ensure_ascii=False))  # fmt: skip
        context.close()
    browser.close()
