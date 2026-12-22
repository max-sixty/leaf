"""How long each side kept the person waiting, from a run's own records.

    uv run --frozen python dev/real-job/phases.py RUN_DIRECTORY...

One line a side: minutes until there is a page to read and until it is finished, then
for each later message minutes until something on the page answers it and until the
turn that took it ends, then dollars with Leaf's hooks apart.
"""

import json
import re
import sys
from pathlib import Path

from score import at, leaf_calls, lines, model_calls, page_log, spent


def saves(side: Path, plain: bool, log: list[dict]) -> list[float]:
    """When the page changed: Leaf's log says; otherwise each shell or file call of the
    agent's that wrote the page's HTML."""
    if not plain:
        return [at(e["ts"]) for e in log if e["kind"] in ("activation", "version")]
    found = []
    for path in (side / "claude").rglob("*.jsonl"):
        writing = set()
        for record in lines(path):
            if "timestamp" not in record:
                continue
            content = (record.get("message") or {}).get("content")
            for block in content if isinstance(content, list) else ():
                if block["type"] == "tool_use":
                    said = json.dumps(block["input"])
                    if block["name"] in ("Write", "Edit") or re.search(
                        r"\.html|build|\bed\w*\.py|<<", said
                    ):
                        writing.add(block["id"])
                elif block["type"] == "tool_result" and block["tool_use_id"] in writing:
                    found.append(at(record["timestamp"]))
    return sorted(found)


def phases(run: Path, label: str) -> dict:
    side = run / label
    plain = not (side / "pages").exists()
    until = float((side / "quiz-at.txt").read_text())
    log = page_log(run, label)
    changed = saves(side, plain, log)
    states = [(at(s["at"]), s["state"]) for s in lines(side / "desk/states.jsonl")]
    said = [
        (at(c["at"]), "chat")
        for c in lines(side / "desk/chat.jsonl")
        if c["from"] == "person" and at(c["at"]) < until - 1
    ]
    said += [
        (at(e["ts"]), "page")
        for e in log
        if e["author"] == "user"
        and (
            e["kind"] in ("comment", "reply")
            or (e["kind"] == "action" and e["verb"] != "tune")
        )
        and at(e["ts"]) < until
    ]
    said.sort()

    def idle_after(t):
        return next((when for when, s in states if s == "idle" and when > t + 4), until)

    # What the page's own words say back: a save, or a message or status of the agent's.
    shown = sorted(
        changed
        + [
            at(e["ts"])
            for e in log
            if e["author"] == "agent"
            and e["kind"] in ("reply", "task", "status", "comment")
        ]
    )
    first = said[0][0]
    later = []
    for sent, where in said[1:]:
        done = idle_after(sent)
        heard = next((t for t in shown if t > sent), None)
        later.append(
            {
                "at": round((sent - first) / 60, 1),
                "where": where,
                "heard": round((heard - sent) / 60, 2)
                if heard and heard <= done
                else None,
                "done": round((done - sent) / 60, 2),
            }
        )
    return {
        "side": "plain" if plain else "leaf",
        "readable": round((min(t for t in changed if t > first) - first) / 60, 2),
        "finished": round((idle_after(first) - first) / 60, 2),
        "later": later,
        "session_dollars": spent(model_calls(side, until))["dollars"],
        "hook_dollars": spent(leaf_calls(side, until))["dollars"],
    }


if __name__ == "__main__":
    for argument in sys.argv[1:]:
        run = Path(argument)
        got = [phases(run, label) for label in "AB" if (run / label).exists()]
        (run / "phases.json").write_text(json.dumps(got, indent=1))
        for one in got:
            print(
                f"{run.name:38} {one['side']:5} readable {one['readable']:5} "
                f"finished {one['finished']:5}  ${one['session_dollars']:.2f} + "
                f"${one['hook_dollars']:.2f} hooks\n    "
                + "  ".join(
                    f"[{x['at']} {x['where']} heard {x['heard']} done {x['done']}]"
                    for x in one["later"]
                )
            )
