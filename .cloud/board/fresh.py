"""What a fresh user met, on both versions: undo of a question's card, a grip inside a
selection, a card's height as its grip is hovered.  fresh.py BASE ENGINE"""
import sys, tempfile
from pathlib import Path
from drive import HERE, Drive
from leaf_dev.arms import choose_arms
from leaf_dev.browser import WINDOWS, launch, load, tab
from leaf_dev.serving import serving_source
H = "() => [...document.querySelectorAll('lf-card')].slice(0,6).map((c) => Math.round(c.getBoundingClientRect().height))"
with tempfile.TemporaryDirectory() as s, launch(sys.argv[2]) as b:
    s = Path(s); arms = choose_arms(sys.argv[1], s)
    for arm in ("head",):
        with serving_source(arms[arm].directory, HERE / "mixed.html", s / f"p{arm}") as address, tab(b, WINDOWS["macbook"], motion="no-preference") as page:
            load(page, address); d = Drive(page, arm, sys.argv[2], "macbook", "fresh")
            d.show("#plan", 0.05); page.mouse.move(5, 5); page.wait_for_timeout(400)
            print(arm, "heights at rest", page.evaluate(H))
            page.mouse.move(*d.grab("c2")); page.wait_for_timeout(900); print(arm, "grip hovered  ", page.evaluate(H))
            page.mouse.move(5, 5); page.wait_for_timeout(500)
            d.drag("c3", d.into("c21")); d.note("c3 to This week", "c3")
            d.press("Control+z", card="c3")
            d.show("#plan", 0.05)
            x, y = d.grab("c4", words=True); page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x + 90, y + 150, steps=8); page.mouse.up(); page.wait_for_timeout(500)
            print(arm, "selected", len(page.evaluate("String(getSelection())")))
            for n in range(2):
                d.drag("c5", d.into("c22")); d.note(f"grip of c5 inside the selection, try {n}", "c5")
