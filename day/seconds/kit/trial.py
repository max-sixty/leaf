"""The trial of saying "Sent to Claude" where the answer stands (sent-words.css): twelve Leaf pages, two visits a page without the words (visits, again) and two with (words, words2)."""
import json
import random
import statistics as st
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path[:0] = [str(HERE), str(HERE / "kit")]
import price  # noqa: E402
from causes import CAUSES, causes  # noqa: E402

rows = {}
pages = {p.stem for p in (HERE / "words").glob("*.json")}
for arm, folders in (("without", ("visits", "again")), ("with", ("words", "words2"))):
    for folder in folders:
        kinds = json.loads((HERE / ("kinds.json" if folder == "visits" else f"kinds-{folder}.json")).read_text())
        for v in price.load(folder):
            slug = f"{v['request']}-{v['side']}-{v['run']}"
            if slug not in pages:
                continue
            found = causes(v, kinds[slug])
            checks = found[CAUSES[0]]
            chose = [i for i, k in enumerate(kinds[slug]) if k in ("choosing or sending", "writing to the agent")]
            leaf = [s for s, k in zip(v["steps"][1:], kinds[slug]) if k == "dealing with Leaf"]
            rows.setdefault(slug, {}).setdefault(arm, []).append({
                "checked it had arrived": bool(checks),
                "opened Leaf's panel after answering": any(s["do"] == "click" and (s["target"] or {}).get("leaf") for s in checks),
                "seconds of checking, machine": sum(s["machine"] for s in checks),
                "seconds of checking, person": sum(sum(price.person(s).values()) for s in checks),
                "seconds after the last answer, machine": sum(s["machine"] for s in v["steps"] if s["part"] == 2),
                "reports naming no word that it was sent": any(("sent" in x.lower() or "receiv" in x.lower() or "gone" in x.lower() or "through" in x.lower()) and ("no " in x.lower() or "didn" in x.lower()) for x in v["report"]["misled"] + v["report"]["slowed"]),
                "slug": f"{folder}/{slug}",
            })
rng = random.Random(20261225)
print("# The trial: \"Sent to Claude\" where the answer stands\n\n24 visits a side on the same twelve Leaf pages.\n\n| | Without | With | Change | Chance alone, 19 in 20 within |\n|---|---|---|---|---|")
for key in [k for k in next(iter(rows.values()))["with"][0] if k != "slug"]:
    def gap(flip=False):
        out = []
        for arms in rows.values():
            pool = [r[key] for a in ("without", "with") for r in arms[a]]
            if flip:
                rng.shuffle(pool)
            out.append(st.mean(pool[2:]) - st.mean(pool[:2]))
        return st.mean(out)
    vals = {a: [r[key] for arms in rows.values() for r in arms[a]] for a in ("without", "with")}
    chance = sorted(abs(gap(True)) for _ in range(4000))[3800]
    show = (lambda x: f"{sum(x)} of {len(x)}") if isinstance(vals["with"][0], bool) else (lambda x: f"{st.mean(x):.1f}")
    n = len(vals["with"]) if isinstance(vals["with"][0], bool) else 1
    print(f"| {key} | {show(vals['without'])} | {show(vals['with'])} | {gap() * n:+.1f} | ±{chance * n:.1f} |")
if "list" in sys.argv:
    for slug, arms in sorted(rows.items()):
        for a in ("without", "with"):
            for r in arms[a]:
                print(a, r["slug"], [round(x, 1) if isinstance(x, float) else x for k, x in r.items() if k != "slug"])
