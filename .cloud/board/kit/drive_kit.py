"""Try Effect UI's own SortableGroup on a plain page in three engines."""

import subprocess
from pathlib import Path

from leaf_dev.browser import WINDOWS, launch, tab

HERE = Path(__file__).parent
STYLE = """body{margin:0;font:15px/1.5 sans-serif}header{height:300px}footer{height:900px}
.board{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;padding:8px}
ul{list-style:none;margin:0;padding:0;min-height:80px;background:#f4f3ee}
li{border:1px solid #ddd;padding:12px;margin:0 0 8px;background:#fff;min-height:70px}
li[data-dragging]{translate:var(--sortable-drag-x,0) var(--sortable-drag-y,0);opacity:.7}
li[data-drop-position=before]{box-shadow:0 -3px #06c}li[data-drop-position=after]{box-shadow:0 3px #06c}
button{float:right;width:30px;height:30px}"""
FOCUS = "() => { const a = document.activeElement; return (a.closest('li')?.id ?? '') + ' ' + a.localName; }"


def main() -> None:
    bundle = subprocess.run(
        ["node_modules/.bin/esbuild", str(HERE / "board.mjs"), "--bundle", "--format=esm", "--minify", "--platform=browser"],
        capture_output=True, text=True, check=True,
    ).stdout
    html = f"<!doctype html><meta charset=utf-8><style>{STYLE}</style><header>above <a id=a href=#x>link</a></header><div id=app></div><footer><a id=b href=#y>below</a></footer><script type=module>{bundle.replace('</script', '<\\/script')}</script>"
    page_file = HERE / "kit.html"
    page_file.write_text(html)
    print("bundle", len(bundle))
    for engine in ("chromium", "firefox", "webkit"):
        with launch(engine) as browser, tab(browser, WINDOWS["macbook"], motion="no-preference") as page:
            page.on("pageerror", lambda e: print("   ERROR", str(e)[:300]))
            page.goto(page_file.as_uri())
            page.wait_for_selector("#c30")

            def centre(selector):
                box = page.locator(selector).bounding_box()
                return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

            def note(said):
                page.wait_for_timeout(300)
                print(f"  [{engine}] {said} | y={page.evaluate('Math.round(scrollY)')} focus={page.evaluate(FOCUS)} moved={page.evaluate('moved')} status={page.locator('.status').inner_text()!r}")

            def drag(card, to, drop=True, steps=10, pause=12):
                x, y = centre(f"#{card} button")
                tx, ty = centre(f"#{to}")
                page.mouse.move(x, y)
                page.mouse.down()
                for n in range(1, steps + 1):
                    page.mouse.move(x + (tx - x) * n / steps, y + (ty - y) * n / steps)
                    page.wait_for_timeout(pause)
                if drop:
                    page.mouse.up()

            page.evaluate("scrollTo(0, 700)")
            page.wait_for_timeout(200)
            drag("c8", "c17")
            note("dragged c8 onto c17 from y=700")
            page.keyboard.press("Enter")
            note("then Enter")
            page.keyboard.press("Escape")
            drag("c9", "c28", steps=2, pause=0)
            note("fast drag, two columns")
            page.keyboard.press("Tab")
            note("then Tab")
            drag("c10", "c19", drop=False)
            page.keyboard.press("Escape")
            note("Escape while held")
            page.mouse.up()
            note("let go")
            page.locator("#c5 button").focus()
            page.keyboard.press("Enter")
            page.keyboard.press("ArrowRight")
            page.keyboard.press("ArrowDown")
            page.keyboard.press("Enter")
            note("c5 by keys: Enter Right Down Enter")


main()
