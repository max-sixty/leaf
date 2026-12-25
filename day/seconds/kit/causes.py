"""The seconds of each cause named in the report, on the Leaf visits, by half and by round: causes.py [visits again].

The causes were written down from the search eight alone. A rule finds each one's steps, so the check eight and a second round are counted alike:
- asked Leaf whether it had arrived: after the person's first answer or message on the page, opening Leaf's panel or a list in it, shutting it, looking at it, or waiting to see whether the thing sent had arrived
- opened Leaf's button to see what it was: the same before anything was left on the page
- moved by Leaf's Next question
- hunting for a draft's Save: from the first press into an edited draft to its Save, less the typing"""
import json
import statistics as st
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path.insert(0, str(HERE))
import price  # noqa: E402
from pick import SEARCH  # noqa: E402

CAUSES = ["asked Leaf whether it had arrived", "opened Leaf's button to see what it was", "moved by Next question", "hunting for a draft's Save"]


def causes(visit, kinds):
    found, left, editing = defaultdict(list), False, None
    steps = visit["steps"][1:]
    for i, (step, kind) in enumerate(zip(steps, kinds)):
        target = step["target"] or {}
        name = target.get("name", "")
        if target.get("leaf") and name == "Edit":
            editing = i
        if editing is not None and target.get("leaf") and name.startswith("Save"):
            found[CAUSES[3]] += [s for s in steps[editing + 1 : i + 1] if s["do"] not in ("type", "press", "scroll")]
            editing = None
        if "Next question" in " ".join([*step["args"], name]):
            found[CAUSES[2]].append(step)
        elif kind == "dealing with Leaf" or kind == "waiting for the page" and step["do"] != "done":
            found[CAUSES[0 if left else 1]].append(step)
        if kind in ("choosing or sending", "writing to the agent") and step["do"] in ("click", "press", "choose"):
            left = True
    return found


def table(folder):
    sorted_ = json.loads((HERE / ("kinds.json" if folder == "visits" else f"kinds-{folder}.json")).read_text())
    visits = [v for v in price.load(folder) if v["side"] == "leaf"]
    print(f"\n{folder}: {len(visits)} Leaf visits. Seconds a visit, spread over all of them.\n\n| Cause | Visits, search | Visits, check | Machine, search | Machine, check | Person, search | Person, check |\n|---|---|---|---|---|---|---|")
    for cause in CAUSES:
        cells = []
        rows = [(v["request"] in SEARCH, causes(v, sorted_[f"{v['request']}-leaf-{v['run']}"])[cause]) for v in visits]
        for f in (lambda s: 1 if s else 0, lambda s: sum(x["machine"] for x in s), lambda s: sum(sum(price.person(x).values()) for x in s)):
            for half in (True, False):
                mine = [f(steps) for searched, steps in rows if searched == half]
                cells.append(f"{sum(mine)} of {len(mine)}" if f([]) == 0 and all(isinstance(m, int) for m in mine) and max(mine) <= 1 else f"{st.mean(mine):.1f}")
        print("|", " | ".join([cause, *cells]), "|")


if __name__ == "__main__":
    for folder in sys.argv[1:] or ["visits"]:
        table(folder)
