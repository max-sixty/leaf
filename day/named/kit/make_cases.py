"""The requests as `eval run` cases in .tmp/named/cases, worded to the author as day/seconds/kit/make_cases.py words them."""
import json
from pathlib import Path

import yaml

from leaf_dev import ROOT

REQUESTS = Path(__file__).parents[1] / "requests"
CASES = ROOT / ".tmp/named/cases"
CASES.mkdir(parents=True, exist_ok=True)
for entry in json.loads((REQUESTS / "index.json").read_text()):
    name = entry["name"]
    case = {
        "metadata": {"purpose": "Author the page a newcomer asks for, under Leaf and plain HTML.", "authoring": True, "tags": ["authoring", "wave2", entry["device"]], "conditions": ["leaf", "html"]},
        "vars": {"prompt": (REQUESTS / f"{name}.md").read_text().rstrip("\n")},
        "assert": [],
    }
    (CASES / f"{name}.yaml").write_text(yaml.safe_dump(case, sort_keys=False, allow_unicode=True))
