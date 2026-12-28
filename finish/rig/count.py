"""What a run cost: `count.py RUN...`. Dollars are the agent's alone, at list prices; the wait
is from each thing the person did to the next thing they could use, summed."""

import json
import sys
from pathlib import Path

# $ a million tokens: input, written for 5 minutes, written for an hour, read again, output.
PRICES = {"claude-sonnet-5-6": (2, 2.5, 4, 0.1, 10), "claude-opus-5-6": (4, 5, 8, 0.2, 20)}


def lines(path):
    return [json.loads(x) for x in path.read_text().splitlines()] if path.exists() else []


def dollars(home: Path) -> float:
    """Every model call in the home's transcripts, subagents' and forks' included, once each."""
    calls = {}
    for path in home.glob(".claude/projects/**/*.jsonl"):
        for x in lines(path):
            if x.get("type") == "assistant" and x["message"].get("usage"):
                calls[x["message"]["id"]] = x["message"]
    total = 0.0
    for call in calls.values():
        if call["model"].startswith("<"):
            continue
        use, price = call["usage"], PRICES[call["model"]]
        hour = (use.get("cache_creation") or {}).get("ephemeral_1h_input_tokens", 0)
        five = use.get("cache_creation_input_tokens", 0) - hour
        total += sum(n * p for n, p in zip((use["input_tokens"], five, hour, use.get("cache_read_input_tokens", 0), use["output_tokens"]), price)) / 1e6
    return total


def waited(used: list[dict]) -> float:
    """From an act's end to the end of the last of the waits that follow it, thinking aside."""
    total, act = 0.0, None
    for use in used:
        if use["tool"] == "wait":
            total += use["until"] - (act or use["at"])
            act = use["until"]
        elif use["tool"] in ("say", "keys", "open") or (use["tool"] == "browser" and use["args"][:1] in (["click"], ["press"])):
            act = use["until"]
        else:
            act = None
    return total


for run in map(Path, sys.argv[1:]):
    used, moments = lines(run / "person/desk/used.jsonl"), lines(run / "moments.jsonl")
    morning = next((m["at"] for m in moments if m.get("day") == 2), None)
    note = next((u["until"] for u in used if u["tool"] == "note"), None)
    print(json.dumps({
        "run": run.name, "agent_dollars": round(dollars(run / "home"), 2),
        "minutes_waited": round(waited(used) / 60, 1),
        "approvals": len(lines(run / "approvals.jsonl")),
        "seconds_until_they_could_say": round(note - morning) if note and morning else None,
        "left_while": next((m["left"] for m in moments if "left" in m), None),
        "person_dollars": [s.get("total_cost_usd") for s in json.loads((run / "person.json").read_text())],
    }))  # fmt: skip
