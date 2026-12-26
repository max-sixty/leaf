"""Opens the key: the sentences that stood still and that the third checker confirmed as false in some setting, and pages a side with one, on every
reading of the results. Writes results/step-one.json: count.py."""
import json

import common

rows = []
eye = json.loads((common.HERE / "results/by-eye.json").read_text())
for code, (side, page) in common.CODES.items():
    firsts = [json.loads(f.read_text()) for f in sorted((common.WORK / "first").glob(f"{code}-*.json"))]
    third = json.loads((common.WORK / "third" / f"{code}.json").read_text())
    said = [{f["words"] for f in one["false"]} for one in firsts]
    claims = [{**{k: third["disputed"][s["number"] - 1][k] for k in ("words", "setting")}, "confirmed": s["is"] == "false", "misleads": s["misleads"], "working": s["working"]} for s in third["settled"] if s["is"] != "same as"]
    rows.append({"side": side, "page": page, "code": code, "sentences no control moved": common.sentences(code), "checkers' counts": [len(s) for s in said], "my count": len(eye.get(code, [])), "claims": claims, "dollars": round(sum(o["dollars"] for o in firsts) + third["dollars"], 3)})
rows.sort(key=lambda r: (r["side"] != "today", r["page"]))
print("| pages of 8 with a stale sentence | today | named |\n|---|---|---|")
for name, has in (
    ("confirmed (the bar's count)", lambda r: any(c["confirmed"] for c in r["claims"])),
    ("confirmed, and it would mislead", lambda r: any(c["confirmed"] and c["misleads"] for c in r["claims"])),
    ("called by the first checker", lambda r: r["checkers' counts"][0] > 0),
    ("called by the second checker", lambda r: r["checkers' counts"][1] > 0),
    ("called by me, sides hidden", lambda r: r["my count"] > 0),
):
    print(f"| {name} |", " | ".join(str(sum(has(r) for r in rows if r["side"] == side)) for side in common.SIDES), "|")
for name, has in (("sentences confirmed", lambda c: c["confirmed"]), ("those that would mislead", lambda c: c["confirmed"] and c["misleads"])):
    print(f"| {name} |", " | ".join(str(sum(has(c) for r in rows if r["side"] == side for c in r["claims"])) for side in common.SIDES), "|")
for r in rows:
    print(r["side"], r["page"], sum(c["confirmed"] for c in r["claims"]), sum(c["confirmed"] and c["misleads"] for c in r["claims"]))
print("checkers", round(sum(r["dollars"] for r in rows), 2))
(common.HERE / "results/step-one.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False) + "\n")
