"""Each call Leaf's hooks made in a finished review, and what the first page held.

    uv run --frozen python dev/real-job/checks.py RUN_DIRECTORY

Prints, in seconds after the request: every person's message, press and look, every end of
the agent's turns, every save of the page's HTML and data, and every call Leaf made with its
tokens, dollars and answer. Writes `checks.json` beside the run.
"""

import json
import sys
from pathlib import Path

from review import clock, spoken
from score import at, lines, page_log

from leaf_dev.arms import price_usage


def leaf_made(side: Path, start: float) -> list[dict]:
    rows, answer, sent = [], "", {}
    path = next((side / "claude").rglob("calls.jsonl.record"), None)
    for record in lines(path) if path else []:
        said, call = record.get("message") or {}, record.get("attachment") or {}
        if record.get("type") == "assistant":
            content = said["content"]
            answer = content if isinstance(content, str) else "".join(
                part.get("text", "") for part in content
            )  # fmt: skip
        elif "sent" in call:
            sent, answer = {**call["sent"], "at": record["timestamp"]}, ""
        elif "came" in call and (usage := call["came"].get("usage")):
            rows.append({
                "at": round(at(record["timestamp"]) - start),
                "source": call.get("source"),
                "input": usage["input_tokens"],
                "cache_written": usage["cache_creation_input_tokens"],
                "cache_read": usage["cache_read_input_tokens"],
                "output": usage["output_tokens"],
                "dollars": round(price_usage(usage, sent["model"]) or 0, 4),
                "answer": answer,
            })  # fmt: skip
    return rows


def main(run: Path) -> None:
    side = run / "A"
    start, end = clock(run, "A")
    made = leaf_made(side, start)
    said = [(end - start, "—— the person's last act")]
    for use in lines(run / "used.jsonl"):
        what = " ".join(use["args"])[:90]
        said.append((use["at"] - start, f"person {use['tool']} {what} (read {use.get('read', 0)} s)"))  # fmt: skip
    for entry in spoken(run, "A"):
        said.append((at(entry["at"]) - start, f"{entry['from']} SAID {entry['text'][:160]!r}"))  # fmt: skip
    was = None
    for state in lines(side / "desk/states.jsonl"):
        if state["state"] == "idle" and was != "idle":
            said.append((at(state["at"]) - start, "the agent's turn ended"))
        was = state["state"]
    for each in lines(side / "page-files.jsonl"):
        name = each["path"].split("/pages/")[-1]
        if name.endswith(("index.html", ".css")) or "/data/" in name:
            said.append((each["at"] - start, f"saved {name} as {each['kept']}"))
    for event in page_log(run, "A"):
        said.append((at(event["ts"]) - start, f"log {event['author']} {event['kind']} {str(event.get('text') or '')[:100]!r}"))  # fmt: skip
    for call in made:
        said.append((call["at"], f"LEAF'S {call['source']} ${call['dollars']} read {call['cache_read']} in {call['input']} out {call['output']}: {call['answer'][:300]}"))  # fmt: skip
    for when, what in sorted(said):
        print(f"{when:6.0f} {what}")
    (run / "checks.json").write_text(json.dumps(made, indent=1))
    print(
        "Leaf's own calls:", len(made), "$", round(sum(c["dollars"] for c in made), 3)
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
