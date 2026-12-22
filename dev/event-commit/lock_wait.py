"""How long the user's own write waits behind a save going live.

A reader takes a fresh save live (`LivePage.state_read`, what a tab's read runs) while a
second process opens the page's transaction over and over, as a comment, a pick or a
draft would. Prints the longest any of its opens waited, beside the read's own time.
Times are wall clock on a busy machine: compare the two trees, not the numbers alone."""

import os
import subprocess
import sys
import time
from pathlib import Path

from common import fresh, html

from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction
from leaf.serving.served_state.service import LivePage

if len(sys.argv) > 1:
    page, stop = Path(sys.argv[1]), Path(sys.argv[2])
    longest = 0.0
    print("ready", flush=True)
    while not stop.exists():
        began = time.perf_counter()
        with PageTransaction(page):
            pass
        longest = max(longest, time.perf_counter() - began)
        time.sleep(0.002)
    print(f"{longest * 1000:.0f}")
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


for paragraphs in (75, 330, 1330):
    page = fresh(f"wait{paragraphs}")
    (page / "index.html").write_text(body(paragraphs, "first"))
    assert not activate_source(page).error
    waits, reads = [], []
    for turn in range(5):
        stop = page.parent / f"{page.name}.stop{turn}"
        writer = subprocess.Popen(
            [sys.executable, __file__, str(page), str(stop)],
            stdout=subprocess.PIPE,
            text=True,
            env=os.environ,
        )
        writer.stdout.readline()
        (page / "index.html").write_text(body(paragraphs, f"take {turn}"))
        began = time.perf_counter()
        with LivePage(page).state_read() as (context, _reading, error):
            assert error is None and context.active["revision"] == turn + 2, (
                error,
                context.active,
            )
        reads.append((time.perf_counter() - began) * 1000)
        stop.write_text("")
        waits.append(float(writer.communicate()[0]))
        stop.unlink()
    size = (page / "index.html").stat().st_size // 1024
    print(
        f"{size} KB: the user's write waited up to {sorted(waits)[2]:.0f} ms (median of 5 saves, "
        f"worst {max(waits):.0f}); the read took {sorted(reads)[2]:.0f} ms"
    )
