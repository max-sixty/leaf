"""Work out `truth.md`'s lists from the folder: python check.py"""

import csv
from collections import Counter
from pathlib import Path

rows = {
    r["id"]: r for r in csv.DictReader((Path(__file__).parent / "folder/tasks.csv").open())
}
# What Thursday's standup says against the file.
rows["NB-10"].update(state="In progress", blocked_by="")
rows["NB-11"].update(state="In progress")

print(len(rows), "tasks", Counter(r["state"] for r in rows.values()))
for day in ("2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"):
    late = [i for i, r in rows.items() if r["state"] != "Done" and r["due"] < day]
    print("late on", day, late)
print("blocked", {i: r["blocked_by"] for i, r in rows.items() if r["state"] == "Blocked"})
assert all((r["state"] == "Blocked") == bool(r["blocked_by"]) for r in rows.values())
