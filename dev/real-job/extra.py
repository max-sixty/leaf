"""Where a Leaf session's seconds and dollars beyond its plain one went.

    uv run --frozen python dev/real-job/extra.py RUN_DIRECTORY...

Counts both sides under the same five names, so that a run's differences add up to its
extra, and writes `extra.json` beside each run. A session's seconds are those its turns
ran, and its dollars the list price of its model calls, both up to the rig's last question.

- `instructions`: reading Leaf's skill, its references, what `leaf page reference`,
  `leaf package list` and `--help` print, and a delivery's `handling`. In dollars it is
  those tokens, priced as each call was, on every call that carries them, in any turn. In
  seconds it is the calls that read them and the model steps that did nothing but ask to.
- `hooks`: Leaf's own model calls, and the seconds the session stood in a hook.
- `later`: everything else after the first turn ended.
- `checks`: in the first turn, commands that check, serve, copy or draw the page, and the
  model steps that wrote no more than such a command.
- `writing`: everything else in the first turn: thinking, and the page and its rewrites.

A model step goes whole to one name: `writing` when it wrote over 1,500 characters of
input, or else by its first command. A command goes by the slowest thing in it, as `waits.py` has it. The
tokens a result adds are the context's growth from one call to the next, shared among what
came between by its characters.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

from score import at, leaf_calls, lines, spent
from waits import kind_of

from leaf_dev.arms import model_prices

NAMES = ("instructions", "writing", "checks", "later", "hooks")
READS = re.compile(
    r"plugin/(skills|packages)|references/|SKILL\.md|SOUL\.md|leaf page reference|"
    r"leaf package list|leaf guide|--help"
)
LONG = 1500


def text_of(block: dict) -> str:
    inner = block.get("content") or block.get("text") or ""
    if isinstance(inner, list):
        inner = "".join(x.get("text", "") for x in inner)
    return inner


def handling(record: dict) -> int:
    """The characters of a delivery's `handling` in a hook's or a message's words."""
    said = json.dumps(record.get("attachment") or record.get("message") or {})
    while "\\\\" in said:
        said = said.replace("\\\\", "\\")
    found = re.search(r'\\?"handling\\?":\s*\{(.*?)\}', said, re.S)
    return len(found[1]) if found else 0


def name_of_call(name: str, given: dict) -> str:
    kind = kind_of(name, given)
    if kind == "reading instructions":
        return "instructions"
    if kind == "browser scripts it wrote" or re.match(
        r"`leaf (page (check|export|init)|server)", kind
    ):
        return "checks"
    if re.search(r"screenshot|\.png|127\.0\.0\.1|localhost", json.dumps(given)):
        return "checks" if name in ("Bash", "Read") else "writing"
    return "writing"


