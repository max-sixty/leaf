"""Someone opens a reply box, and before their first letter the thread is resolved, on another
device or by the agent. The box goes, and what they then type isn't kept.

    python dev/history_fuzz/mixed_resolved_box.py TREE device|agent MS_BEFORE_TYPING chromium|firefox|webkit [mouse|keys|touch] [SHOT]
"""

import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
import mixed_acts as acts
from mixed_play import Pick, Play

by, wait, engine = sys.argv[2], int(sys.argv[3]), sys.argv[4]
hand = sys.argv[5] if len(sys.argv) > 5 else "mouse"
pick = lambda: Pick([5] * 30)
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(root / "w", {"devices": [[engine, hand], ["chromium", "mouse"]], "parts": ["one"], "hot": "p1"}, mixed.browsers)
FOCUS = "() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return [e?.outerHTML.slice(0, 260), e?.value ?? e?.innerText?.slice(0, 80)]; }"
try:
    h.start()
    a, b = h.devices
    h.write(a, "comment", "p1", pick(), quick=True, ending="send")
    h.pump(1500)
    thread = h.threads()[-1]["id"]
    acts.WRITES["reply"][2](h, a, f"thread:{thread}", pick())
    h.pump(500)
    opened = a.view()["place"]
    if by == "agent":
        ran = h.leaf.run("thread", "resolve", h.leaf.page, thread)
        assert ran.code == 0, ran
    else:
        h.press(b, "resolve", f"thread:{thread}", pick(), quick=True)
    h.pump(wait)
    print("opened", opened, "then", a.view()["place"], a.js(FOCUS))
    a.type("It says two short")
    print("typed into", a.view()["place"], a.js(FOCUS))
    if len(sys.argv) > 6:
        a.page.screenshot(path=sys.argv[6])
    a.key("Escape")
    h.pump(2500)
    base = h.leaf.url.partition("?")[0]
    drafts = json.dumps(a.page.request.get(f"{base}api/drafts").json()["drafts"])
    log = json.dumps([e.get("text") for e in h.events()])
    print(sys.argv[2:6], "after Escape: a draft", "two" in drafts, "sent", "two" in log, "on the page", a.js("() => document.body.innerText.includes('two short')"), "said", a.js("mx.said.slice(-3)"))
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
