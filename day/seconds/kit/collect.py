"""Gathers the pages an `eval run` wrote into pages/leaf/<request>-<run> and sides/leaf.json: collect.py COMMIT RUN..."""
import json
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
KEEP_OUT = shutil.ignore_patterns("events.jsonl", "observations.jsonl", "observations", "*.lock", "service@*.json", "drafts@*.json", "reader@*.json", "revisions")
commit, target = sys.argv[1], HERE / "sides/leaf.json"
known = json.loads(target.read_text()) if target.exists() else {}
for run in map(Path, sys.argv[2:]):
    for path in sorted((run / "samples").glob("*/result.json"), key=lambda p: p.stat().st_mtime):
        sample = path.parent
        page = str(sample / "page")
        if any(row["page"] == page for row in known.values()):
            continue
        result = json.loads(path.read_text())
        data = result["metadata"]
        name = data["diagnostics"]["subject"]
        if not (sample / "page/index.html").is_file():
            print("NO PAGE", name, sample.name)
            continue
        n = 1 + sum(slug.rsplit("-", 1)[0] == name for slug in known)
        if re.search(r"day/seconds|requests/index\.json|careful_reader", (sample / "stream.jsonl").read_text()):
            print("SAW THE ANSWERS?", name, sample.name)
        known[f"{name}-{n}"] = {"page": page, "payload": str(run / "arms" / Path(data["payload"]).name), "commit": commit, "dollars": round(result.get("cost") or 0, 3), "author_seconds": round(data["author_seconds"]), "checks": data["checks"]}
        shutil.copytree(sample / "page", HERE / "pages/leaf" / f"{name}-{n}", ignore=KEEP_OUT, dirs_exist_ok=True)
        print(name, n, known[f"{name}-{n}"]["dollars"], data["checks"])
target.parent.mkdir(exist_ok=True)
target.write_text(json.dumps(known, indent=1) + "\n")
print(len(known), "pages,", round(sum(row["dollars"] for row in known.values()), 2), "dollars")
