"""How each person found where to write: writing.py FOLDER... [--sides A,B] [--steps]. The rules are in phone/README.md."""
import json
import re
import statistics as st
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path[:0] = [str(HERE), str(HERE / "kit")]
import price  # noqa: E402


def found(visit):
    steps = visit["steps"]
    given = max(i for i, s in enumerate(steps) if s["do"] == "answers")
    after = steps[given + 1 :]
    acts = ("click", "hover", "mark", "press", "type", "choose")
    first = next((i for i, s in enumerate(after) if s["do"] in acts), None)
    typed = next((i for i, s in enumerate(after) if s["do"] == "type"), None)
    leaf = next((i for i, s in enumerate(after) if s["do"] == "mark" or s["do"] in acts and (s["target"] or {}).get("leaf")), None)
    comments = [e for e in visit["events"] if e["kind"] == "comment"]
    before = after[:typed] if typed is not None else after
    presses = [(s["target"] or {}).get("name", "") or (s["target"] or {}).get("kind", "") for s in before if s["do"] in ("click", "press", "mark")]
    return {
        "wrote": bool(comments),
        "chat": bool(visit["chat"]),
        "gave up": bool(visit["chat"]) and not comments,
        "menu": any(p.strip() == "Menu" for p in presses),
        "presses": presses,
        "look to word": round(after[typed]["t0"] - after[first]["t0"], 1) if typed is not None else None,
        "Leaf to word": round(after[typed]["t0"] - after[leaf]["t0"], 1) if typed is not None and leaf is not None and leaf < typed else None,
        "answers to word": round(after[typed]["t0"] - steps[given]["t1"], 1) if typed is not None else None,
        "after": round(sum(s["machine"] for s in steps if s["part"] == 2), 1),
        "person after": round(sum(sum(price.person(s).values()) for s in steps if s["part"] == 2), 1),
        "steps after": len(after),
    }


if __name__ == "__main__":
    folders = [a for a in sys.argv[1:] if not a.startswith("-")]
    sides = {}
    for folder in folders:
        for v in price.load(folder):
            if v["side"] == "plain":
                continue
            f = found(v)
            sides.setdefault(v["side"], []).append(f)
            print(f"{folder}/{v['request']}-{v['side']}-{v['run']}", {k: x for k, x in f.items()})
    mean = lambda xs: f"{st.mean(xs):.1f} ({st.median(xs):.1f})" if (xs := [x for x in xs if x is not None]) else "-"
    for side, fs in sides.items():
        print(side, len(fs), "wrote on the page", sum(f["wrote"] for f in fs), "menu", sum(f["menu"] for f in fs), "gave up", sum(f["gave up"] for f in fs), *(f"{k}: {mean([f[k] for f in fs])}" for k in ("look to word", "Leaf to word", "answers to word", "after", "person after")), sep=" | ")
