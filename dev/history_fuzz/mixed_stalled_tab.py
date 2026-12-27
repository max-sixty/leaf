"""The signal stalls as someone types, so that no request is answered or fails, and the phone
then ends the tab. The page is opened again in the same browser with the signal back. Says
what was typed, what this browser had kept of it just before the end, and what is there after.

    python dev/history_fuzz/mixed_stalled_tab.py TREE BOX HIDES MS ENGINE [STALL]

BOX    comment, reply, edit, own, letter or file
HIDES  `hides`: the page is told it's hidden first, as when a phone is locked or another app
       opened. `bare`: it is told nothing, as when a tab in view crashes
MS     how long the signal has stalled when the tab ends
STALL  `server` (the default): the server's process is stopped, so a connection opens and
       nothing answers on it. `requests`: the browser holds each request and never sends it

The tab ends by killing its page process, where the browser and its storage run on.
"""

import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
from mixed_play import Pick, Play

box, hides, ms, engine = sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5]
stall = sys.argv[6] if len(sys.argv) > 6 else "server"
KEPT = """() => Object.entries({...localStorage}).filter(([k]) => k.includes("unsent")).map(([k, v]) => v)"""
HIDE = """() => {
  Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true });
  Object.defineProperty(document, "hidden", { get: () => true, configurable: true });
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}"""


def pages():
    """The page processes under this script, the newest last."""
    lines = [x.split(None, 2) for x in subprocess.run(["ps", "-axww", "-o", "pid=,ppid=,args="], capture_output=True, text=True).stdout.splitlines()]
    mine, grown = {os.getpid()}, True
    while grown:
        more = {int(pid) for pid, parent, _ in lines if int(parent) in mine} - mine
        mine, grown = mine | more, bool(more)
    named = ("WebProcess", "--type=renderer", "-contentproc")
    return [int(pid) for pid, _, args in lines if int(pid) in mine and any(x in args for x in named)]


root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
hand = "touch" if engine != "firefox" else "mouse"
h = Play(root / "w", {"devices": [[engine, hand]], "parts": ["one", "letter", "file"], "hot": "p1"}, mixed.browsers)
numbers = Pick([5] * 40)
try:
    h.start()
    a = h.devices[0]
    on = {"comment": "p1", "own": "qa", "letter": "dr", "file": "ed"}.get(box)
    if not on:
        h.write(a, "comment", "p1", numbers, quick=True, ending="send")
        h.pump(2000)
        on = "thread:" + h.threads()[0]["id"]
    # Words the server has, then a few more once nothing answers.
    h.write(a, box, on, numbers, quick=True, ending="stay")
    h.pump(2500)
    held = []
    if stall == "server":
        h.leaf.freeze()
    else:
        a.page.route("**/api/**", held.append)
    a.type(" uno")
    h.pump(300)
    a.type(" dos")
    h.pump(ms)
    if hides == "hides":
        a.js(HIDE)
        h.pump(300)
    kept = [("uno" in x, "dos" in x) for x in a.js(KEPT)]
    for pid in pages():
        os.kill(pid, signal.SIGKILL)
    time.sleep(0.7)
    if stall == "server":
        h.leaf.thaw()
    a.open()
    h.pump(4000)
    there = str(h.drafts()) + str([(h.leaf.root / "notes.md").read_text(), a.js("mx.boxes()"), [e for e in h.events()]])
    print(sys.argv[1].rsplit("/", 1)[-1], *sys.argv[2:], "| kept here before the end (uno, dos)", kept, "| after: uno", "uno" in there, "dos", "dos" in there, "| said", a.js("mx.said.slice(-2)"), flush=True)
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
