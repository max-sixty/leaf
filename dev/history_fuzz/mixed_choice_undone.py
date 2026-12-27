"""Someone's line of a file clashes with the agent's, and they press Use file version. The
agent then writes the file once more. Ctrl+Z, which gives their words back otherwise,
gives nothing back.

    python dev/history_fuzz/mixed_choice_undone.py TREE after|never chromium|firefox|webkit

`never` leaves out the agent's second write.
"""

import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
import mixed_acts as acts
from mixed_play import Play

when, engine = sys.argv[2], sys.argv[3]
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(root / "w", {"devices": [[engine, "mouse"]], "parts": ["file", "one"], "hot": "ed"}, mixed.browsers)
CLASH = "#ed .lf-file-editor-conflict"
try:
    h.start()
    a = h.devices[0]
    a.press("#ed .cm-content", 30, 10)
    a.key("ControlOrMeta+End")
    a.type(" my w")
    h.agent_writes_file(-1)
    a.type("ords")
    assert acts.waits(h, a, lambda: a.sees(CLASH), 30), "no clash"
    a.press(CLASH)
    h.pump(250)
    assert a.choose("Use file version")
    if when == "after":
        h.agent_writes_file(0)
    h.pump(1500)
    a.press("#ed .cm-content", 30, 10)
    a.key("ControlOrMeta+z")
    h.pump(500)
    text = a.view()["text"] or ""
    print(sys.argv[1:], "their words are back:", "my words" in text, "| the box", repr(text), "| the file", repr((h.leaf.root / "notes.md").read_text()))
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
