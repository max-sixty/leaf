"""`lock_wait.py`, with a writer that says something each time it has the page.

Each comment moves the log, so a check made ahead of the transaction no longer stands
when it opens. Prints the longest any comment waited for the page, for one comment every
`gap` milliseconds while a tab's read takes a save live."""

import os
import subprocess
import sys
import time
from pathlib import Path

from common import fresh, html

from leaf.records.event_contracts import append_admitted
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction
from leaf.serving.served_state.service import LivePage

if len(sys.argv) > 1:
    page, stop, gap = Path(sys.argv[1]), Path(sys.argv[2]), float(sys.argv[3]) / 1000
    longest = 0.0
    said = 0

    def say():
        global longest, said
        began = time.perf_counter()
        with PageTransaction(page) as opened:
            longest = max(longest, time.perf_counter() - began) if said else 0.0
            append_admitted(
                opened,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Hm"},
            )
        said += 1

    say()
    print("ready", flush=True)
    while not stop.exists():
        time.sleep(gap)
        say()
    print(f"{longest * 1000:.0f} {said}")
    raise SystemExit


def body(paragraphs, word):
    return html(
        "".join(
            f'<section id="s{i}"><h2>Part {i}</h2><p id="p{i}">Paragraph {i} says {word} about the '
            "importer, its retries and what the team decided, in enough words to read like a real "
            "passage rather than a stub of one.</p></section>\n"
            for i in range(paragraphs)
        )
    )


for paragraphs in (330, 1330):
    for gap in (300, 100, 30):
        page = fresh(f"burst{paragraphs}-{gap}")
        (page / "index.html").write_text(body(paragraphs, "first"))
        assert not activate_source(page).error
        waits, reads = [], []
        for turn in range(5):
            stop = page.parent / f"{page.name}.stop{turn}"
            writer = subprocess.Popen(
                [sys.executable, __file__, str(page), str(stop), str(gap)],
                stdout=subprocess.PIPE,
                text=True,
                env=os.environ,
            )
            writer.stdout.readline()
            (page / "index.html").write_text(body(paragraphs, f"take {turn}"))
            began = time.perf_counter()
            with LivePage(page).state_read() as (context, _reading, error):
                assert error is None and context.active["revision"] == turn + 2
            reads.append((time.perf_counter() - began) * 1000)
            time.sleep(gap / 1000)
            stop.write_text("")
            waits.append(float(writer.communicate()[0].split()[0]))
        size = (page / "index.html").stat().st_size // 1024
        print(
            f"{size} KB, a comment every {gap} ms: longest wait {sorted(waits)[2]:.0f} ms "
            f"(median of 5 saves, worst {max(waits):.0f}); the read {sorted(reads)[2]:.0f} ms"
        )
