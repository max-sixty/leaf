"""New visitors to the shadow page while its site is replaced: across.py ORIGIN OUT

Waits for the run's `go`. Then one visitor comes every ten seconds, until 100 seconds after
the site names a new release. Each presses Save five seconds after the page is ready. Says
what each saw, and every time a page loaded again.
"""

import asyncio
import json
import os
import pathlib
import sys
import time
import urllib.request

from playwright.async_api import async_playwright

from visit import named

origin, out = sys.argv[1], pathlib.Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
WORDS = "() => { const p = document.querySelector('.demo-choice'); return p && !p.hidden && p.innerText.trim() ? p.innerText.trim() : null; }"
switched = None
began = time.time()


def say(*words):
    print(time.strftime("%H:%M:%S", time.gmtime()), *words, flush=True)


def release():
    ask = urllib.request.Request(origin + "/", method="HEAD", headers={"User-Agent": "Mozilla/5.0"})
    try:
        return urllib.request.urlopen(ask, timeout=20).headers.get("Leaf-Release")
    except Exception as error:
        say("front page:", str(error)[:100])


async def visitor(browser, name):
    context = await browser.new_context(viewport={"width": 1280, "height": 800})
    page = await context.new_page()
    seen = []
    t = lambda: round(time.time() - start, 1)
    start = time.time()
    page.on("framenavigated", lambda frame: frame == page.main_frame and seen.append((t(), "loaded")))
    page.on("pageerror", lambda error: seen.append((t(), "error " + str(error)[:160])))
    page.on("console", lambda each: each.type == "error" and seen.append((t(), "console " + each.text[:160])))
    page.on("response", lambda each: "/api/event" in each.url and seen.append((t(), f"{each.request.method} event {each.status}")))
    pressed = words = None
    try:
        answer = await page.goto(origin + "/examples/shadow-scale/", timeout=60000)
        seen.append((t(), "release " + (answer.headers.get("leaf-release") or "?")[:8]))
        await page.wait_for_function("() => document.body?.hasAttribute('data-lf-presented')", timeout=60000)
        await page.wait_for_timeout(5000)
        await page.get_by_role("button", name="Save scale").click(timeout=20000)
        pressed = t()
        seen.append((pressed, "pressed Save"))
        while t() < pressed + 90 and not words:
            await asyncio.sleep(0.1)
            try:
                words = await page.evaluate(WORDS)
            except Exception:
                continue
        seen.append((t(), "words: " + (words or "none in 90 s")[:60]))
        await asyncio.sleep(25)
        after = await page.evaluate(WORDS)
        if (after or None) != words:
            seen.append((t(), f"25 s later: {after and after[:60]}"))
    except Exception as error:
        seen.append((t(), "trouble " + str(error)[:200].replace("\n", " ")))
    if words is None or any(what == "loaded" for _, what in seen[1:]):
        await page.screenshot(path=out / f"{name}.png")
    say(name, "came", round(start - switched, 1) if switched else "before", json.dumps(seen))
    await context.close()


async def main():
    global switched
    old = await asyncio.to_thread(release)
    say("was", old and old[:8])
    while not named(os.environ["RUN_NAME"])[0]:
        await asyncio.sleep(3)
    begun, visits = time.time(), []
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        while time.time() < begun + 900 and not (switched and time.time() > switched + 100):
            visits.append(asyncio.create_task(visitor(browser, f"v{len(visits):02}")))
            for _ in range(5):
                await asyncio.sleep(2)
                now = await asyncio.to_thread(release)
                if now and now != old and not switched:
                    switched = time.time()
                    say("switched to", now[:8])
        await asyncio.gather(*visits)
        await browser.close()


asyncio.run(main())
