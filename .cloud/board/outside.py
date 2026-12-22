"""Drag past the window's foot: on the board, and on a plain page that only captures.
    outside.py ENGINE"""
import sys, tempfile
from pathlib import Path
from drive import HERE, Drive, moves
from leaf_dev.browser import WINDOWS, launch, load, tab
from leaf_dev.serving import serving_source
engine = sys.argv[1]
HEAR = """() => { globalThis.__p = []; for (const t of ["pointermove","pointerup","pointercancel","lostpointercapture"])
  addEventListener(t, (e) => { __p.push(`${t} ${Math.round(e.clientX)},${Math.round(e.clientY)} b${e.buttons}`); }, true); }"""
PLAIN = "<!doctype html><body style='margin:0;height:3000px'><button id=g style='position:absolute;left:440px;top:460px'>grip</button><script>g.onpointerdown = (e) => g.setPointerCapture(e.pointerId)</script>"
with launch(engine) as browser:
    with tab(browser, WINDOWS["macbook"], motion="no-preference") as page:
        page.set_content(PLAIN); page.evaluate(HEAR); print(engine, page.viewport_size)
        for foot in (890, 899, 905, 940):
            page.evaluate("__p.length=0"); page.mouse.move(455, 470); page.mouse.down()
            for n in range(1, 5): page.mouse.move(455 + 60 * n, 470 + (foot - 470) * n / 4)
            page.mouse.up(); page.wait_for_timeout(200); print("  plain", foot, page.evaluate("__p"))
            page.mouse.move(100, 100); page.mouse.up()
    with tempfile.TemporaryDirectory() as s:
        for foot in (890, 940):
            with serving_source(Path.cwd(), HERE / "sort.html", Path(s) / str(foot)) as address, tab(browser, WINDOWS["macbook"], motion="no-preference") as page:
                load(page, address); page.evaluate(HEAR); d = Drive(page, "head", engine, "macbook", "out")
                d.show("#c8"); page.evaluate("__p.length=0")
                d.drag("c8", (720, foot)); d.note(f"dropped at y={foot}", "c8")
                print("   held", page.evaluate("document.querySelectorAll('.lf-ghost, .lf-inhand').length"), page.evaluate("__p.slice(-5)"))
                page.mouse.move(700, 400); page.wait_for_timeout(300); d.note("pointer back inside", "c8")
                print("   held", page.evaluate("document.querySelectorAll('.lf-ghost, .lf-inhand').length"), page.evaluate("__p.slice(-3)"))
