"""How each thing the person said reached each agent, from the files a set keeps.

    uv run --frozen python dev/real-job/routes.py dev/real-job/results-4 ...

Prints every message in order, with its minute, whether it went by the page's form, a
comment, a reply on the page or the chat, and its words. A press on a plain page's own
form shows only in `person-did.jsonl`, so its clicks and copies are read there by hand.
"""

import json
import re
import sys
from pathlib import Path

from score import at, lines


def on_page(log: list[dict]) -> list[tuple[float, str, str]]:
    sent, seen = [], set()
    for event in log:
        kind = event["kind"]
        if event["author"] != "user" or kind not in (
            "comment",
            "reply",
            "action",
            "undo",
        ):
            continue
        if kind == "action" and event["verb"] == "tune":
            continue
        if (key := event.get("attempt", event["id"])) in seen:
            continue
        seen.add(key)
        # A pick is made in the page's own form, or in a question the agent asked in a thread.
        form = (event.get("meaning") or {}).get("scope") == "page"
        route = kind if kind != "action" else "form" if form else "pick"
        what = event.get("text") or json.dumps(event.get("detail"), ensure_ascii=False)
        sent.append((at(event["ts"]), f"{route} {event.get('verb', '')}".strip(), what))
    return sent


def show(run: Path) -> None:
    print(f"\n== {run.parent.name} {run.name}")
    order = run.name.rsplit("-", 1)[0].split("-")[-2:]
    did = lines(run / "person-did.jsonl")
    for label, kind in zip("AB", order, strict=True):
        used = [u for u in did if u["label"] == label]
        start = next(u["at"] for u in used if u["args"][:1] == ["--request"])
        said = [
            (u["at"], "chat", u["args"][0])
            for u in used
            if u["tool"] == "chat" and u["args"] and not u["args"][0].startswith("--")
        ]
        away = [(u["at"], "AWAY", "") for u in used if u["tool"] == "away"]
        said += on_page(lines(run / f"{kind}-log.jsonl")) + away
        for t, route, words in sorted(said):
            words = re.sub(r"\s+", " ", words)[:420]
            print(f"  {kind:5} {(t - start) / 60:5.1f}  {route:14} {words}")


for argument in sys.argv[1:]:
    for run in sorted(Path(argument).glob("*/")):
        show(run)
