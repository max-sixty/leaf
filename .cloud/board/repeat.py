"""Firefox's stuck card, the original act repeated: with the act's stills, and without.
    repeat.py BASE ENGINE STILLS(0|1) TIMES"""
import sys, tempfile
from pathlib import Path
import drive
from drive import HERE, Drive, WATCH
from leaf_dev.arms import choose_arms
from leaf_dev.browser import WINDOWS, launch, load, tab
from leaf_dev.serving import serving_source
base, engine, stills, times = sys.argv[1], sys.argv[2], sys.argv[3] == "1", int(sys.argv[4])
if not stills:
    Drive.still = lambda self, said: None
with tempfile.TemporaryDirectory() as name:
    scratch = Path(name); arms = choose_arms(base, scratch)
    for n in range(times):
        for arm in ("base", "head"):
            with serving_source(arms[arm].directory, HERE / "sort.html", scratch / f"{arm}-{n}") as address, launch(engine) as browser, tab(browser, WINDOWS["macbook"], motion="no-preference") as page:
                load(page, address); d = Drive(page, arm, engine, "macbook", f"rep{n}")
                page.evaluate(WATCH)
                d.show("#c8"); d.drag("c8", d.into("c17"), drop=False)
                d.note("held over c17", "c8", still=True)
                d.press("Escape", said="Escape while held", card="c8", still=True)
                page.mouse.up(); d.note("let go after Escape", "c8")
                d.drag("c8", (720, 5)); d.note("dropped above the board", "c8")
                d.show("#c8"); page.evaluate("__told.length = 0")
                d.drag("c8", d.into("c17")); d.note("dropped c8 on c17", "c8")
                print("   HELD", page.evaluate("document.querySelectorAll('.lf-ghost, .lf-inhand').length"), page.evaluate("__told").__str__()[:600], flush=True)
