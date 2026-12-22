"""shots2.py OUT ROOT: the wrapper-only page through press, reload, change and undo, and how
much of what the controls change stays in view on a phone while a control is moved."""

import json
import sys
import tempfile
from pathlib import Path

from leaf_dev.browser import Window, launch, load, settle, tab
from leaf_dev.serving import serving_source

HERE = Path(__file__).resolve().parent.parent / ".cloud/form-finish/pages"
out, root = Path(sys.argv[1]), Path(sys.argv[2])
arm = sys.argv[3]
out.mkdir(parents=True, exist_ok=True)
PHONE = Window((390, 844), True)
DESK = Window((1440, 900), False)

VIEW = """() => {
  const pg = document.querySelector('lf-playground');
  const mail = pg.querySelector('.mail').getBoundingClientRect();
  const deck = pg.querySelector(':scope > form:not(.lf-playground-form)') ?? pg.querySelector('.lf-playground-controls');
  const d = deck.getBoundingClientRect();
  const sticky = getComputedStyle(deck).position === 'sticky';
  const panel = [...document.querySelectorAll('.lf-floating')].map(e => e.getBoundingClientRect())[0];
  const top = Math.max(mail.top, sticky ? d.bottom : 0, 0);
  const foot = Math.min(mail.bottom, innerHeight);
  return { deck: Math.round(d.height), deckTop: Math.round(d.top), sticky,
    mail: Math.round(mail.height), mailInView: Math.max(0, Math.round(foot - top)),
    window: innerHeight, panelTop: panel && Math.round(panel.top),
    wide: document.documentElement.scrollWidth - innerWidth };
}"""


def serve(name):
    return serving_source(root, HERE / f"{name}.html", Path(tempfile.mkdtemp()))


with launch("chromium") as browser:
    if arm == "new":
        for view, window in (("1440", DESK), ("390", PHONE)):
            with serve("release-new") as url, tab(browser, window) as page:
                load(page, url)

                def snap(state):
                    page.mouse.move(5, 5)
                    page.wait_for_timeout(300)
                    settle(page)
                    page.locator("form").first.scroll_into_view_if_needed()
                    page.screenshot(path=str(out / f"release-{view}-{state}.png"))
                    print(view, state, page.locator("[data-lf-playground-submit]").first.inner_text())

                snap("0-first")
                page.get_by_label("Hold it until both are right").check()
                page.locator("[data-lf-playground-submit]").click()
                page.wait_for_timeout(400)
                snap("1-pressed")
                page.reload()
                settle(page)
                snap("2-reloaded")
                page.get_by_label("Ship it, and hide").check()
                snap("3-changed")
                page.get_by_label("Hold it until both are right").check()
                page.locator("[data-lf-playground-submit]").click()
                page.wait_for_timeout(400)
                snap("4-undone")
    for name in (f"emailtop-{arm}", f"email-{arm}"):
        with serve(name) as url, tab(browser, PHONE) as page:
            load(page, url)
            slider = page.locator('[name="heading"]')
            slider.evaluate("e => e.scrollIntoView({block: 'center', behavior: 'instant'})")
            for part, target in (("heading", '[name="heading"]'), ("button", '[name="button"][value="pill"]')):
                spot = page.locator(target)
                (spot if part == "heading" else spot.locator("xpath=ancestor::label[1]")).tap()
                settle(page)
                page.screenshot(path=str(out / f"{name}-390-{part}.png"))
                print(name, part, json.dumps(page.evaluate(VIEW)))
            page.locator(".mail .go").evaluate("e => e.scrollIntoView({block: 'center', behavior: 'instant'})")
            settle(page)
            page.screenshot(path=str(out / f"{name}-390-scrolled.png"))
            print(name, "scrolled", json.dumps(page.evaluate(VIEW)))
