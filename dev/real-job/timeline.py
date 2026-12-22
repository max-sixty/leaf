"""Where each session's time went: every model step and tool call, with its seconds.

    uv run --frozen python dev/real-job/timeline.py TRANSCRIPT.jsonl [--long]

A step's seconds run from the end of what came before it to the end of the model's
answer; a tool call's from that answer to its result.
"""

import json
import sys
from datetime import datetime


def at(record: dict) -> float:
    return datetime.fromisoformat(
        record["timestamp"].replace("Z", "+00:00")
    ).timestamp()


def main(path: str, long: bool) -> None:
    width = 2000 if long else 150
    start = last = None
    for line in open(path):
        record = json.loads(line)
        if "timestamp" not in record or record.get("isSidechain"):
            continue
        kind, now = record.get("type"), at(record)
        if kind not in ("user", "assistant", "attachment"):
            continue
        start = start or now
        last = last or now
        content = (record.get("message") or {}).get("content") or []
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        if kind == "attachment":
            what = record["attachment"]
            said = json.dumps(what, ensure_ascii=False)
            content = [{"type": "text", "text": f"<{what.get('type')}> {said}"}]
        for block in content:
            if block["type"] == "tool_use":
                words = f"CALL {block['name']} {json.dumps(block['input'], ensure_ascii=False)}"
            elif block["type"] == "tool_result":
                inner = block.get("content")
                if isinstance(inner, list):
                    inner = " ".join(x.get("text", f"<{x['type']}>") for x in inner)
                words = f"  -> {inner}"
            elif block["type"] == "thinking":
                words = "THINK " + block.get("thinking", "")
            else:
                words = f"{kind.upper()} {block.get('text', '')}"
            size = len(words)
            words = " ".join(words.split())[:width]
            print(f"{(now - start) / 60:6.2f} {now - last:6.1f}s {size:6d} {words}")
        last = now


if __name__ == "__main__":
    main(sys.argv[1], "--long" in sys.argv)
