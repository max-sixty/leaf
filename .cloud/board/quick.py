"""Chromium: c20 dropped on c30, then a click at once, as in drive.py's quick_hands.  quick.py BASE ENGINE"""
import sys, tempfile
from pathlib import Path
import drive
from drive import HERE, Drive
from leaf_dev.arms import choose_arms
from leaf_dev.browser import WINDOWS, launch, load, tab
from leaf_dev.serving import serving_source
SEE = "() => ({y: Math.round(scrollY), held: document.querySelectorAll('.lf-inhand').length, at: document.getElementById('c20').parentElement.id})"
with tempfile.TemporaryDirectory() as name:
    s = Path(name); arms = choose_arms(sys.argv[1], s)
    for n in range(3):
        for click in (True, False):
            for arm in ("base", "head"):
                with serving_source(arms[arm].directory, HERE / "sort.html", s / f"{arm}{n}{click}") as address, launch(sys.argv[2]) as b, tab(b, WINDOWS["macbook"], motion="no-preference") as page:
                    load(page, address); d = Drive(page, arm, sys.argv[2], "macbook", "quick")
                    d.show("#after", 0.9); y = page.evaluate("scrollY")
                    to = d.into("c30"); d.drag("c20", to, drop=False)
                    before = page.evaluate(SEE); page.mouse.up()
                    if click: page.mouse.click(700, 500)
                    page.wait_for_timeout(100); a = len(drive.log(page)); page.wait_for_timeout(1000)
                    print(f"[{arm}] click={click} y0={y:.0f} to={to} held:{before} after:{page.evaluate(SEE)} log {a} then {len(drive.log(page))}", flush=True)
