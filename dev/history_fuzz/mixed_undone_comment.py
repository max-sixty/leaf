"""Someone takes back their comment with no signal, or on another device, as they type a reply
in its thread. As the undo reaches the server the thread goes with the open box: the letters
typed next run as Leaf's keys, and only those before stay, under Drafts.

    python dev/history_fuzz/mixed_undone_comment.py TREE own|other chromium|firefox|webkit [edit]

With `edit` they are editing the comment itself, in place of typing a reply.
"""

import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
from mixed_acts import open_edit, open_reply
from mixed_play import Pick, Play

way, engine = sys.argv[2], sys.argv[3]
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
devices = [[engine, "mouse"]] * (1 if way == "own" else 2)
h = Play(root / "w", {"devices": devices, "parts": ["one", "table"], "hot": "p1"}, mixed.browsers)
numbers = Pick([0] * 30)
try:
    h.start()
    a, b = h.devices[0], h.devices[-1]
    h.write(b, "comment", "p1", numbers, quick=True, ending="send")
    h.rest()
    thread = "thread:" + h.threads()[0]["id"]
    if way == "own":
        h.net(a, "offline")
        h.undo(a)
        h.pump(800)
    (open_edit if "edit" in sys.argv else open_reply)(h, a, thread, numbers)
    h.pump(300)
    a.type("It says ")
    if way == "own":
        h.net(a, "pass")
    else:
        h.undo(b)
        a.page.bring_to_front()
    h.pump(3000)
    a.type("two short")
    h.pump(1500)
    print(sys.argv[1:], "box", a.view()["text"], "drafts", list(h.drafts().values()))
    print(" log", [(e["kind"], e.get("text")) for e in h.events() if e.get("author") == "user"])
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
