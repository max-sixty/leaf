"""Whether an export, opened from a file, can still read its data: URL when the request
carries Leaf's page header, in each engine."""

import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

page_file = Path(tempfile.mkdtemp()) / "export.html"
page_file.write_text("<!doctype html><title>x</title>")
with sync_playwright() as p:
    for engine in ("chromium", "firefox", "webkit"):
        browser = getattr(p, engine).launch()
        page = browser.new_page()
        page.goto(page_file.as_uri())
        print(
            engine,
            page.evaluate(
                "fetch('data:text/plain,hello', {headers: {'Leaf-Page': '/a/b'}}).then(r => r.text(), String)"
            ),
        )
        browser.close()
