"""Splits a review's agent time and list-price dollars into what they went on.

    uv run python dev/real-job/costs.py <run> <side> <rows.json>

Each model call's output goes to what it wrote, by the characters of each part, thinking
included. What a call wrote to the cache goes to what brought it in: the call before's own
output, then its tools' results by their characters. What it read from the cache goes to
row 9 for the tokens of Leaf's guides and of the page's saves, and else to the call's own
rows. `rows.json` says which row each tool call belongs to, by hand: `"<call>.<tool>"` to a
row, or to `{"cmd": [[row, marker]…], "ran": row, "back": {row: share}}` for a command that
did several things, each part running from its marker in the command to the next one.
"""

import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "dev/real-job"), str(ROOT / "dev")]
from score import at, leaf_calls, lines

from leaf_dev.arms import price_usage

READ, WRITE, OUT, INPUT = 0.2e-6, 8e-6, 20e-6, 4e-6  # Opus, a dollar a token
PICTURE = 1350  # tokens: a call that read nothing but one page picture wrote 1,451


def size(content) -> int:
    if isinstance(content, str):
        return len(content)
    return sum(
        PICTURE * 3 if part.get("type") == "image" else len(part.get("text", ""))
        for part in content
    )


def read_session(side: Path):
    calls, order, results, starts = {}, [], {}, []
    skill = 0
    path = next((side / "claude").glob("*.jsonl"))
    for record in lines(path):
        message = record.get("message") or {}
        content = message.get("content")
        if record.get("type") == "assistant" and message.get("usage"):
            if message["id"] not in calls:
                order.append(message["id"])
                calls[message["id"]] = {"parts": [], "usage": None}
            call = calls[message["id"]]
            call["usage"], call["model"] = message["usage"], message["model"]
            call["parts"] += [(at(record["timestamp"]), part) for part in content]
        elif record.get("type") == "user" and isinstance(content, list):
            for part in content:
                if part.get("type") == "tool_result":
                    results[part["tool_use_id"]] = (
                        at(record["timestamp"]), size(part["content"]),
                    )  # fmt: skip
                elif part.get("type") == "text":
                    skill = len(part["text"])
        elif record.get("type") == "user" and not str(content).startswith("<bash-"):
            starts.append(at(record["timestamp"]))
    return [calls[key] for key in order], results, starts, skill


def shares(rule, command: str) -> dict:
    if isinstance(rule, int):
        return {rule: 1}
    where = [(command.index(marker), row) for row, marker in rule["cmd"]]
    ends = [start for start, _ in where[1:]] + [len(command)]
    split = defaultdict(float)
    for (start, row), end in zip(where, ends, strict=True):
        split[row] += (end - start) / (len(command) - where[0][0])
    return split


def spent_since(earlier: dict, now: dict, places: int) -> dict:
    grew = {row: round(n - earlier.get(row, 0), places) for row, n in now.items()}
    return {row: n for row, n in sorted(grew.items()) if n}


