"""Rank the acts by what the phone costs over the desk, times how often a day has them.

    python3 campaign/phone-acts/tally.py [chromium|webkit] [--md]

A move is one touch, press or key, or one flick or wheel turn that carries the page 70% of
the window. Words typed are left out of both. `DAILY` is an assumption: a working day of
about ten pages, most of them read to the end, with some 25 comments and 20 answers."""
import json
import re
import sys

DAILY = {
    "comment-word": 6, "comment-phrase": 8, "comment-paragraph": 5, "comment-row": 1.5,
    "comment-option": 1, "comment-bar": 0.5, "comment-picture": 1.5, "comment-page": 5,
    "comment-code": 2, "draw-picture": 1, "comment-paste": 1, "comment-three": 2, "comment-read-on": 15,
    "reply-arrived": 10, "thread-long": 2, "thread-triage": 2, "thread-edit": 1,
    "thread-react": 2, "find-thread": 1, "draft-resume": 1,
    "answer-sight": 10, "answer-three": 3, "answer-change": 1, "answer-words": 3,
    "answer-several": 1, "answer-list": 2, "undo": 2,
    "draft-edit": 2, "suggestion": 2, "copy-draft": 1,
    "look-table": 3, "look-table-wide": 1, "look-diff": 4, "look-diagram": 1,
    "look-picture": 3, "look-slider": 1, "look-large": 2, "look-value": 2, "gloss": 2,
    "read-page": 10,
    "find-word": 1, "find-section": 4, "find-changed": 3, "follow-link": 2,
    "playground": 1, "playground-feel": 1, "board": 1,
    "fleet-pages": 12, "fleet-answer": 4, "fleet-new": 2,
    "close-all": 10, "tasks": 1,
}


def count(result):
    steps = result["steps"]
    touch = sum(s["kind"] in ("press", "hold", "drag") for s in steps)
    keys = sum(
        len(s["what"].replace(" (held)", "").split()) for s in steps if s["kind"] == "key"
    )
    turns = sum(s.get("turns", 0) for s in steps if s["kind"] == "scroll")
    px = sum(abs(s.get("px", 0)) for s in steps if s["kind"] == "scroll")
    hits = [s["hit"] for s in steps if s.get("hit") and min(s["hit"]) > 1]
    subject = [s["subject"] for s in steps if s["subject"] is not None]
    return {
        "touch": touch, "keys": keys, "turns": turns, "px": round(px),
        "moves": touch + keys + turns,
        "most": max((s["leaf"] for s in steps), default=0),
        "left": steps[-1]["leaf"] if steps else 0,
        "least": min(subject) if subject else None,
        "hit": min(hits, key=lambda h: h[0] * h[1]) if hits else None,
        "unseen": sum(s.get("seen") is False for s in steps),
        "told": any("told" in s for s in steps),
        "failed": "failed" in result,
    }


def main():
    engine = next((a for a in sys.argv[1:] if not a.startswith("-")), "chromium")
    results = json.load(open(f".tmp/phone-acts/{engine}/results.json"))
    names = dict(re.findall(r'id: "([\w-]+)",\s*name: "([^"]+)"', open("campaign/phone-acts/acts.ts").read()))
    names |= dict(re.findall(r'(?:whole|look)\(\s*"([\w-]+)",\s*"([^"]+)"', open("campaign/phone-acts/acts.ts").read()))
    rows = []
    for act, often in DAILY.items():
        if f"{act}/desk" not in results or f"{act}/phone" not in results:
            print("missing", act, file=sys.stderr)
            continue
        desk, phone = (count(results[f"{act}/{d}"]) for d in ("desk", "phone"))
        rows.append((act, often, desk, phone, phone["moves"] - desk["moves"]))
    rows.sort(key=lambda r: (-r[4] * r[1], -r[4]))

    def cell(c):
        parts = [f"{c[k]}{m}" for k, m in (("touch", "t"), ("keys", "k"), ("turns", "s")) if c[k]]
        return f"{c['moves']} ({' '.join(parts) or 'none'})" + (" FAILED" if c["failed"] else "")

    print("| act | id | desk | phone | +moves | a day | +/day | Leaf covers, most | left | subject clear, least | smallest hit, phone | needs telling |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    pct = lambda v: "–" if v is None else f"{v:.0%}"
    for act, often, d, p, more in rows:
        hit = "–" if not p["hit"] else "{}×{}".format(*p["hit"])
        told = {(1, 1): "both", (1, 0): "desk", (0, 1): "phone", (0, 0): ""}[(d["told"], p["told"])]
        print(f"| {names.get(act, act)} | {act} | {cell(d)} | {cell(p)} | {more:+d} | {often:g} | {more * often:+g} | {pct(d['most'])} → {pct(p['most'])} | {pct(d['left'])} → {pct(p['left'])} | {pct(d['least'])} → {pct(p['least'])} | {hit} | {told} |")
    print(f"\n{len(rows)} acts; +{sum(max(0, r[4]) * r[1] for r in rows):g} moves a day where the phone is worse")


if __name__ == "__main__":
    main()
