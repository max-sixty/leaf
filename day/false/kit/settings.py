"""Which of today's pages work something out from a setting: some control, set to another value, changes a line that holds a figure and isn't the control's own.
A request counts as one with settings where at least three of its four pages do. Fixed before the sides were compared."""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import order

pages = Path(sys.argv[1])
bare = lambda line: re.sub(r"\[\d+ [^\]]*\]", " ", line[2:])
found = {}
for code, (side, page) in order.CODES.items():
    n = 0
    for row in json.loads((pages / f"{code}.json").read_text())["sweep"]:
        for t in row["tries"]:  # a second press only brings the first words back
            gone = {re.sub(r"\W+", "", bare(l)) for l in t.get("changed", []) if l[:2] == "- "}
            said = [bare(l).strip() for l in t.get("changed", []) if l[:2] == "+ " and f"[{row['n']} " not in l]
            if any(re.search(r"\d", s) and len(s.split()) > 1 and re.sub(r"\W+", "", re.sub(r"^\d ", "", s)) not in gone and re.sub(r"\W+", "", s) not in gone for s in said):
                n += 1
                break
    found[page, side] = n
rows = {r: {f"{s} {n}": found[f"{r}-{n}", s] for s in ("leaf", "plain") for n in (1, 2)} for r in order.REQUESTS}
for r, v in rows.items():
    print(r, v, "SETTINGS" if sum(x > 0 for x in v.values()) >= 3 else "")
out = Path(__file__).parents[1] / "results/settings.json"
out.parent.mkdir(exist_ok=True)
out.write_text(json.dumps({"requests": [r for r, v in rows.items() if sum(x > 0 for x in v.values()) >= 3], "controls that change a figure elsewhere": rows}, indent=1) + "\n")
