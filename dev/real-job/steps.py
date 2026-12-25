"""Each step of a session in the order it happened, with its seconds and dollars.

    uv run --frozen python dev/real-job/steps.py RUN_DIRECTORY...

Prints, for each side of a run, every model step, command and hook from the request to the
rig's last question, with a mark where the first turn ended and at each of the person's
messages. Leaf's own model calls, which run beside the session, are marked `(beside)`: their
dollars are the session's and their seconds aren't. A command's steps carry the names
`extra.py` counts them under, and the seconds of a turn's steps add up to the turn.
"""

import json
import sys
from pathlib import Path

from extra import first_turn_ended, name_of_call
from score import at, lines, page_log
from waits import walk

from leaf_dev.arms import price_usage


def steps(side: Path, until: float) -> list[dict]:
    found, drivers = [], set()
    for path in (side / "claude").glob("*.jsonl"):
        said, calls, own = {}, {}, [r for r in lines(path) if not r.get("isSidechain")]
        for record, content, since, now in walk(own):
            if now > until:
                break
            message = record.get("message") or {}
            row = {"at": since, "seconds": now - since, "dollars": 0.0, "end": now}
            if record["type"] == "assistant":
                one = said.get(message["id"])
                if one is None:
                    one = said[message["id"]] = {
                        **row, "seconds": 0, "kind": "model", "what": [],
                        "dollars": price_usage(message["usage"], message["model"]) or 0,
                    }  # fmt: skip
                    found.append(one)
                one["seconds"] += row["seconds"]
                one["end"] = now
                # A record written later in the step holds the step's whole usage.
                one["dollars"] = price_usage(message["usage"], message["model"]) or 0
                one["out"] = message["usage"].get("output_tokens")
                for block in content:
                    if block["type"] == "tool_use":
                        given = block["input"]
                        name = name_of_call(block["name"], given, drivers)
                        words = given.get("command") or json.dumps(given)
                        calls[block["id"]] = (name, f"{block['name']}: {words}")
                        one["what"].append(name)
                    elif block["type"] == "text":
                        one["what"].append(f"says {block['text'][:60]!r}")
                continue
            told = [b for b in content if b["type"] == "tool_result"]
            if told:
                name, words = calls.get(told[0]["tool_use_id"], ("?", "?"))
                found.append({**row, "kind": f"command, {name}", "what": [words]})
            elif record["type"] == "attachment":
                about = record["attachment"]
                hook = " ".join(
                    str(about.get(k, "")) for k in ("type", "hookEvent", "hookName")
                )
                found.append({**row, "kind": "hook or context", "what": [hook]})
            elif record["type"] == "system":
                found.append({**row, "kind": "stop hook", "what": [""]})
            else:
                first = content[0].get("text", "") if content else ""
                found.append({**row, "kind": "prompt", "what": [first[:80]]})
    for path in (side / "claude").rglob("calls.jsonl.record"):
        model = sent = None
        for record in lines(path):
            call = record.get("attachment") or {}
            if "sent" in call:
                model, sent = call["sent"]["model"], at(record["timestamp"])
            elif "came" in call and (now := at(record["timestamp"])) < until:
                found.append({
                    "at": sent or now, "end": now, "seconds": now - (sent or now),
                    "dollars": price_usage(call["came"].get("usage"), model) or 0,
                    "kind": "Leaf's own model call (beside)", "what": [str(model)],
                })  # fmt: skip
    return sorted(found, key=lambda s: s["at"])


def main(run: Path) -> None:
    order = run.name.rsplit("-", 1)[0].split("-")[-2:]
    for label, kind in zip("AB", order, strict=True):
        side = run / label
        until = float((side / "quiz-at.txt").read_text())
        chat = lines(side / "desk/chat.jsonl")
        start = next(at(c["at"]) for c in chat if c["from"] == "person")
        marks = [(first_turn_ended(side), "FIRST TURN ENDED")]
        marks += [
            (at(c["at"]), f"CHAT {c['from']}: {c['text'][:90]!r}")
            for c in chat if at(c["at"]) < until
        ]  # fmt: skip
        marks += [
            (at(e["ts"]), f"PAGE {e['author']} {e['kind']}: {str(e.get('text'))[:90]!r}")
            for e in page_log(run, label) if at(e["ts"]) < until
        ]  # fmt: skip
        print(f"\n# {run.name} {label} {kind}")
        rows = [(s["at"], s) for s in steps(side, until)] + marks
        for when, row in sorted(rows, key=lambda r: r[0]):
            if isinstance(row, str):
                print(f"{when - start:7.1f} --- {row}")
            else:
                print(
                    f"{when - start:7.1f} {row['seconds']:6.1f}s ${row['dollars']:.3f} "
                    f"{row['kind']}: {' | '.join(row['what'])[:230]!r} {row.get('out', '')}"
                )


if __name__ == "__main__":
    for argument in sys.argv[1:]:
        main(Path(argument))
