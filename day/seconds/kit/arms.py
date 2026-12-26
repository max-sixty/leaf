"""Builds a Leaf at each commit for visit.py's sides, into sides/arms.json (not pushed, since it holds paths): arms.py SIDE=COMMIT..."""
import json
import sys
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import PAYLOAD, new_arm

target = Path(__file__).parents[1] / "sides/arms.json"
arms = json.loads(target.read_text()) if target.exists() else {}
for pair in sys.argv[1:]:
    side, commit = pair.split("=")
    arm = new_arm(commit, ROOT / ".tmp/seconds/armset", PAYLOAD)
    arms[side] = {"payload": str(arm.root if hasattr(arm, "root") else arm[0]), "commit": commit}
target.write_text(json.dumps(arms, indent=1) + "\n")
print(arms)
