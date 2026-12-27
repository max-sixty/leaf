"""Someone picks an option with no signal, and may undo it. The signal comes back, they send an
answer in their own words, and load the page again before the earlier acts have all gone.
Says whether the words are still in the log, in the box or in a draft.

    python dev/history_fuzz/mixed_own_reloaded.py TREE undone|picks|none PASSED chromium|firefox|webkit [DELAY GAP] [version] [heard] [leaves|comments]

PASSED is how many of the page's waiting acts the server takes before the page is loaded again.
With `version` the agent writes the question's lead anew meanwhile. With `heard` the server also
takes the act after those, whose answer the page never hears.
DELAY makes each draft write that many ms slower, and GAP is the time between two letters.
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

how, passed, engine = sys.argv[2], int(sys.argv[3]), sys.argv[4]
DELAY, GAP = (int(sys.argv[5]), int(sys.argv[6])) if len(sys.argv) > 6 else (0, 30)
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(root / "w", {"devices": [[engine, "mouse"]], "parts": ["one", "board", "tabs"], "hot": "ta"}, mixed.browsers)
try:
    h.start()
    a = h.devices[0]
    acts.reach(h, a, "ta")
    h.net(a, "offline")
    for option in {"undone": ["tay", "taz"], "picks": ["tay"], "none": []}[how]:
        a.press(f"#{option}", 14, 12)
        h.pump(900)
    if how == "undone":
        a.key("ControlOrMeta+z")
        h.pump(300)
    count = 0

    def slow(route):
        """Lets the first acts by, and leaves each later one unanswered."""
        global count
        count += 1
        if count <= passed:
            route.continue_()
        elif count == passed + 1 and "heard" in sys.argv:
            route.fetch()

    a.page.route("**/api/event", slow)
    h.net(a, "pass")
    acts.open_own(h, a, "ta", None)
    if DELAY:
        # Each draft write is this much slower, as on a phone's connection.
        a.js("(ms) => { const go = window.fetch; window.fetch = async (at, how) => { if (String(at.url ?? at).endsWith('api/draft')) await new Promise((r) => setTimeout(r, ms)); return go(at, how); }; }", DELAY)
    sent = []
    a.page.on("request", lambda r: r.url.endswith("api/draft") and sent.append(r.post_data[-110:]))
    for letter in "mine":
        a.page.keyboard.type(letter)
        h.pump(GAP)
    a.key("Enter")
    if "leaves" in sys.argv:
        h.pump(100)
        a.press("#h", 5, 5)
    if "comments" in sys.argv:
        # They select a word of the question, which opens a comment there.
        h.pump(100)
        a.select(*acts.comment_places(h, "ta")[1])
        a.key("c")
        a.type("aside")
    if "version" in sys.argv:
        h.source.lead["ta"] = "Think it over."
        h.save()
    h.pump(1500)
    before = a.state()["chosen"]["ta"]
    a.page.unroute("**/api/event")
    a.goto()
    h.pump(5000)
    log = [e.get("detail") or e["kind"] for e in h.events() if e["kind"] in ("action", "undo")]
    box = a.js("document.querySelector('#ta leaf-text')?.textContent ?? ''")
    drafts = str(h.drafts())
    print("kept" if "mine" in str(log) + box + drafts else "LOST", sys.argv[2:], "| chosen before", before, "and after", a.state()["chosen"]["ta"], "| the log", log, "| box", repr(box), "| drafts", drafts, "| the page said", a.js("mx.said.slice(-4)"), *(["| the draft writes", sent] if "writes" in sys.argv else []))
finally:
    h.close()
    shutil.rmtree(root, ignore_errors=True)
    mixed.drop()
