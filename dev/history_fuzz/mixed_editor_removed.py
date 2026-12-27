"""Someone types in a file editor as a version that leaves the editor out reaches the page,
which holds it back while they type. They leave the editor before it has saved: the version
goes in, and the words are in neither the file nor a draft, with nothing said.

    python dev/history_fuzz/mixed_editor_removed.py TREE MS_BEFORE_LEAVING chromium|firefox|webkit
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
from mixed_play import Play

wait, engine = int(sys.argv[2]), sys.argv[3]
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(root / "w", {"devices": [[engine, "mouse"]], "parts": ["file", "one"], "hot": "ed"}, mixed.browsers)
try:
    h.start()
    a = h.devices[0]
    a.press("#ed .cm-content", 30, 10)
    a.key("ControlOrMeta+End")
    a.type("two ")
    h.source.gone.add("ed")
    h.save()
    h.pump(1500)
    a.type("short")
    h.pump(wait)
    shown = a.view()["text"]
    a.key("Escape") if len(sys.argv) < 5 else a.press("#h", 5, 5)
    h.pump(4000)
    file = (h.leaf.root / "notes.md").read_text()
    base = h.leaf.url.partition("?")[0]
    drafts = json.dumps(a.page.request.get(f"{base}api/drafts").json()["drafts"])
    print(sys.argv[1:], "typed", repr(shown), "file", repr(file), "in a draft", "short" in drafts, "editor", a.sees("#ed"), "said", a.js("mx.said")[-3:])
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
