"""Pick an option of a question that takes several, let the agent's next version take that
option out, then pick another. On `main` at dfa2026fc every further pick there is refused
("Not saved"), also after a reload, and Done tells the agent that the removed option was
chosen, while the page shows none.

    python dev/history_fuzz/mixed_dropped_option.py TREE online|away|reload chromium|firefox|webkit
"""

import sys, os, shutil, tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
from mixed_play import Play

way, eng = sys.argv[2], sys.argv[3]
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(
    root / "w",
    {
        "devices": [[eng, "mouse"], [eng, "mouse"]][
            : 1 if way != "two" and way != "away" else 2
        ],
        "parts": ["many", "one"],
        "hot": "qm",
    },
    mixed.browsers,
)
h.start()
a, b = h.devices[0], h.devices[-1]
from mixed_acts import reach

acts = lambda: [
    (e["kind"], e.get("verb"), e.get("detail"))
    for e in h.events()
    if e.get("author") == "user"
]
try:
    for d in {a, b}:
        reach(h, d, "qm")
    if way == "away":
        h.net(a, "offline")
    b.press("#qmx", 14, 12, 1)
    h.pump(1000)
    b.quiet()
    h.pump(1300)
    h.source.questions["qm"].remove("qmx")
    h.save()
    h.pump(1500)
    if way == "away":
        h.net(a, "pass")
    if way == "reload":
        a.goto()
    h.pump(2500)
    print(sys.argv[1:], "rev", a.view()["revision"], a.state()["chosen"]["qm"])
    for o in ("qmz", "qmz", "qmy"):
        a.press("#" + o, 14, 12, 1)
        h.pump(1600)
        print(
            " pressed",
            o,
            "shows",
            a.state()["chosen"]["qm"],
            "log",
            [x[2] for x in acts()][1:],
            a.js("mx.said")[-1:],
        )
    a.press("#qm .lf-done", None, None, 1)
    h.pump(1500)
    print(" Done shows", a.state()["done"]["qm"], acts()[1:], a.js("mx.said")[-1:])
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