def session(path: Path, ready: float, until: float) -> tuple[Counter, Counter]:
    """Seconds and dollars by name, from one transcript."""
    seconds, dollars = Counter(), Counter()
    calls: dict[str, dict] = {}
    order, results, between = [], {}, []
    last, running = None, False
    for record in lines(path):
        if "timestamp" not in record or (now := at(record["timestamp"])) > until:
            continue
        kind, side = record.get("type"), record.get("isSidechain")
        if kind == "system":
            if record.get("subtype") == "stop_hook_summary" and running and last:
                seconds["hooks"] += now - last
            if record.get("subtype") == "turn_duration":
                running = False
            last = now
            continue
        if kind not in ("user", "assistant", "attachment"):
            continue
        message = record.get("message") or {}
        content = message.get("content") or []
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        spell = max(0, now - last) if running and last else 0
        if kind == "assistant":
            one = calls.get(message["id"])
            if one is None:
                one = calls[message["id"]] = {
                    "seconds": 0, "at": now, "names": [], "wrote": 0, "before": between,
                    "side": side,
                }  # fmt: skip
                order.append(one)
                between = []
            one["seconds"] += spell
            one["usage"], one["model"] = message["usage"], message["model"]
            for block in content:
                if block["type"] == "tool_use":
                    name = name_of_call(block["name"], block["input"])
                    reads = name == "instructions" or bool(
                        READS.search(json.dumps(block["input"]))
                    )
                    results[block["id"]] = (name, reads)
                    one["names"].append(name)
                    one["wrote"] += len(json.dumps(block["input"]))
        else:
            told = [b for b in content if b["type"] == "tool_result"]
            if told:
                name = results.get(told[0]["tool_use_id"], ("writing", False))[0]
                if now > ready and name != "instructions":
                    name = "later"
                seconds[name] += spell
            else:
                seconds["hooks"] += spell
            for block in content:
                reads = results.get(block.get("tool_use_id"), ("", False))[1]
                skill = "Base directory for this skill" in text_of(block)
                between.append((len(text_of(block)), reads or skill))
            if share := handling(record):
                between.append((share, True))
            if kind == "attachment":
                between.append(
                    (len(json.dumps(record["attachment"])) - share, False)
                    if record["attachment"].get("type")
                    not in ("prompt_snapshot", "command_permissions")
                    else (0, False)
                )
        running, last = True, now
    carried = size = came_out = 0
    for one in order:
        usage, rates = one["usage"], model_prices(one["model"])
        if rates is None:
            continue
        name = "writing"
        if one["wrote"] < LONG and one["names"]:
            name = one["names"][0]
        if one["at"] > ready and name != "instructions":
            name = "later"
        seconds[name] += one["seconds"]
        read = usage.get("cache_read_input_tokens") or 0
        written = usage.get("cache_creation_input_tokens") or 0
        hour = (usage.get("cache_creation") or {}).get("ephemeral_1h_input_tokens") or 0
        fresh = usage.get("input_tokens") or 0
        whole = read + written + fresh
        put_in = (
            read * rates["read"] + fresh * rates["input"] + hour * rates["write_1h"]
            + (written - hour) * rates["write_5m"]
        )  # fmt: skip
        grew = max(0, whole - size - came_out)
        total = sum(length for length, _ in one["before"])
        ours = sum(length for length, reads in one["before"] if reads)
        new = grew * ours / total if total and size else ours / 4
        each_new = (put_in - read * rates["read"]) / max(1, written + fresh)
        # What the call before held is read from the cache, unless the cache was lost.
        cached = min(1, read / size) if size else 0
        cost = new * each_new + carried * (
            cached * rates["read"] + (1 - cached) * each_new
        )
        dollars["instructions"] += cost / 1e6
        out = usage.get("output_tokens") or 0
        dollars[name] += (put_in - cost + out * rates["output"]) / 1e6
        carried, size, came_out = carried + new, whole, out
    return seconds, dollars


def first_turn_ended(side: Path) -> float:
    chat = lines(side / "desk/chat.jsonl")
    sent = next(at(c["at"]) for c in chat if c["from"] == "person")
    states = [(at(s["at"]), s["state"]) for s in lines(side / "desk/states.jsonl")]
    began = next(when for when, state in states if state != "idle" and when > sent - 1)
    return next(when for when, state in states if state == "idle" and when > began)


def one_side(side: Path) -> dict:
    until, ready = (
        float((side / "quiz-at.txt").read_text()),
        first_turn_ended(side),
    )
    seconds, dollars = Counter(), Counter()
    main = set((side / "claude").glob("*.jsonl"))
    for path in (side / "claude").rglob("*.jsonl"):
        took, paid = session(path, ready, until)
        # A subagent's seconds pass while its session waits for it.
        if path in main:
            seconds.update(took)
        dollars.update(paid)
    dollars["hooks"] += spent(leaf_calls(side, until))["dollars"]
    return {
        "seconds": {n: round(seconds[n], 1) for n in NAMES},
        "dollars": {n: round(dollars[n], 3) for n in NAMES},
    }


def main(run: Path) -> dict:
    order = run.name.rsplit("-", 1)[0].split("-")[-2:]
    got = {
        kind: one_side(run / label) for label, kind in zip("AB", order, strict=True)
    }
    costs = json.loads((run / "costs.json").read_text())
    kinds = {c["kind"]: c for c in costs.values()}
    got["extra"] = {
        unit: {
            n: round(got["leaf"][unit][n] - got["plain"][unit][n], 3) for n in NAMES
        }
        for unit in ("seconds", "dollars")
    }
    got["measured"] = {
        "seconds": round(
            60 * (kinds["leaf"]["agent_minutes"] - kinds["plain"]["agent_minutes"])
        ),
        "dollars": round(kinds["leaf"]["dollars"] - kinds["plain"]["dollars"], 2),
    }
    return got


if __name__ == "__main__":
    for argument in sys.argv[1:]:
        run = Path(argument)
        got = main(run)
        (run / "extra.json").write_text(json.dumps(got, indent=1))
        print(run.name)
        for unit in ("seconds", "dollars"):
            parts = got["extra"][unit]
            print(
                f"  {unit}: "
                + ", ".join(f"{n} {parts[n]}" for n in NAMES)
                + f"; sum {sum(parts.values()):.2f}, measured {got['measured'][unit]}"
            )
            print("     leaf", got["leaf"][unit], "\n     plain", got["plain"][unit])
