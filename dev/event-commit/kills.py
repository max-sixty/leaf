"""Two processes save and take the page live, a third comments on a paragraph every save
rewrites, and all are killed at random moments, round after round. Then: every revision
the log names opens, numbers run without a gap or a repeat, every open thread stands
where the live page can show it, and what the kills left on disk."""

import json
import os
import random
import signal
import subprocess
import sys
import time

from common import ROOT, fresh, html

WORKER = """
import sys
from pathlib import Path
from leaf.records.event_contracts import append_admitted
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction

page, role = Path(sys.argv[1]), sys.argv[2]
template = Path(sys.argv[3]).read_text()
turn = 0
while True:
    turn += 1
    word = f"{role}{turn}"
    if role.startswith("c"):
        with PageTransaction(page) as open_page:
            revision = activate_source(page, transaction=open_page).revision
            words = (page / "index.html").read_text().split("says ")[1].split(" about")[0]
            try:
                append_admitted(open_page, {"kind": "comment", "author": "user",
                    "revision": revision, "text": "Why?",
                    "anchor": {"element": "p0", "quote": words}})
            except Exception as error:
                if "revision" not in str(error) and "anchor" not in str(error):
                    raise
    else:
        staged = page / f".{role}.tmp"
        staged.write_text(template.replace("WORD", word))
        staged.replace(page / "index.html")
        activate_source(page)
    if turn == 1:
        print("ready", flush=True)
"""

page = fresh("kills")
worker = page.parent / f"{page.name}-worker.py"
worker.write_text(WORKER)
template = page.parent / f"{page.name}.html"
template.write_text(
    html(
        "".join(
            f'<p id="p{i}">Paragraph {i} says WORD about the importer.</p>'
            for i in range(12)
        )
    )
)
(page / "index.html").write_text(template.read_text().replace("WORD", "first"))
random.seed(11)
rounds = int(sys.argv[1]) if len(sys.argv) > 1 else 25
for turn in range(rounds):
    running = [
        subprocess.Popen(
            [sys.executable, str(worker), str(page), f"{side}{turn}x", str(template)],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=os.environ,
            cwd=ROOT,
        )
        for side in "abc"
    ]
    for each in running:
        each.stdout.readline()
    time.sleep(random.uniform(0.3, 1.2))
    for each in running:
        each.send_signal(signal.SIGKILL)
        each.wait()

store = page / "revisions"
left = [p.name for p in store.iterdir() if p.name.startswith((".capture-", ".leaf-"))]

from leaf.base.files import list_revisions
from leaf.log.events import build_threads
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction
from leaf.source.revision_artifact import read_artifact, read_revision

began = time.perf_counter()
activate_source(page)
first = time.perf_counter() - began
numbers = list_revisions(page)
assert numbers == list(range(1, len(numbers) + 1)), numbers
for number in numbers:
    artifact = read_artifact(page, number)
    assert artifact.html
with PageTransaction(page) as open_page:
    events = open_page.events
live = read_revision(page, numbers[-1])
lost = 0
threads = build_threads(events, live.within)
for thread in threads.values():
    anchor = thread["anchor"] or {}
    if anchor.get("quote") and anchor["quote"] not in live.document.html:
        lost += 1
torn = sum(
    1
    for line in (page / "events.jsonl").read_text().splitlines()
    if line.strip() and not line.startswith("{")
)
print(
    json.dumps(
        {
            "rounds": rounds,
            "revisions": len(numbers),
            "events": len(events),
            "threads": len(threads),
            "threads still on words the live page lacks": lost,
            "temporary files left": len(left),
            "torn lines": torn,
            "entries in revisions/": len(list(store.iterdir())),
            "first read afterwards, ms": round(first * 1000),
        }
    )
)
