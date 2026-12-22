"""What makes a card taller as its grip is hovered."""
import tempfile
from pathlib import Path
from drive import HERE, Drive
from leaf_dev.browser import WINDOWS, launch, load, tab
from leaf_dev.serving import serving_source
R = """() => { const c = document.getElementById('c2'); const out = [];
 const walk = (n) => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); out.push(`${n.localName}.${n.className} ${r.top.toFixed(0)}+${r.height.toFixed(0)} w${r.width.toFixed(0)} ${s.display} ${s.position} m${s.margin} p${s.padding}`); for (const k of n.children) walk(k); };
 walk(c); for (const p of ['::before','::after']) { const s = getComputedStyle(c,p); out.push(p + s.content + s.display + s.height); } return out; }"""
with tempfile.TemporaryDirectory() as s, launch("chromium") as b, serving_source(Path.cwd(), HERE / "mixed.html", Path(s) / "x") as address, tab(b, WINDOWS["macbook"], motion="no-preference") as page:
    load(page, address); d = Drive(page, "head", "chromium", "macbook", "hover"); d.show("#plan", .05); page.mouse.move(5, 5); page.wait_for_timeout(400)
    a = page.evaluate(R); page.mouse.move(*d.grab("c2")); page.wait_for_timeout(900); z = page.evaluate(R)
    print("\n".join(a)); print("--- hovered"); print("\n".join(l for l in z if l not in a))
    page.screenshot(path=".tmp/chase/hover.png")
