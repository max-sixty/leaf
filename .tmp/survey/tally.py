"""Tally the arrival survey: base beside head for each case, window and height.

    python3 .tmp/survey/tally.py DIR"""

import json
import sys
from collections import Counter
from pathlib import Path

rows = [
    json.loads(line)
    for path in sorted(Path(sys.argv[1]).glob("survey-*.jsonl"))
    for line in path.read_text().splitlines()
]
by = {}
for row in rows:
    by.setdefault(row["key"], {})[row["arm"]] = row

failed = [k for k, arms in by.items() if any("failed" in a for a in arms.values())]
pairs = {k: a for k, a in by.items() if k not in failed and {"base", "head"} <= set(a)}
print(f"{len(by)} keys, {len(pairs)} paired, {len(failed)} with a failed arm")


def shown(arm, stage):
    return (arm.get(stage) or {}).get("shown") if stage == "opened" else arm.get(stage)


opening = Counter()
answer = Counter()
sides = Counter()
covers = Counter()
scroll = Counter()
less, more, lost, gained = [], [], [], []
for key, arms in sorted(pairs.items()):
    b, h = shown(arms["base"], "opened"), shown(arms["head"], "opened")
    if not b or not h:
        continue
    sides[(b["side"], h["side"])] += 1
    d = h["seen"] - b["seen"]
    kind = "more" if d > 20 else "less" if d < -20 else "same"
    opening[kind] += 1
    if kind == "less":
        less.append((key, b["side"], h["side"], b["seen"], h["seen"], b["total"]))
    if kind == "more":
        more.append((key, b["side"], h["side"], b["seen"], h["seen"], b["total"]))
    scroll[(arms["base"]["opened"]["scrolled"] != 0, arms["head"]["opened"]["scrolled"] != 0)] += 1
    covers[(bool(arms["base"]["found"].get("covers_quote")), bool(arms["head"]["found"].get("covers_quote")))] += 1
    if "answered" in arms["base"] and "answered" in arms["head"]:
        whole = lambda r: r["last"] >= 0.99 and not r["news"]  # noqa: E731
        pair = (whole(arms["base"]["answered"]), whole(arms["head"]["answered"]))
        answer[pair] += 1
        if pair == (True, False):
            lost.append(key)
        if pair == (False, True):
            gained.append(key)

print("sides (base, head):", dict(sides))
print("thread shown at opening, head vs base:", dict(opening))
print("page scrolled at opening (base, head):", dict(scroll))
print("covers its quoted words (base, head):", dict(covers))
print("answer whole on arrival (base, head):", dict(answer))
print("\nhead shows less at opening:")
for row in less:
    print("  ", row)
print("\nhead shows more at opening:")
for row in more:
    print("  ", row)
print("\nanswer whole at base only:", lost)
print("answer whole at head only:", gained)
print("\nfailed:", failed[:40])
