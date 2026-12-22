"""What the page says of its connection and what is saved, in its banner and its menu: 4 s
and 20 s after a pick went out on a connection that died without a word, and 5 s after the
page's reads reached its server again.

    LEAF_TREE=... python dev/send-path/pictures.py DIRECTORY PREFIX"""

import sys
from pathlib import Path

import ui
from cases import World, chrome, opened, show
from playwright.sync_api import sync_playwright

out, prefix = Path(sys.argv[1]), sys.argv[2]
with sync_playwright() as playwright:
    for surface in ("banner", "menu"):
        world = World(playwright, "chromium")
        world.context = world.browser.new_context(viewport={"width": 1000, "height": 700}, device_scale_factor=1)
        page = world.tab()
        world.until(lambda world=world: world.count("news"), 8)
        opened(page)  # so what the menu loads is here before the connection goes
        ui.quiet(page)
        world.proxy.go_blackhole()
        world.proxy.stall_news()
        ui.pick(page, "br-cedar")
        if surface == "menu":
            opened(page)
        for state, wait in (("4s", 4000), ("20s", 16_000), ("reconnected", 5000)):
            if state == "reconnected":
                world.proxy.heal()
                reached = world.until(lambda page=page: ui.snap(page)["reach"]["reach"] == "reached", 90)
                print("   reached after", reached, "s")
            page.wait_for_timeout(wait)
            page.screenshot(path=out / f"{prefix}-{surface}-{state}.png")
            show(page, f"{prefix} {surface} {state}")
            print("   says", chrome(page)[:400], "log", world.made())
        world.close()
