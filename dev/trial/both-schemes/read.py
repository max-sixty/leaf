"""Read one builder's transcript: what it read, saved and was refused, and what it cost.

    uv run --frozen python dev/trial/both-schemes/read.py takings main 1 [WORD ...]

With words, prints each block that holds one of them, numbered, instead of the counts. The
gaps themselves were judged by hand from those numbered blocks.
"""

import json
import re
import sys
from datetime import datetime
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import price_usage

RUNS = ROOT / ".tmp/both-schemes/runs"


def blocks(out: Path):
    """Each text, thought, call and result in order, as (number, seconds, kind, words)."""
    live = Path((out / "root.txt").read_text()) / "home/.claude/projects"
    where = live if live.is_dir() else out / "transcripts"
    path = max(where.glob("*/*.jsonl"), key=lambda p: p.stat().st_size)
    start, number, usage = None, 0, {}
    for line in path.read_text().splitlines():
        record = json.loads(line)
        if record.get("type") not in ("assistant", "user") or "timestamp" not in record:
            continue
        at = datetime.fromisoformat(record["timestamp"]).timestamp()
        start = start or at
        message = record["message"]
        if record["type"] == "assistant" and "usage" in message:
            usage[message["id"]] = (at - start, message["model"], message["usage"])
        content = message["content"]
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        for block in content:
            number += 1
            kind = block["type"]
            if kind == "text" and record["type"] == "user":
                kind = "given"
            body = (
                block.get("text")
                or block.get("thinking")
                or block.get("input")
                or block.get("content")
                or ""
            )
            if not isinstance(body, str):
                if kind == "tool_result":
                    body = "\n".join(b.get("text", "[picture]") for b in body)
                else:
                    body = "\n".join(f"{k}: {v}" for k, v in body.items())
            yield number, at - start, kind, body, usage


def main(request: str, arm: str, turn: str, *words: str) -> None:
    out = RUNS / f"{request}-{arm}-{turn}"
    every, usage = [], {}
    for number, seconds, kind, body, usage in blocks(out):  # noqa: B007
        every.append((number, seconds, kind, body))
    if words:
        wanted = re.compile("|".join(words))
        for number, seconds, kind, body in every:
            lines = body.splitlines()
            for at, line in enumerate(lines):
                if wanted.search(line):
                    print(f"{number} {seconds:.0f}s {kind} L{at}: {line.strip()[:300]}")
        return
    calls = [e for e in every if e[2] == "tool_use"]
    results = [e for e in every if e[2] == "tool_result"]
    print(f"{len(calls)} calls, {every[-1][1]:.0f} s")
    print(f"characters returned by tools: {sum(len(e[3]) for e in results)}")
    spent = 0.0
    for at, model, used in sorted(usage.values(), key=lambda u: u[0]):
        spent += price_usage(used, model) or 0
        print(f"{at:.0f}s ${spent:.2f}")


if __name__ == "__main__":
    main(*sys.argv[1:])
