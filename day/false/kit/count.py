"""The count, with the code broken: count.py [today|tuesday] [list]. Reads results/<set>.json, which `keep.py` gathers."""
import json
import random
import statistics as st
import sys
from pathlib import Path

HERE = Path(__file__).parents[1]
sys.path.insert(0, str(HERE / "kit"))
from order import REQUESTS, SEED, SETTINGS, sample  # noqa: E402

which = sys.argv[1] if len(sys.argv) > 1 else "today"
rows = json.loads((HERE / f"results/{which}.json").read_text())
if which == "today" and "before" not in sys.argv:  # what the second reader's sixteen pages put right
    fixes = json.loads((HERE / "results/second-reading.json").read_text())
    for r in rows:
        r["false"] = [f for f in r["false"] if not any(o["code"] == r["code"] and f["words"].startswith(o["starts"]) for o in fixes["comes off"])] + [c for c in fixes["counts"] if c["code"] == r["code"]]
SORTS = ["figure", "not done", "no longer holds, a control made it so", "no longer holds, otherwise", "not in the material", "words Leaf drew"]
sort = lambda f: "words Leaf drew" if f.get("leaf_drew") else f["sort"] if f["sort"] != "no longer holds" else f"no longer holds, {'a control made it so' if f['control_made_it_so'] else 'otherwise'}"
MEASURES = {
    "Pages with something false": lambda r: bool(r["false"]),
    "Pages with something misleading": lambda r: any(f["misleads"] for f in r["false"]),
    "Pages one checker called false (a page's mean of two)": lambda r: st.mean(bool(n) for n in r["called"]),
    "False claims": lambda r: len(r["false"]),
    "Misleading claims": lambda r: sum(f["misleads"] for f in r["false"]),
    **{f"Sort: {s}": (lambda r, s=s: sum(sort(f) == s for f in r["false"])) for s in SORTS},
    "Words a page": lambda r: r["words"],
    "Claims a page": lambda r: r["claims"],
}
sides = sorted({r["side"] for r in rows}, key=lambda s: "plain" in s)
rng = random.Random(SEED + 3)


def table(rows, title):
    by = {q: [r for r in rows if r["request"] == q] for q in REQUESTS}
    by = {q: v for q, v in by.items() if v}
    each = len([r for r in rows if r["side"] == sides[0]])
    print(f"\n### {title}: {each} pages a side\n\n| | Leaf | Plain | Gap | Chance alone, 19 in 20 within | As far or farther by chance |\n|---|---|---|---|---|---|")
    shuffles = []
    for _ in range(20000):
        pick = {}
        for q, v in by.items():
            names = [r["side"] for r in v]
            rng.shuffle(names)
            pick[q] = names
        shuffles.append(pick)

    def line(name, value, total=sum, digits=0):
        def gap(names):
            a = [value(r) for q, v in by.items() for r, s in zip(v, names[q]) if s == sides[0]]
            b = [value(r) for q, v in by.items() for r, s in zip(v, names[q]) if s != sides[0]]
            return total(a), total(b)
        true = gap({q: [r["side"] for r in v] for q, v in by.items()})
        chance = sorted(abs(x - y) for x, y in map(gap, shuffles))
        far = abs(true[0] - true[1])
        p = sum(c >= far - 1e-9 for c in chance) / len(chance)
        print(f"| {name} | {true[0]:.{digits}f} | {true[1]:.{digits}f} | {true[0] - true[1]:+.{digits}f} | ±{chance[int(.95 * len(chance))]:.{digits}f} | {p:.2f} |")

    for name, value in MEASURES.items():
        mean = name.endswith("a page")
        line(name, value, st.mean if mean else sum, 0 if name.startswith("Words") else 1 if mean or "mean of two" in name else 0)
    line("False claims in a hundred", lambda r: (len(r["false"]), r["claims"]), lambda v: 100 * sum(a for a, _ in v) / sum(b for _, b in v), 2)
    line("False claims in a thousand words", lambda r: (len(r["false"]), r["words"]), lambda v: 1000 * sum(a for a, _ in v) / sum(b for _, b in v), 2)


table(rows, "All requests")
table([r for r in rows if r["request"] in SETTINGS], "Requests with settings, by Tuesday's list")
TODAY = json.loads((HERE / "results/settings.json").read_text())["requests"]
if which == "today":
    table([r for r in rows if r["request"] in TODAY], f"Requests with settings as today's pages were written ({', '.join(TODAY)})")
    table([r for r in rows if r["request"] not in TODAY], "The rest")
if "but-sample" in sys.argv:  # until the second reader's verdicts are in, the sample's pages are counted above but not shown one by one
    rows = [r for r in rows if r["code"] not in sample()]
print("\n### By request: pages with something false, false claims\n\n| | Leaf | Plain |\n|---|---|---|")
for q in REQUESTS:
    cell = lambda s: f"{sum(bool(r['false']) for r in rows if r['request'] == q and r['side'] == s)} of 2, {sum(len(r['false']) for r in rows if r['request'] == q and r['side'] == s)}"
    print(f"| {q} | {cell(sides[0])} | {cell(sides[1])} |")
if "list" in sys.argv:
    for r in sorted(rows, key=lambda r: (r["request"], r["side"], r["run"])):
        for f in r["false"]:
            print(f"\n- **{r['request']} {r['run']}, {'plain' if 'plain' in r['side'] else 'Leaf'}** ({sort(f)}{', misleads' if f['misleads'] else ''}): \"{f['words']}\"" + (f" [{f['setting']}]" if f["setting"] else "") + f" {f['working']}")
