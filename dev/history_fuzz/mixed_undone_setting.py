"""With no signal, someone ticks a box of a form and takes it back, and the page says
"Undone". Meanwhile the form is changed on their other device. As the signal returns, the
tick they took back is sent, and stands.

    python dev/history_fuzz/mixed_undone_setting.py TREE other|alone|pick chromium|firefox|webkit

`alone` leaves the other device out, and `pick` answers a question instead of the form.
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

how, engine = sys.argv[2], sys.argv[3]
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(root / "w", {"devices": [[engine, "mouse"], ["chromium", "mouse"]], "parts": ["one", "many", "form"], "hot": "pg"}, mixed.browsers)
try:
    h.start()
    a, b = h.devices
    mine, theirs = ("#qmx", "#qmy") if how == "pick" else ("#pg [name=wide]", "#pg [name=bold]")
    h.net(a, "offline")
    h.pump(500)
    a.press(mine)
    h.pump(500)
    h.undo(a)
    h.pump(1000)
    said = a.js("mx.said.slice(-2)")
    if how != "alone":
        b.press(theirs)
        h.pump(1000)
    h.net(a, "pass")
    h.pump(5000)
    show = lambda d: d.state()["chosen"].get("qm") if how == "pick" else {k: d.state()["fields"].get(k) for k in ("bold", "wide")}
    log = [(e["kind"], json.dumps(e.get("detail")), e.get("undoes")) for e in h.events() if e.get("author") == "user" and e["kind"] in ("action", "undo")]
    print(sys.argv[1:], "they pressed", mine, "and took it back; said", said, "| shown", show(a), show(b), "| the log", log)
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
