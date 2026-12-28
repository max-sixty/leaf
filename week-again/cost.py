"""What asking for what is in view costs as the page grows: this checkout's reading, beside
asking at more columns and going down through every child whose box meets the window."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from play import DESKTOP, LINE, Served, TREES, doc, sync_playwright, settle

READ = """async () => {
  const { sectionsInView, capturePlace, pageDocument } = await import('/runtime/check-api.js');
  const least = (read) => { let best = Infinity; for (let i = 0; i < 7; i++) { const from = performance.now(); read(); best = Math.min(best, performance.now() - from); } return +best.toFixed(1); };
  const columns = (step) => { for (let x = 1; x < innerWidth; x += step) for (let y = 1; y < innerHeight; y += 16) document.elementsFromPoint(x, y); };
  const down = (node) => { for (let at = node.firstElementChild; at; at = at.nextElementSibling) { const r = at.getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) down(at); } };
  sectionsInView();
  return { inView: least(sectionsInView), place: least(() => capturePlace(null)), columns40: least(() => columns(40)), everyChild: least(() => down(document.body)) };
}"""
n_paras = lambda n, css="", kind="p": "".join(f"<p id='{kind}{i}' style='{css}'>{LINE if not css else 'Short words here.'}</p>" for i in range(n))
SHAPES = {
    "a picture filling the window": lambda n: "<main style='margin:40px 20px'>" + n_paras(n // 2) + "<svg id='tall' width='1400' height='3000' style='display:block'><rect width='1400' height='3000' fill='#cde'/></svg>" + n_paras(n // 2, kind='q') + "</main>",
    "wide paragraphs": lambda n: f"<main style='margin:40px 20px'>{n_paras(n)}</main>",
    "a narrow column": lambda n: f"<main style='width:260px;margin:40px'>{n_paras(n, 'margin:8px 0')}</main>",
    "a table of 12 columns": lambda n: "<main style='margin:40px 20px'><table style='width:1400px'>" + "".join("<tr>" + "".join(f"<td id='c{i}-{j}'>{i * j}</td>" for j in range(12)) + "</tr>" for i in range(n // 12)) + "</table></main>",
}
with sync_playwright() as pw:
    print("| page | blocks | checkout | in view | place | 38 columns | every child |\n|---|---|---|---|---|---|---|")
    browser = pw.chromium.launch()
    for shape, make in SHAPES.items():
        if len(sys.argv) > 1 and sys.argv[1] not in shape:
            continue
        for n in (500, 2000, 8000):
            for tree in TREES:
                served = Served(tree, "cost", doc(make(n)))
                page = browser.new_page(viewport=DESKTOP)
                page.goto(served.url)
                settle(page, 2500)
                page.evaluate("scrollTo({top: document.documentElement.scrollHeight / 2, behavior: 'instant'})")
                settle(page, 500)
                r = page.evaluate(READ)
                print(f"| {shape} | {n} | {tree} | " + " | ".join(f"{v} ms" for v in r.values()) + " |", flush=True)
                page.close(); served.stop()
