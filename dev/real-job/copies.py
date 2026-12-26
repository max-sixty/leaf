"""Whether a later answer on a Leaf page came before the phone copy was remade.

    uv run --frozen python dev/real-job/copies.py RUN_DIRECTORY...

For each message after the first, seconds from sending to the page's saves, to the answer in
words (on the page or in the chat), to each command that ran `leaf page export`, and to
the end of the turn. An answer that ends after the export has waited for it.
"""

import json
import re
import sys
from pathlib import Path

from score import at, lines, page_log


def exports(side: Path) -> list[tuple[float, float, str]]:
    """Each command that made the copy: when it was called, when it ended, its words."""
    found = []
    for path in (side / "claude").rglob("*.jsonl"):
        calls = {}
        for record in lines(path):
            if "timestamp" not in record:
                continue
            content = (record.get("message") or {}).get("content")
            for block in content if isinstance(content, list) else ():
                if block["type"] == "tool_use":
                    command = block["input"].get("command", "")
                    if re.search(r"page export", command):
                        calls[block["id"]] = (at(record["timestamp"]), command)
                elif block["type"] == "tool_result" and block["tool_use_id"] in calls:
                    began, command = calls[block["tool_use_id"]]
                    found.append((began, at(record["timestamp"]), command))
    return sorted(found)


def main(run: Path) -> None:
    order = run.name.rsplit("-", 1)[0].split("-")[-2:]
    label = "AB"[order.index("leaf")]
    side = run / label
    until = float((side / "quiz-at.txt").read_text())
    log = page_log(run, label)
    chat = [
        (at(c["at"]), c["from"], c["text"]) for c in lines(side / "desk/chat.jsonl")
    ]
    said = [(t, f"chat: {words}") for t, who, words in chat[1:] if who == "person"]
    said += [
        (at(e["ts"]), f"page: {e.get('text') or json.dumps(e.get('detail'))}")
        for e in log
        if e["author"] == "user" and e["kind"] in ("comment", "reply", "action")
        and e.get("verb") != "tune"
    ]  # fmt: skip
    said = sorted(s for s in said if s[0] < until - 1)
    copies = exports(side)
    print(f"== {run.name}")
    for i, (sent, words) in enumerate(said):
        end = said[i + 1][0] if i + 1 < len(said) else until
        within = [
            (at(e["ts"]), "saved")
            for e in log if e["kind"] == "activation"
        ] + [
            (at(e["ts"]), f"{'on it' if e.get('ephemeral') else 'ANSWER page'}: {(e.get('text') or '')[:110]!r}")
            for e in log if e["author"] == "agent" and e["kind"] in ("reply", "comment")
        ] + [
            (t, f"ANSWER chat: {x[:110]!r}") for t, who, x in chat if who == "agent"
        ] + [
            (began, f"copy command starts, {ended - began:.0f}s") for began, ended, _ in copies
        ] + [
            (at(s["at"]), "idle") for s in lines(side / "desk/states.jsonl") if s["state"] == "idle"
        ]  # fmt: skip
        print(f"  {words[:90]!r}")
        for t, what in sorted(within):
            if sent < t < end:
                print(f"    {t - sent:6.1f}  {what}")


if __name__ == "__main__":
    for argument in sys.argv[1:]:
        main(Path(argument))
