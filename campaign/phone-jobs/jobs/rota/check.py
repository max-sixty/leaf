"""Checks the rota page's facts against its rules, reading the page itself."""
import itertools
import re
from pathlib import Path

html = (Path(__file__).parents[2] / "pages/rota/index.html").read_text()
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
KEYS = {"Noor", "Kit", "Rosa"}
notes = dict(re.findall(r"<dt>(\w+)</dt>\s*<dd[^>]*>(.*?)</dd>", html, re.S))
OFF = {
    (name, m.group(1)[:3].lower())
    for name, note in notes.items()
    if (m := re.search(r"Booked off (\w+)", note))
}
assert {n for n, t in notes.items() if "has keys" in t} == KEYS
assert [n for n, t in notes.items() if "aged 17" in t] == ["Jude"]

rota = {}
for day, shift in itertools.product(DAYS, ["early", "late"]):
    cell = re.search(rf'<td id="{day}-{shift}">(.*?)</td>', html, re.S).group(1)
    rota[day, shift] = [s.strip() for s in re.sub(r"<[^>]+>", "", cell).split(",")]
assert sum(map(len, rota.values())) == 28
gaps = {k: [] for k, names in rota.items() if "open" in names}
for day, shift in gaps:
    gaps[day, shift] = [
        n.capitalize() for n in re.findall(rf'<lf-option id="{day}-{shift}-(\w+)"', html)
    ]
assert len(gaps) == 4 and all(len(c) == 3 for c in gaps.values())


def broken(rota):
    found = set()
    for name in notes:
        shifts = sorted(
            (DAYS.index(d) * 24 + (6 if s == "early" else 14), d, s)
            for (d, s), names in rota.items()
            if name in names
        )
        if len(shifts) > 5:
            found.add((name, "five shifts"))
        for (a, *_), (b, d, s) in itertools.pairwise(shifts):
            if b - a - 8 < 11:
                found.add((name, f"rest before {d} {s}"))
        found |= {(name, f"booked off {d}") for _, d, _ in shifts if (name, d) in OFF}
        if name == "Jude" and any(s == "late" for *_, s in shifts):
            found.add((name, "under 18"))
    for (d, s), names in rota.items():
        if "open" not in names and not KEYS & set(names):
            found.add((", ".join(names), f"keys {d} {s}"))
    return found


def fill(rota, picks):
    return {
        k: [picks[k] if n == "open" and k in picks else n for n in names]
        for k, names in rota.items()
    }


swapped = rota | {
    ("thu", "early"): ["Theo" if n == "Sam" else n for n in rota["thu", "early"]],
    ("thu", "late"): ["Sam" if n == "Theo" else n for n in rota["thu", "late"]],
}
sam = {("Sam", "rest before thu early")}
for label, base, standing in [("as posted", rota, sam), ("Sam and Theo swapped", swapped, set())]:
    assert broken(base) == standing, broken(base)
    works = [
        dict(zip(gaps, picks))
        for picks in itertools.product(*gaps.values())
        if broken(fill(base, dict(zip(gaps, picks)))) == standing
    ]
    assert len(works) == 1, works
    print(f"\n{label}: the filled shifts break {standing or 'nothing'}")
    for gap, names in gaps.items():
        for name in names:
            # Against the filled shifts alone, and against the right picks elsewhere.
            alone = broken(fill(base, {gap: name})) - standing
            whole = broken(fill(base, works[0] | {gap: name})) - standing
            assert alone == whole and len(whole) == (name != works[0][gap]), (gap, name, whole)
            print(" ", *gap, name, "RIGHT" if name == works[0][gap] else whole)
