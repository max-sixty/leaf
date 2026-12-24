"""Load a page once at a phone's width: two pictures, its words and what overflows.

uv run --frozen python dev/trial/phone-round/glance.py URL OUT
"""

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

url, out = sys.argv[1], Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as play:
    browser = play.chromium.launch()
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
    )
    page = context.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("requestfailed", lambda r: errors.append(f"failed {r.resource_type}"))
    page.goto(url, wait_until="load")
    page.wait_for_timeout(2500)
    page.screenshot(path=out / "first.png")
    page.screenshot(path=out / "whole.png", full_page=True)
    seen = page.evaluate("""() => ({
      text: document.querySelector("main")?.innerText ?? document.body.innerText,
      wide: document.documentElement.scrollWidth, tall: document.documentElement.scrollHeight,
      pictures: [...document.images].map((i) => [i.alt, i.naturalWidth, i.clientWidth]),
      leaf: [...new Set([...document.querySelectorAll("main *")].map((n) => n.localName).filter((n) => n.startsWith("lf-")))]})""")
    browser.close()
(out / "text.txt").write_text(seen.pop("text"))
print(json.dumps({**seen, "errors": errors}, ensure_ascii=False, indent=1))
