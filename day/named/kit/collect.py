"""Gathers the pages the runs wrote into pages/<side>/<request>-<n> and pages.json, and prepares each for checking: collect.py."""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import common
from leaf_dev import ROOT

KEEP_OUT = shutil.ignore_patterns("events.jsonl", "observations.jsonl", "observations", "*.lock", "service@*.json", "drafts@*.json", "reader@*.json", "revisions")
target = common.HERE / "pages.json"
known = json.loads(target.read_text()) if target.exists() else {}
seen = {row["sample"] for row in known.values()}
for path in sorted((ROOT / ".tmp/eval").glob("*/samples/*/result.json"), key=lambda p: p.stat().st_mtime):
    sample = path.parent
    result = json.loads(path.read_text())
    data = result["metadata"]
    name = data["diagnostics"]["subject"]
    guide = Path(data["payload"]) / "skills/leaf/references/page-behavior.md"
    side = "named" if "have it say which setting it describes" in " ".join(guide.read_text().split()) else "today"
    if sample.name in seen or not (sample / "page/index.html").is_file():
        continue
    n = 1 + sum(key.rsplit("-", 1)[0] == f"{side}/{name}" for key in known)
    stream = (sample / "stream.jsonl").read_text()
    if n > 2 or re.search(r"day/(named|false|seconds)|BARS\.md", stream):
        print("LEFT OUT", side, name, sample.name)
        continue
    known[f"{side}/{name}-{n}"] = {"sample": sample.name, "dollars": round(result.get("cost") or 0, 3), "author_seconds": round(data["author_seconds"]), "checks": data["checks"], "read the guide": "page-behavior.md" in stream}
    shutil.copytree(sample / "page", common.HERE / "pages" / side / f"{name}-{n}", ignore=KEEP_OUT, dirs_exist_ok=True)
target.write_text(json.dumps(known, indent=1) + "\n")
for side in common.SIDES:
    if (common.HERE / "pages" / side).is_dir():
        subprocess.run([sys.executable, str(common.HERE.parent / "false/kit/prepare.py"), str(common.HERE / "pages" / side), str(common.WORK / "prep" / side)], check=True)
print(len(known), "pages", round(sum(r["dollars"] for r in known.values()), 2), "dollars", [k for k, r in known.items() if not all(r["checks"].values()) or not r["read the guide"]])
