"""The right numbers for the question about cats, from the file itself.

python animals.py animal_rescues.csv
"""

import csv
import sys
from collections import Counter, defaultdict
from datetime import datetime

rows = list(csv.DictReader(open(sys.argv[1], encoding="utf-8", errors="replace")))
cats = [r for r in rows if r["animal_group_parent"].strip().lower() == "cat"]
exact = [r for r in rows if r["animal_group_parent"] == "Cat"]
money = lambda rs: sum(
    float(r["incident_notional_cost"])
    for r in rs
    if r["incident_notional_cost"] != "NULL"
)
when = [datetime.strptime(r["date_time_of_call"], "%d/%m/%Y %H:%M") for r in rows]
print("rows", len(rows), "first", min(when), "last", max(when))
print(
    "cats", len(cats), "written Cat", len(exact), "written cat", len(cats) - len(exact)
)
print(
    "numbers NA",
    sum(r["incident_number"] == "NA" for r in rows),
    "first with NA",
    min(w for w, r in zip(when, rows, strict=True) if r["incident_number"] == "NA"),
    "distinct",
    len({r["incident_number"] for r in rows}),
)
print(
    "other columns all alike in two rows:",
    len(rows)
    - len({tuple(v for k, v in r.items() if k != "incident_number") for r in rows}),
)
print(
    "year | cats | written Cat | cost | no cost | hours | mean cost | per hour | all rescues | Jan-May cats | Jan-May cost"
)
for y in map(str, range(2009, 2022)):
    c = [r for r in cats if r["cal_year"] == y]
    e = [r for r in exact if r["cal_year"] == y]
    early = [r for r in c if int(r["date_time_of_call"][3:5]) <= 5]
    paid = [r for r in c if r["incident_notional_cost"] != "NULL"]
    hrs = sum(float(r["pump_hours_total"]) for r in paid)
    print(
        y,
        len(c),
        len(e),
        f"{money(c):.0f}",
        len(c) - len(paid),
        f"{hrs:.0f}",
        f"{money(c) / len(paid):.0f}",
        dict(Counter(r["hourly_notional_cost"] for r in c)),
        sum(r["cal_year"] == y for r in rows),
        len(early),
        f"{money(early):.0f}",
    )
print(
    "total cost of cats",
    money(cats),
    "no cost",
    sum(r["incident_notional_cost"] == "NULL" for r in cats),
)
print(
    "cost is hours x rate for",
    sum(
        float(r["pump_hours_total"]) * float(r["hourly_notional_cost"])
        == float(r["incident_notional_cost"])
        for r in cats
        if r["incident_notional_cost"] != "NULL"
    ),
    "of",
    sum(r["incident_notional_cost"] != "NULL" for r in cats),
)
for label, some in (
    ("whole file", cats),
    ("2020", [r for r in cats if r["cal_year"] == "2020"]),
    ("2018 to 2020", [r for r in cats if r["cal_year"] in ("2018", "2019", "2020")]),
):
    n, m = Counter(), defaultdict(float)
    for r in some:
        b = r["borough"].strip().lower()
        n[b] += 1
        m[b] += money([r])
    raw = Counter(r["borough"] for r in some)
    print("boroughs", label, len(n), "as written", len(raw))
    print("  ", [(b, k, round(m[b])) for b, k in n.most_common(12)])
    print("   as written:", raw.most_common(8))
print("property, cats", Counter(r["property_category"] for r in cats).most_common())
print(
    "service, cats",
    Counter(r["special_service_type_category"] for r in cats).most_common(),
)
