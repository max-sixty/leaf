"""The sixteen requests as `eval run` cases in .tmp/seconds/cases, with their files where that command stages them from."""
import json
import shutil
from pathlib import Path

import yaml

from leaf_dev import ROOT
from leaf_dev.leaf_assets import pinned_copy

REQUESTS = Path(__file__).parents[1] / "requests"
CASES = ROOT / ".tmp/seconds/cases"
CASES.mkdir(parents=True, exist_ok=True)
for entry in json.loads((REQUESTS / "index.json").read_text()):
    name = entry["name"]
    case = {
        "metadata": {"purpose": "Author the page a newcomer asks for, under Leaf and plain HTML.", "authoring": True, "tags": ["authoring", "wave2", entry["device"]], "conditions": ["leaf", "html"]},
        "vars": {"prompt": (REQUESTS / f"{name}.md").read_text().rstrip("\n")},
        "assert": [],
    }
    (CASES / f"{name}.yaml").write_text(yaml.safe_dump(case, sort_keys=False, allow_unicode=True))
    if (REQUESTS / "files" / name).is_dir():
        shutil.copytree(REQUESTS / "files" / name, pinned_copy(ROOT / "evals" / name) / "files" / name, dirs_exist_ok=True)
