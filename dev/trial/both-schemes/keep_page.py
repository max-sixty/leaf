"""Copy a finished page's own source, as it stood when handed over, out of `saves/`.

uv run --frozen python dev/trial/both-schemes/keep_page.py takings main 1
"""

import json
import shutil
import sys
from pathlib import Path

from leaf_dev import ROOT

request, arm, turn = sys.argv[1:4]
out = ROOT / ".tmp/both-schemes/runs" / f"{request}-{arm}-{turn}"
handed = json.loads((out / "handed.json").read_text())["handed"]
to = Path(__file__).resolve().parent / "pages" / f"{request}-{arm}-{turn}"
shutil.rmtree(to, ignore_errors=True)
for path in sorted(
    (out / "saves").iterdir(), key=lambda p: float(p.name.split("~")[0])
):
    at, place, *parts = path.name.split("~")
    if place == "PAGE" and float(at) <= handed:
        kept = to.joinpath(*parts[1:])
        kept.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(path, kept)
