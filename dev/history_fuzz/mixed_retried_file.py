"""Someone types in a file editor with no signal, and Leaf keeps the words. The signal
returns and the editor saves again: from then until the save is answered, or a second is up,
the words are kept no longer. A browser that ends in that time takes them with it.

    python dev/history_fuzz/mixed_retried_file.py TREE MS_AFTER_RETRY closed|dropped|ended chromium|firefox|webkit

`closed` is a tab closed by hand; the browser drops the tab, or ends, without a word to the page.
"""

import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
from mixed_play import Play

wait, end, engine = int(sys.argv[2]), sys.argv[3], sys.argv[4]
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(root / "w", {"devices": [[engine, "mouse"]], "parts": ["file", "one"], "hot": "ed"}, mixed.browsers)
kept = "(w) => Object.values({...localStorage}).some((x) => x.includes(w))"
try:
    h.start()
    a = h.devices[0]
    a.press("#ed .cm-content", 30, 10)
    a.key("ControlOrMeta+End")
    h.net(a, "offline")
    a.type("written long ago")
    h.pump(4000)
    before = a.js(kept, "long ago")
    # The save goes out, and is a while on its way.
    a.page.route("**/api/files/**", lambda route: None if route.request.method != "GET" else route.continue_())
    h.net(a, "pass")
    a.type(".")
    until = time.monotonic() + 8
    while a.js(kept, "long ago") and time.monotonic() < until:
        h.pump(20)
    went = a.js(kept, "long ago")
    h.pump(wait)
    at_end = a.js(kept, "long ago")
    # What was on its way never comes: the server goes too, and is back for the next opening.
    h.leaf.signal(9)
    a.net("offline")
    net, h.net = h.net, lambda *_: (h.leaf.start(), net(a, "pass"))
    a.drop(end == "dropped", False) if end != "ended" else (a.js("() => { window.mxDropped = true; }"), a.drop(False, False))
    h.pump(3000)
    file, box = (h.leaf.root / "notes.md").read_text(), a.js("document.querySelector('#ed .cm-content')?.innerText") or ""
    print(sys.argv[1:], "kept before", before, "as it saves again", went, "at the end", at_end, "| after: in the file", "long ago" in file, "in the box", "long ago" in box, "said", a.js("mx.said"))
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
