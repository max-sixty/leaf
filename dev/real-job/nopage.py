"""What a page from Leaf cost beside an answer in the chat, over a set's finished runs.

    uv run --frozen python dev/real-job/nopage.py RUN_DIRECTORY... > summary.json

`score.py` has run on each run first, and its figures are the whole session's. `later` is
one entry for each later message: the agent's turns that took it, in minutes, and their
model calls at list price, Leaf's own included. Messages sent before any turn took them,
such as a choice pressed on the page and the comment beside it, count as one, and so does
a message and any further turn the agent began by itself after it. Everything stops at
the rig's last question. The medians are over every later message of every run.
"""

import json
import sys
from pathlib import Path
from statistics import mean, median

from score import at, lines, page_log

from leaf_dev.arms import price_usage


def transcripts(side: Path) -> list[Path]:
    return list((side / "claude").rglob("*.jsonl"))


def model_turns(side: Path) -> list[dict]:
    """Each model call of the session and its subagents once, in the order they began."""
    calls: dict[str, dict] = {}
    for path in transcripts(side):
        for record in lines(path):
            message = record.get("message") or {}
            if record.get("type") == "assistant":
                one = calls.setdefault(
                    message["id"],
                    {"at": at(record["timestamp"]), "model": message["model"]},
                )
                one["usage"] = message.get("usage")
    return sorted(calls.values(), key=lambda call: call["at"])


def models(side: Path) -> list[str]:
    return [call["model"] for call in model_turns(side)]


def own_calls(side: Path) -> list[dict]:
    """Leaf's own model calls, each with when it was sent."""
    out = []
    for path in (side / "claude").rglob("calls.jsonl.record"):
        sent = None
        for record in lines(path):
            call = record.get("attachment") or {}
            if "sent" in call:
                sent = {"at": at(record["timestamp"]), "model": call["sent"]["model"]}
            elif "came" in call and sent and call["came"].get("usage"):
                out.append({**sent, "usage": call["came"]["usage"]})
    return out


def files_made(side: Path) -> list[str]:
    """Every file the session's Write tool made, and every file left in its folder."""
    wrote = {
        f"Write {block['input'].get('file_path')}"
        for path in transcripts(side)
        for record in lines(path)
        if record.get("type") == "assistant"
        for block in record["message"]["content"]
        if block["type"] == "tool_use" and block["name"] == "Write"
    }
    work = side / "work"
    left = {
        f"left {path.relative_to(side)} {path.stat().st_size} bytes"
        for path in work.rglob("*")
        if path.is_file() and not {".git", "__pycache__"} & set(path.parts)
    }
    return sorted(wrote) + sorted(left)


def later(run: Path, label: str) -> list[dict]:
    side = run / label
    until = float((side / "quiz-at.txt").read_text())
    sent = sorted(
        [
            at(c["at"])
            for c in lines(side / "desk/chat.jsonl")
            if c["from"] == "person" and at(c["at"]) < until - 1
        ]
        + [
            at(e["ts"])
            for e in page_log(run, label)
            if e["author"] == "user"
            and at(e["ts"]) < until
            and (
                e["kind"] in ("comment", "reply")
                or (e["kind"] == "action" and e["verb"] != "tune")
            )
        ]
    )
    turns = sorted(
        (at(r["timestamp"]) - r["durationMs"] / 1000, r["durationMs"] / 60000)
        for path in (side / "claude").glob("*.jsonl")
        for r in lines(path)
        if r.get("subtype") == "turn_duration" and at(r["timestamp"]) < until
    )
    groups: dict[float, dict] = {}
    began = []
    for start, minutes in turns:
        # The rig writes a chat message's time once it has been sent, which can be after
        # its turn began.
        message = max((s for s in sent if s <= start + 2), default=sent[0])
        one = groups.setdefault(message, {"minutes": 0.0, "dollars": 0.0, "turns": 0})
        one["minutes"] += minutes
        one["turns"] += 1
        began.append((start, one))
    for call in model_turns(side) + own_calls(side):
        if call["at"] >= until or not call["usage"]:
            continue
        one = next((g for start, g in reversed(began) if start <= call["at"]), None)
        if one is None:
            one = began[0][1]
        one["dollars"] += price_usage(call["usage"], call["model"]) or 0
    first, *rest = (groups[s] for s in sorted(groups))
    return [
        {k: round(v, 3) for k, v in one.items()}
        for one in ({**first, "first": 1}, *rest)
    ]


def main(runs: list[Path]) -> dict:
    out = {"runs": {}}
    pooled: dict[str, dict[str, list]] = {}
    for run in runs:
        costs = json.loads((run / "costs.json").read_text())
        verdict = json.loads((run / "verdict.json").read_text())["verdict"] or {}
        kinds = {label: c["kind"] for label, c in costs.items()}
        row = {}
        for label, c in costs.items():
            first, *rest = later(run, label)
            own = own_calls(run / label)
            row[c["kind"]] = {
                "minutes": c["agent_minutes"],
                "minutes_waiting": c["minutes_waiting"],
                "dollars": c["dollars"],
                "leaf_own_dollars": c["leaf_hooks"]["dollars"],
                "leaf_own_models": sorted({call["model"] for call in own}),
                "models": sorted(set(models(run / label))),
                "first": first,
                "later": rest,
            }
            pool = pooled.setdefault(c["kind"], {})
            for name in ("minutes", "dollars", "minutes_waiting"):
                pool.setdefault(name, []).append(row[c["kind"]][name])
            for name in ("minutes", "dollars"):
                pool.setdefault(f"first {name}", []).append(first[name])
                pool.setdefault(f"later {name}", []).extend(m[name] for m in rest)
        steps = ("ask_and_read", "decide", "ask_about_sentence", "change", "come_back")
        out["runs"][run.name] = {
            "first": kinds["A"],
            **row,
            "preferred": kinds.get(verdict.get("rather"), verdict.get("rather")),
            "margin": verdict.get("margin"),
            "by_step": {
                s: kinds.get(verdict[s]["better"], "tie") for s in steps if s in verdict
            },
            "setup_problem": verdict.get("setup_problem"),
        }
    out["mean"] = {
        kind: {
            name: round(mean(values), 3)
            for name, values in pool.items()
            if not name.startswith("later")
        }
        for kind, pool in pooled.items()
    }
    out["later_median"] = {
        kind: {
            "messages": len(pool["later minutes"]),
            **{n: round(median(pool[f"later {n}"]), 3) for n in ("minutes", "dollars")},
        }
        for kind, pool in pooled.items()
    }
    out["ratio"] = {
        name: round(value / out["mean"]["nopage"][name], 2)
        for name, value in out["mean"]["leaf"].items()
    }
    return out


if __name__ == "__main__":
    print(json.dumps(main([Path(run) for run in sys.argv[1:]]), indent=1))
