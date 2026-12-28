"""Record every point the reading of what is in view asks the browser about, with what stood
there, and test what that predicts: a centred card is found while the column at 3/8 of the
window crosses its words, 306 px wide, so in a window under about 1224 px and in none wider."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from play import CARD, CARD_CSS, NUMBER, Served, TREES, column_page, doc, settle, sync_playwright

ASK = """async (what) => {
  const api = await import('/runtime/check-api.js');
  const asked = new Map(), own = Document.prototype.elementsFromPoint;
  Document.prototype.elementsFromPoint = function (x, y) {
    const hits = own.call(this, x, y);
    const top = hits.find((n) => !n.closest('.lf-chrome'));
    const at = asked.get(Math.round(x)) ?? new Set();
    asked.set(Math.round(x), at.add(top ? top.localName + (top.id ? '#' + top.id : '') : 'nothing'));
    return hits;
  };
  const got = what === 'view' ? api.sectionsInView() : [api.readingBlock(null)?.id ?? null, api.capturePlace(null)?.quote ?? null];
  Document.prototype.elementsFromPoint = own;
  const box = document.querySelector('#card, #number, #p1').getBoundingClientRect();
  return { got, box: [box.left, box.right].map(Math.round), asked: [...asked].map(([x, hits]) => `${x}: ${[...hits].join(' ')}`) };
}"""
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for tree in TREES:
        for name, html, what, widths in (
            ("card", doc(CARD, CARD_CSS), "view", (1200, 1340, 1380, 1500)),
            ("number", doc(NUMBER), "view", (1500,)),
            ("narrow column", column_page(), "place", (1000, 1500)),
        ):
            served = Served(tree, "trace", html)
            for width in widths:
                page = browser.new_page(viewport={"width": width, "height": 950})
                page.goto(served.url)
                settle(page, 1200)
                r = page.evaluate(ASK, what)
                print(f"{tree}, {name}, window {width}: thing at {r['box']}, reading {r['got']}")
                for line in r["asked"][:8]:
                    print("    column", line[:110])
                page.close()
            served.stop()
