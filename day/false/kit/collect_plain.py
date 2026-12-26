"""Gathers the plain pages the runs wrote into pages/plain/<request>-<n> and plain.json: collect_plain.py RUN..."""
import json
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
target = HERE / "plain.json"
known = json.loads(target.read_text()) if target.exists() else {}
seen = {row["sample"] for row in known.values()}
for run in map(Path, sys.argv[1:]):
    for path in sorted((run / "samples").glob("*/result.json"), key=lambda p: p.stat().st_mtime):
        sample = path.parent
        if sample.name in seen:
            continue
        result = json.loads(path.read_text())
        data = result["metadata"]
        name = data["diagnostics"]["subject"]
        if not (sample / "page/index.html").is_file():
            print("NO PAGE", name, sample.name)
            continue
        if re.search(r"day/(seconds|false)|requests/index\.json|careful_reader", (sample / "stream.jsonl").read_text()):
            print("SAW THE ANSWERS?", name, sample.name)
        n = 1 + sum(slug.rsplit("-", 1)[0] == name for slug in known)
        shutil.copytree(sample / "page", HERE / "pages/plain" / f"{name}-{n}", dirs_exist_ok=True)
        known[f"{name}-{n}"] = {"sample": sample.name, "dollars": round(result.get("cost") or 0, 3), "author_seconds": round(data["author_seconds"]), "checks": data["checks"]}
target.write_text(json.dumps(known, indent=1) + "\n")
print(len(known), "pages,", round(sum(r["dollars"] for r in known.values()), 2), "dollars", [k for k, r in known.items() if not all(r["checks"].values())])
