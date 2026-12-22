"""queue_shots.py OUT: the queue page with nothing chosen, Fix, Fix then a note, reloaded, taken back."""

import sys
import tempfile
from pathlib import Path

from leaf_dev.browser import Window, launch, load, settle, tab
from leaf_dev.serving import serving_source

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
source = Path(__file__).resolve().parent / "queue/queue.html"
with launch("chromium") as browser:
    for view, window in (("1280", Window((1280, 800), False)), ("390", Window((390, 844), True))):
        with (
            tempfile.TemporaryDirectory() as state,
            serving_source(Path("."), source, Path(state)) as url,
            tab(browser, window) as page,
        ):
            page.on("pageerror", lambda e: print("pageerror", str(e)[:300]))
            load(page, url)
            fix = page.locator('.decide:not([hidden]) [value="fix"]')
            note = page.locator(".decide:not([hidden]) textarea")

            def snap(state):
                page.mouse.move(5, 5)
                page.wait_for_timeout(400)
                settle(page)
                fix.scroll_into_view_if_needed()
                page.screenshot(path=str(out / f"queue-{view}-{state}.png"))
                host = page.locator("#ask-esc-4107")
                print(
                    view,
                    state,
                    page.locator("#progress").inner_text(),
                    fix.get_attribute("aria-pressed"),
                    host.get_attribute("data-lf-playground-chosen"),
                    host.get_attribute("data-lf-playground-edited"),
                    page.locator(".lf-playground-note").all_inner_texts(),
                )

            snap("1-nothing")
            fix.click()
            snap("2-fix")
            before = fix.bounding_box(), note.bounding_box()
            note.fill("Ask them for the metadata URL first.")
            page.wait_for_timeout(1500)
            assert (fix.bounding_box(), note.bounding_box()) == before
            snap("3-fix-then-note")
            page.reload()
            settle(page)
            snap("4-reloaded")
            fix.click()
            snap("5-note-sent")
            fix.click()
            snap("6-taken-back")
