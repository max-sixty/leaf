"""phone.py OUT ARM[,ARM] PAGE[,PAGE]: the phone arrangements at 390 by 844, state by state.

Arms: `now` is the sheet as it stands; any other name is `.tmp/phone-NAME.css`, laid over it."""

import json
import sys
import tempfile
from pathlib import Path

from leaf_dev.browser import Window, launch, load, settle, tab
from leaf_dev.serving import serving_source

TMP = Path(__file__).resolve().parent
PAGES = TMP.parent / ".cloud/form-finish/pages"
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
# What is moved first, what that changes, the last setting, and a text box if there is one.
CASES = {
    "ebike-new": ('[name="miles"]', "#advice", "#q-budget", None),
    "photo-new": ('[name="light"]', "figure", "#zoom", None),
    "walk-new": ('[name="pace"]', "#total", "#note", "textarea"),
    "emailtop-new": ('[name="heading"]', ".mail h3", "#map", None),
}
SEEN = """([setting, result]) => {
  const seen = node => {
    const box = node.getBoundingClientRect(); let hit = 0, all = 0;
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
      const x = box.left + (i + .5) * box.width / 10, y = box.top + (j + .5) * box.height / 10;
      all++; const at = document.elementFromPoint(x, y);
      if (at && (node.contains(at) || at.contains(node))) hit++;
    }
    return Math.round(100 * hit / all);
  };
  const deck = document.querySelector('lf-playground > form');
  const box = deck.getBoundingClientRect(), foot = deck.querySelector('footer')?.getBoundingClientRect();
  const button = deck.querySelector('[data-lf-playground-submit]');
  return { setting: seen(document.querySelector(setting)), result: seen(document.querySelector(result)),
    button: seen(button), deck: [Math.round(box.top), Math.round(box.bottom)],
    fields: foot && Math.round(foot.top - box.top), scrolls: deck.scrollHeight > deck.clientHeight,
    wide: document.documentElement.scrollWidth - innerWidth };
}"""

with launch("chromium") as browser:
    for name in sys.argv[3].split(","):
        first, result, last, box = CASES[name]
        for arm in sys.argv[2].split(","):
            with (
                tempfile.TemporaryDirectory() as state,
                serving_source(Path("."), PAGES / f"{name}.html", Path(state)) as url,
                tab(browser, Window((390, 844), True)) as page,
            ):
                load(page, url)
                if arm != "now":
                    page.add_style_tag(content=(TMP / f"phone-{arm}.css").read_text())
                    settle(page)

                def snap(state):
                    page.wait_for_timeout(300)
                    settle(page)
                    page.screenshot(path=str(out / f"{name}-{arm}-{state}.png"))
                    print(name, arm, state, json.dumps(page.evaluate(SEEN, [first, result])), flush=True)

                snap("1-arrive")
                page.locator("lf-playground").evaluate(
                    "e => scrollTo({top: scrollY + e.getBoundingClientRect().top - 8, behavior: 'instant'})"
                )
                snap("2-rest")
                slider = page.locator(first)
                spot = slider.bounding_box()
                page.touchscreen.tap(spot["x"] + spot["width"] * 0.8, spot["y"] + spot["height"] / 2)
                snap("3-changed")
                page.locator(last).evaluate("e => e.scrollIntoView({block: 'nearest', behavior: 'instant'})")
                snap("4-last-setting")
                page.mouse.wheel(0, 0)
                page.evaluate("scrollBy({top: 700, behavior: 'instant'})")
                snap("5-result-below")
                if box:
                    page.locator(box).focus()
                    page.set_viewport_size({"width": 390, "height": 508})
                    settle(page)
                    page.keyboard.type("Vegetarian")
                    snap("6-keyboard")
