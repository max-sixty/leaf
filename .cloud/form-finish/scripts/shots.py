"""shots.py OUT ROOT ARM PAGE[,PAGE] VIEW[,VIEW] [ENGINE]: a picture of each state of each page."""

import sys
import tempfile
from pathlib import Path

from leaf_dev.browser import Window, launch, load, settle, tab
from leaf_dev.serving import serving_source

HERE = Path(__file__).resolve().parent.parent / ".cloud/form-finish/pages"
VIEWS = {
    "1440": Window((1440, 900), False),
    "420": Window((420, 900), False),
    "390": Window((390, 844), True),
}
TURNS = {
    "emailtop": (['[name="face"][value="serif"]'], ['[name="button"][value="square"]']),
    "plan": (['[name="plan"][value="school"]', ("[name=teachers]", "12")], [("[name=teachers]", "8")]),
    "email": (['[name="face"][value="serif"]', '[name="button"][value="pill"]'], ['[name="button"][value="square"]', '[name="map"]']),
    "tickets": (['[name="ferry"][value="now"]', ("[name=ferry-note]", "Before the ferry changes over.")], [("[name=ferry-note]", "Before the clocks change.")]),
}


def turn(page, step):
    if isinstance(step, tuple):
        page.locator(step[0]).fill(step[1])
        page.keyboard.press("Tab")
        return
    box = page.locator(step).first
    label = box.locator("xpath=ancestor::label[1]")
    (label if label.count() else box).click()


def main():
    out, root, arm, pages, views = sys.argv[1:6]
    engine = sys.argv[6] if len(sys.argv) > 6 else "chromium"
    Path(out).mkdir(parents=True, exist_ok=True)
    with launch(engine) as browser:
        for name in pages.split(","):
            for view in views.split(","):
                with (
                    tempfile.TemporaryDirectory() as state,
                    serving_source(Path(root), HERE / f"{name}.html", Path(state)) as url,
                    tab(browser, VIEWS[view], scale=1) as page,
                ):
                    page.on("console", lambda m: m.type == "error" and print("console", m.text[:300]))
                    page.on("pageerror", lambda e: print("pageerror", str(e)[:300]))
                    load(page, url)
                    first, later = TURNS[name.split("-")[0]]
                    send = page.locator(
                        ".lf-playground-submit" if arm == "today" else "[data-lf-playground-submit]"
                    ).first

                    def snap(state, whole=False):
                        page.mouse.move(5, 5)
                        page.wait_for_timeout(300)
                        settle(page)
                        page.screenshot(
                            path=f"{out}/{name}-{view}-{state}-{engine}.png", full_page=whole
                        )

                    snap("0-first")
                    for step in first:
                        turn(page, step)
                    send.scroll_into_view_if_needed()
                    snap("1-before")
                    send.click()
                    page.wait_for_timeout(400)
                    snap("2-sent")
                    for step in later:
                        turn(page, step)
                    send.scroll_into_view_if_needed()
                    snap("3-changed")
                    back = page.locator(
                        ".lf-playground-reset" if arm == "today" else "[type=reset]"
                    )
                    if back.count():
                        back.first.click()
                        page.wait_for_timeout(400)
                        snap("4-back")
                        back.first.click()
                        page.wait_for_timeout(400)
                        snap("5-reset")
                    print("ok", name, view, engine, flush=True)


main()
