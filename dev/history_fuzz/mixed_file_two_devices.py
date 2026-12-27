"""Someone types in a file with no signal, and then in the same place on their other device.
As the signal comes back on the first, they load the page again on the other. What they typed
there is at times nowhere: not in the file, in a box, or in anything Leaf keeps.

    python dev/history_fuzz/mixed_file_two_devices.py TREE ENGINE TRIES reload|stay

`reload` loads the page again within half a second of the signal, and `stay` doesn't.
"""

import os
import random
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
from mixed_play import Play

engine, tries, way = sys.argv[2], int(sys.argv[3]), sys.argv[4]
chance = random.Random(int(sys.argv[5]) if len(sys.argv) > 5 else 1)
lost = 0
for _ in range(tries):
    root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
    h = Play(root / "w", {"devices": [[engine, "mouse"], ["chromium", "mouse"]], "parts": ["file", "one"], "hot": "ed"}, mixed.browsers)
    try:
        h.start()
        a, b = h.devices

        def types(d, text):
            d.press("#ed .cm-content", 30, 10)
            d.key("ControlOrMeta+End")
            d.type(text)

        types(b, " start")
        h.pump(2500)
        h.net(b, "offline")
        types(b, " theirs")
        h.pump(1200)
        types(a, " mi")
        before, after = chance.randrange(300, 600), chance.randrange(100, 500)
        h.pump(before)
        h.net(b, "pass")
        h.pump(after)
        a.type("ne")
        if way == "reload":
            a.goto()
        h.pump(4000)
        text = (h.leaf.root / "notes.md").read_text()
        boxes = [d.js("() => document.querySelector('#ed .cm-content').textContent") for d in h.devices]
        kept = [x for x in h.drafts().values() if "mi" in x]
        gone = "mine" not in text + str(boxes) + str(kept)
        lost += gone
        print("LOST" if gone else "kept", before, after, "| the file", repr(text), "| boxes", boxes, "| kept", kept if gone else len(kept), flush=True)
    finally:
        h.close()
        shutil.rmtree(root, ignore_errors=True)
print(sys.argv[1:], f"lost in {lost} of {tries}")
mixed.drop()
