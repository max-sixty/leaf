"""One picture of what the page says of its connection and what is saved, four seconds
after a pick went out on a connection that died without a word, with the Leaf menu open.

    LEAF_TREE=... python dev/send-path/pictures.py OUT.png"""

import sys

import ui
from cases import World, chrome, opened, show
from playwright.sync_api import sync_playwright

with sync_playwright() as playwright:
    world = World(playwright, "chromium")
    world.context = world.browser.new_context(viewport={"width": 1440, "height": 900})
    page = world.tab()
    world.until(lambda: world.count("news"), 8)
    opened(page)  # so what the menu loads is here before the connection goes
    ui.quiet(page)
    world.proxy.go_blackhole()
    world.proxy.stall_news()
    ui.pick(page, "br-cedar")
    opened(page)
    page.wait_for_timeout(3000)
    page.screenshot(path=sys.argv[1])
    show(page, "as pictured")
    print("   says", chrome(page)[:600], "log", world.made())
    world.close()
