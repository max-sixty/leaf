"""Keep every version of the HTML files that the running sessions write.

    uv run --frozen python dev/real-job/saved.py

Copies each file under a session's working directory as it changes, for `waits.py --pages`,
to `.tmp/real-job/saved/RUN/TIME__LABEL__work~NAME.html`. Start it before the runs; stop it
after them. Only a Leaf page keeps versions of its own.
"""

import os
import shutil
import time
from pathlib import Path

import psutil

SAVED = Path(__file__).resolve().parents[2] / ".tmp/real-job/saved"
SKIP = {"node_modules", ".git", ".leaf"}


def sessions() -> dict[Path, tuple[str, str]]:
    """Each live session's working directory, with its run and its label."""
    found = {}
    for process in psutil.process_iter(["cmdline"]):
        words = process.info["cmdline"] or []
        if len(words) == 6 and words[1].endswith("real-job/side.py"):
            out = Path(words[4])
            found[Path(words[3]) / "work"] = (out.parent.name, out.name)
    return found


def pages(work: Path):
    for at, below, names in os.walk(work):
        below[:] = [name for name in below if name not in SKIP]
        yield from (Path(at) / name for name in names if name.endswith(".html"))


seen = {}
while True:
    for work, (run, label) in sessions().items():
        for page in pages(work):
            try:
                changed = page.stat().st_mtime
                if seen.get(page) == changed:
                    continue
                name = str(page.relative_to(work)).replace("/", "~")
                (SAVED / run).mkdir(parents=True, exist_ok=True)
                shutil.copy(page, SAVED / run / f"{changed}__{label}__work~{name}")
                seen[page] = changed
            except FileNotFoundError:
                continue
    time.sleep(0.3)
