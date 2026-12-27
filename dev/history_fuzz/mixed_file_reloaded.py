"""With a good signal, someone types in a file, its same line is written elsewhere, and they
load the page again within half a second of that. Says whether what they typed is still in
the file, a box or a draft.

    python dev/history_fuzz/mixed_file_reloaded.py TREE claude|tab chromium|firefox|webkit TRIES [SEED]

`claude` writes the line on disk, and `tab` types it in a second tab of the same browser.
"""

import os
import random
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
os.environ["MIXED_LEAF"] = sys.argv[1]
import mixed
from mixed_play import Play

who, engine, tries = sys.argv[2], sys.argv[3], int(sys.argv[4])
chance = random.Random(int(sys.argv[5]) if len(sys.argv) > 5 else 1)
BOX = "() => document.querySelector('#ed .cm-content').textContent"
CLASH = "#ed .lf-file-editor-conflict"
root = Path(tempfile.mkdtemp(prefix="mt", dir="/tmp"))
h = Play(root / "w", {"devices": [[engine, "mouse"]], "parts": ["file", "one"], "hot": "ed"}, mixed.browsers)
lost = 0


def settled():
    """Every page shows the file as it is."""
    whole = notes.read_text().replace("\n", "")
    return all(p.evaluate(BOX) == whole for p in pages)


def type_at_end(page, text):
    page.bring_to_front()
    page.click("#ed .cm-content")
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(text)


try:
    h.start()
    a, notes = h.devices[0], h.leaf.root / "notes.md"
    pages = [a.page]
    if who == "tab":
        pages.append(a.context.new_page())
        pages[1].goto(h.leaf.url)
        pages[1].wait_for_function("document.body?.hasAttribute('data-lf-presented')")
    for n in range(tries):
        # The file's one line anew, which both pages come to show.
        notes.write_text(f"line {n}")
        for _ in range(60):
            if settled():
                break
            for page in pages:
                if page.locator(CLASH).is_visible():
                    page.locator(CLASH).click()
                    page.get_by_text("Use file version").last.click()
            h.pump(250)
        assert settled(), (n, notes.read_text(), [p.evaluate(BOX) for p in pages], h.drafts())
        # Before the other write, after it, and whether the hand is still typing as it reloads.
        before, after, on = chance.randrange(700), chance.randrange(500), chance.random() < 0.7
        type_at_end(a.page, " mi")
        h.pump(before)
        if who == "tab":
            type_at_end(pages[1], " theirs")
            a.page.bring_to_front()
        else:
            notes.write_text(notes.read_text() + " theirs")
        if on:
            h.pump(after)
        a.type(f"ne{n}")
        if not on:
            h.pump(after)
        shown = a.js(BOX)
        a.goto()
        for _ in range(12):
            h.pump(250)
            text, box, kept = notes.read_text(), a.js(BOX), [v for k, v in h.drafts().items() if "file" in k]
            gone = f"mine{n}" in shown and f"mine{n}" not in text + box + str(kept)
            if not gone:
                break
        lost += gone
        print("LOST" if gone else "kept", before, after, on, "| shown", repr(shown), "| the file", repr(text), "| box", repr(box), "| drafts", kept if gone else len(kept), flush=True)
    print(sys.argv[1:], f"lost in {lost} of {tries}")
finally:
    h.close()
    mixed.drop()
    shutil.rmtree(root, ignore_errors=True)