def main(run: Path, label: str, rules: dict) -> dict:
    calls, results, starts, skill = read_session(run / label)
    seconds, dollars = defaultdict(float), defaultdict(float)
    tokens = defaultdict(float)
    saves, detail = {}, []
    carried = {1: 0.0, 3: 0.0}
    pending, ready, before = {}, None, None
    for number, call in enumerate(calls):
        usage, blocks = call["usage"], call["parts"]
        first, last = blocks[0][0], blocks[-1][0]
        start = max([s for s in starts if s <= first])
        new_turn = before is None or start > before
        begin = start if new_turn else ready
        slip = number in rules.get("slip", [])
        # What each part of the output is.
        sized, runs, tool = defaultdict(float), [], 0
        earlier = (dict(seconds), dict(dollars))
        for _when, part in blocks:
            if part["type"] == "text":
                sized[6] += len(part["text"])
            elif part["type"] == "tool_use":
                rule = rules.get(f"{number}.{tool}", 2)
                command = part["input"].get("command", "")
                length = len(json.dumps(part["input"], ensure_ascii=False))
                for row, share in shares(rule, command).items():
                    sized[row] += share * length
                if isinstance(rule, dict):
                    ran = rule["ran"]
                    back = {int(row): share for row, share in rule["back"].items()}
                else:
                    ran, back = rule, {rule: 1}
                # A session that `first.py` stops at its limit leaves a call unanswered.
                done, came = results.get(part["id"], (last, 0))
                if part["name"] == "Skill":
                    came += skill
                runs.append((done, ran, back, came))
                tool += 1
        whole = sum(sized.values())
        mix = {0: 1.0} if slip else {row: n / whole for row, n in sized.items()}
        # Seconds: the model until its last part, then each tool still running, in turn.
        for row, share in mix.items():
            seconds[row] += share * (last - begin)
        ready = last
        for done, ran, *_ in sorted(runs, key=lambda r: r[0]):
            seconds[ran] += max(0, done - ready)
            ready = max(ready, done)
        # Dollars.
        out, wrote = usage["output_tokens"], usage["cache_creation_input_tokens"]
        read, plain = usage["cache_read_input_tokens"], usage["input_tokens"]
        for row, share in mix.items():
            dollars[row] += share * (out * OUT + plain * INPUT)
        carried_now = dict(carried)
        if number == 0:
            dollars[0] += wrote * WRITE
            wrote_rows = {}
        else:
            own, came = pending["out"], pending["back"]
            room = wrote
            wrote_rows = defaultdict(float)
            fit = min(room, sum(own.values())) if came else 0
            for row, n in own.items():
                if fit:
                    wrote_rows[row] += n * fit / sum(own.values())
            room -= fit
            total = sum(came.values())
            for row, n in (came if total else mix).items():
                wrote_rows[row] += room * n / (total or 1)
            for row, n in wrote_rows.items():
                dollars[row] += n * WRITE
            for row in (1, 3):
                # A turn's last words come back as a read that nobody paid to write.
                carried[row] += wrote_rows.get(row, 0)
        leaf_read = min(read, sum(carried_now.values()))
        for row, n in carried_now.items():
            dollars[9] += n * READ
            tokens[f"carried {row}"] += n * READ
        for row, share in mix.items():
            dollars[row] += share * (read - leaf_read) * READ
        pending = {
            "out": {row: share * out for row, share in mix.items()},
            "back": defaultdict(float),
        }
        for _, _, back, came in runs:
            for row, share in back.items():
                pending["back"][row] += share * came
        if mix.get(3):
            saves[number] = round(mix[3] * out)
        before = start
        detail.append(
            {
                "call": number,
                "seconds": spent_since(earlier[0], seconds, 1),
                "dollars": spent_since(earlier[1], dollars, 4),
            }
        )
    hooks = leaf_calls(run / label, 1e12)
    hook_dollars = sum(price_usage(c["usage"], c["model"]) or 0 for c in hooks)
    own = sum(price_usage(c["usage"], c["model"]) for c in calls)
    assert abs(sum(dollars.values()) - own) < 0.001, (sum(dollars.values()), own)
    return {
        "seconds": {k: round(v, 1) for k, v in sorted(seconds.items())},
        "agent_seconds": round(sum(seconds.values()), 1),
        "dollars": {k: round(v, 3) for k, v in sorted(dollars.items())},
        "session_dollars": round(own, 3),
        "leaf_started_calls": len(hooks), "leaf_started_dollars": round(hook_dollars, 3),
        "carry_dollars": {k: round(v, 3) for k, v in tokens.items()},
        "tokens_in_context": {k: round(v) for k, v in carried.items()},
        "save_output_tokens": saves, "calls": detail,
    }  # fmt: skip


if __name__ == "__main__":
    rules = json.loads(Path(sys.argv[3]).read_text())[sys.argv[2]]
    print(json.dumps(main(Path(sys.argv[1]), sys.argv[2], rules), indent=1))
