"""Cuts a stopped history of letters.py to the fewest steps, and the fewest numbers of each
step's own choosing stay as they were drawn.

    PLAYER=... python reduce.py --leaf TREE,LATER FILE OUT [seconds]
"""

import json
import sys
from pathlib import Path

import letters  # noqa: F401 it reads --leaf and adds its steps to the player
import mixed

if __name__ == "__main__":
    file, out = sys.argv[3], sys.argv[4]
    seconds = int(sys.argv[5]) if len(sys.argv) > 5 else 240
    saved = json.loads(Path(file).read_text())
    history = {k: v for k, v in saved["history"].items() if k != "rule"}
    best = mixed.shrink(history, saved["rule"], seconds)
    again = [mixed.play(best)["rule"] for _ in range(3)]
    Path(out).write_text(json.dumps({"history": best, "rule": saved["rule"]}, indent=1))
    print(
        Path(out).name,
        len(history["steps"]),
        "steps to",
        len(best["steps"]),
        [s[0] for s in best["steps"]],
        "then",
        again,
    )
    mixed.drop()
