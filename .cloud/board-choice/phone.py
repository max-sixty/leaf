"""phone.py TODAY_URL NEW_URL: draw page/*-phone.png, a card held over Fix now at 390 px."""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for name, url in zip(("today", "new"), sys.argv[1:]):
        page = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True).new_page()
        page.goto(url)
        grip = page.locator("#report-14 .lf-grip")
        grip.evaluate("e => scrollBy(0, e.getBoundingClientRect().top - 90)")
        page.wait_for_timeout(500)
        box = grip.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        send = page.context.new_cdp_session(page).send
        touch = lambda kind, *points: send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": a, "y": b} for a, b in points]})
        touch("touchStart", (x, y))
        page.wait_for_timeout(250)
        for i in range(1, 13):
            touch("touchMove", (x - 60 * i / 12, y + 265 * i / 12))
            page.wait_for_timeout(16)
        page.wait_for_timeout(500)
        page.screenshot(path=HERE / f"page/{name}-phone.png", clip={"x": 0, "y": 0, "width": 390, "height": 560})
        touch("touchCancel")
        page.context.close()
    browser.close()
