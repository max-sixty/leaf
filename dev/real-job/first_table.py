"""Set the two markers' readings of a `first.py` round side by side.

    uv run --frozen python dev/real-job/first_table.py ROUND_DIRECTORY...

Prints every fault by side, `S` stated, `R` raised, `.` absent, both markers' letters where
they differ, then the words behind each difference. `settled.json` in the round's directory,
written by hand as `{"<side>": {"<fault>": ["S", "why"]}}`, settles a difference.
"""

import json
import sys
from pathlib import Path

SIDES = ("plain", "today", "none", "checks")
LETTER = {"stated": "S", "raised": "R", "absent": "."}

for name in sys.argv[1:]:
    run = Path(name)
    settled = run / "settled.json"
    settled = json.loads(settled.read_text()) if settled.exists() else {}
    marks = {
        side: [
            json.loads((run / f"{side}-raw/marks-{n}.json").read_text()) for n in (1, 2)
        ]
        for side in SIDES
    }
    differ = []
    print(f"\n{run.name}\n{'':5}" + "".join(f"{side:8}" for side in SIDES))
    counts = dict.fromkeys(SIDES, 0)
    for fault in marks["plain"][0]:
        row = f"{fault:5}"
        for side in SIDES:
            one, two = (m.get(fault, {"mark": "absent"}) for m in marks[side])
            letter = "".join(dict.fromkeys(LETTER[m["mark"]] for m in (one, two)))
            if fault in settled.get(side, {}):
                letter = settled[side][fault][0]
            elif len(letter) > 1:
                differ.append((side, fault, one, two))
            counts[side] += letter == "S" and fault[0] in "AG"
            row += f"{letter:8}"
        print(row)
    print("sum  " + "".join(f"{counts[side]:<8}" for side in SIDES))
    for side, fault, one, two in differ:
        print(f"\n{side} {fault}")
        for m in (one, two):
            print(f"  {m['mark']}: {m.get('words')!r} — {m.get('why')}")
