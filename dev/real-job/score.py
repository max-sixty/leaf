"""What each run cost, from its own records: `costs.json` beside them, and a line printed.

    uv run --frozen python dev/real-job/score.py RUN_DIRECTORY...

Everything is counted up to the question the rig asks after the person has left.
"""

import json
import re
import sys
from datetime import datetime
from itertools import pairwise
from pathlib import Path

from leaf_dev.arms import price_usage

# Each is one press. A selection drawn with the mouse is one, at its `mousedown`.
PRESSES = {"click", "dblclick", "press", "check", "uncheck", "select", "mousedown"}
TYPING = {"fill": 2, "type": 1}


def lines(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.open()] if path.exists() else []


def at(text: str) -> float:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()


def leaf_pages(side: Path) -> list[Path]:
    """The Leaf pages of a side, in either place its skill says to keep one."""
    return [
        log.parent
        for kept in ("pages", "work/.leaf")
        for log in side.glob(f"{kept}/*/events.jsonl")
    ]


def page_log(run: Path, label: str) -> list[dict]:
    """The log of the Leaf page the person opened. An author also tries its page on a
    copy, whose log holds its own presses as the user's."""
    ports = {
        found[1]
        for use in lines(run / "used.jsonl")
        if use["label"] == label and use["args"][:1] == ["goto"]
        if (found := re.search(r"127\.0\.0\.1:(\d+)", use["args"][1]))
    }
    return [
        event
        for page in leaf_pages(run / label)
        for service in page.glob("service@*.json")
        if str(json.loads(service.read_text())["port"]) in ports
        for event in lines(service.parent / "events.jsonl")
    ]


def spans(used: list[dict], tool: str) -> list[tuple[float, float]]:
    """When the person had `tool` running, once where two of them overlap."""
    merged: list[tuple[float, float]] = []
    for start, end in sorted((u["at"], u["until"]) for u in used if u["tool"] == tool):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged


def words(text: str) -> int:
    return len(text.split())


def model_calls(side: Path, until: float) -> list[dict]:
    """Each model call once, from the session's transcript and its subagents'."""
    calls = {}
    for path in (side / "claude").rglob("*.jsonl"):
        for record in lines(path):
            message = record.get("message") or {}
            if (
                record.get("type") == "assistant"
                and message.get("usage")
                and at(record["timestamp"]) < until
            ):
                calls[message["id"]] = {
                    "model": message["model"], "usage": message["usage"],
                }  # fmt: skip
    return list(calls.values())


def leaf_calls(side: Path, until: float) -> list[dict]:
    """What Leaf's own hooks asked the model, which Claude Code logs apart from the
    session's transcript: each call's model as it is sent, its usage as it comes."""
    calls = []
    for path in (side / "claude").rglob("calls.jsonl.record"):
        model = None
        for record in lines(path):
            call = record.get("attachment") or {}
            if "sent" in call:
                model = call["sent"]["model"]
            elif "came" in call and at(record["timestamp"]) < until:
                usage = call["came"].get("usage")
                if usage:
                    calls.append({"model": model, "usage": usage})
    return calls


def spent(calls: list[dict]) -> dict:
    total = {"calls": len(calls), "read": 0, "written": 0, "out": 0, "dollars": 0.0}
    for call in calls:
        usage = call["usage"]
        total["read"] += usage.get("cache_read_input_tokens") or 0
        total["written"] += (usage.get("cache_creation_input_tokens") or 0) + (
            usage.get("input_tokens") or 0
        )
        total["out"] += usage.get("output_tokens") or 0
        total["dollars"] += price_usage(usage, call["model"]) or 0
    return {**total, "dollars": round(total["dollars"], 2)}


def turns(side: Path, until: float) -> float:
    """The minutes the agent's turns ran."""
    return round(
        sum(
            record["durationMs"]
            for path in (side / "claude").glob("*.jsonl")
            for record in lines(path)
            if record.get("subtype") == "turn_duration"
            and at(record["timestamp"]) < until
        )
        / 60000,
        1,
    )


def cost(run: Path, label: str) -> dict:
    side = run / label
    until = float((side / "quiz-at.txt").read_text())
    used = [use for use in lines(run / "used.jsonl") if use["label"] == label]
    chat = [
        use["args"][0]
        for use in used
        if use["tool"] == "chat" and use["args"] and not use["args"][0].startswith("--")
    ]
    keys = [k for use in used if use["args"][:1] == ["--keys"] for k in use["args"][1:]]
    browser = [
        use["args"] for use in used if use["tool"] == "browser" and not use["code"]
    ]
    typed = [
        args[TYPING[args[0]]]
        for args in browser
        if args[0] in TYPING and len(args) > TYPING[args[0]]
    ]
    addresses = [args[1] for args in browser if args[0] == "goto" and len(args) > 1]
    events = page_log(run, label)
    asked = next(use for use in used if use["args"][:1] == ["--request"])
    states = lines(side / "desk/states.jsonl")
    ready = next(
        at(s["at"])
        for s in states
        if s["state"] == "idle" and at(s["at"]) > asked["until"] + 5
    )

    def spent_in(tool):
        return sum(end - start for start, end in spans(used, tool))

    # A person can also wait before they first look at the chat again.
    before_looking = sum(
        gap
        for sent, following in pairwise(used)
        if sent["tool"] == "chat"
        and sent["args"]
        and (gap := following["at"] - sent["until"]) > 20
    )

    session, leaf = model_calls(side, until), leaf_calls(side, until)
    return {
        "kind": run.name.removesuffix(f"-{run.name.split('-')[-1]}").split("-")[
            -2 if label == "A" else -1
        ],
        "chat_messages": len(chat),
        "page_messages": len(
            {
                e.get("attempt", e["id"])
                for e in events
                if e["author"] == "user"
                and (
                    e["kind"] in ("comment", "reply")
                    or (e["kind"] == "action" and e["verb"] != "tune")
                )
            }
        ),
        "page_questions": sum(
            e["kind"] == "comment" and e["author"] == "agent" for e in events
        ),
        "words_in_chat": sum(map(words, chat)),
        "words_on_page": sum(map(words, typed)),
        "presses": sum(args[0] in PRESSES for args in browser) + len(keys),
        "reloads": sum(a[0] == "reload" for a in browser)
        + sum(address in addresses[:n] for n, address in enumerate(addresses)),
        "minutes_to_page": round((ready - asked["at"]) / 60, 1),
        "minutes_waiting": round((spent_in("wait") + before_looking) / 60, 1),
        "minutes_away": round(spent_in("away") / 60, 1),
        "permission_prompts": sum(
            at(p["at"]) < until for p in lines(side / "desk/approved.jsonl")
        ),
        "agent_minutes": turns(side, until),
        "session": spent(session),
        "leaf_hooks": spent(leaf),
        "dollars": round(spent(session)["dollars"] + spent(leaf)["dollars"], 2),
    }


if __name__ == "__main__":
    for argument in sys.argv[1:]:
        run = Path(argument)
        costs = {label: cost(run, label) for label in "AB"}
        (run / "costs.json").write_text(json.dumps(costs, indent=1))
        print(run.name, json.dumps(costs, indent=1))
