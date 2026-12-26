"""Split a review session's seconds and dollars by what they went on.

    uv run python dev/real-job/reviews/spend.py RUN_DIR LABEL [TAGS.json]

Every record of the transcript is given the seconds since the one before it, and every
model call the dollars of its own usage at list prices, so the rows add up to the session.
A call's parts go to rows apart from each other: its output to the row of what it wrote or
asked for (by length, its thinking shared out the same way), its cache writes to the row
that brought the text in, and its cache reads to the row of the call, less those of the
text that rows 1 and 3 brought in, which are row 9.

A command that does two things is split by hand. TAGS.json holds, for the calls that need
it, `"<call>.<block>": {"asks": {row: characters}, "took": {row: share}, "brought": {row:
share}}`, and `"mend"`: the first and last calls of the mend, as pairs."""

import json
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parent.parent)]

from review import clock
from score import at, lines
from steps import own_calls

from leaf_dev.arms import model_prices, price_usage

ROWS = {
    1: "Leaf's guides", 2: "the change", 3: "the page", 4: "Leaf's commands",
    5: "pictures", 6: "chat", 7: "Leaf's own calls", 8: "mend", 9: "carrying 1 and 3",
    0: "the person",
}  # fmt: skip
PICTURE = 1300  # tokens of one 1280 by 800 picture, near enough


def share(parts: dict[int, float]) -> dict[int, float]:
    total = sum(parts.values())
    return {row: part / total for row, part in parts.items()} if total else {2: 1.0}


def text_of(content) -> tuple[int, int]:
    """The characters and pictures of a tool's result."""
    if isinstance(content, str):
        return len(content), 0
    return (
        sum(len(b.get("text", "")) for b in content),
        sum(b["type"] == "image" for b in content),
    )


def split(run: Path, label: str, tags: dict) -> dict:
    side = run / label
    asked, ended = clock(run, label)
    path = next((side / "claude").glob("*.jsonl"))
    seconds, dollars = defaultdict(float), defaultdict(float)
    calls, blocks, order = {}, {}, []
    brought = []  # what came in since the last call: row shares and characters
    now = asked
    busy = True

    def row_of(call: int, name: str, given: dict) -> dict[int, float]:
        base = 8 if any(a <= call <= b for a, b in tags.get("mend", [])) else 2
        text = json.dumps(given)
        if name == "Skill" or "skills/leaf" in text:
            return {1: 1.0}
        if name == "Read" and "/leaf/screens/" in text:
            return {5: 1.0}
        return {base: 1.0}

    # A command starts while the model is still writing the next one, and the file is
    # written afterwards, so the records are read by their times.
    kept = [
        record for record in lines(path)
        if record["type"] in ("assistant", "user", "attachment", "system")
        and "timestamp" in record
    ]  # fmt: skip
    for record in sorted(kept, key=lambda r: at(r["timestamp"])):
        when, message = at(record["timestamp"]), record.get("message") or {}
        took, now = max(0.0, when - now), max(when, now)
        content = message.get("content")
        if record["type"] == "assistant":
            key = message["id"]
            if key not in calls:
                calls[key] = {
                    "n": len(order), "parts": defaultdict(float), "took": 0.0,
                    "in": brought, "blocks": 0, "page": 0.0, "at": when - asked,
                }  # fmt: skip
                order.append(key)
                brought = []
            call = calls[key]
            call["usage"], call["model"] = message["usage"], message["model"]
            if not any(b["type"] in ("text", "tool_use") for b in content):
                call["took"] += took  # thinking, shared out below
            for block in content:
                if block["type"] == "text":
                    seconds[6] += took
                    call["parts"][6] += len(block["text"])
                elif block["type"] == "tool_use":
                    name = f"{call['n']}.{call['blocks']}"
                    call["blocks"] += 1
                    size = len(json.dumps(block["input"]))
                    tag = tags.get(name, {})
                    plain = row_of(call["n"], block["name"], block["input"])
                    asks = share({int(k): v for k, v in tag["asks"].items()}
                                 if "asks" in tag else plain)  # fmt: skip
                    for row, part in asks.items():
                        call["parts"][row] += part * size
                        seconds[row] += took * part
                    call["page"] += took * asks.get(3, 0)
                    blocks[block["id"]] = {
                        way: {int(k): v for k, v in tag[way].items()}
                        if way in tag
                        else plain
                        for way in ("took", "brought")
                    }
        elif record["type"] == "user" and isinstance(content, list) and any(
            b["type"] == "tool_result" for b in content
        ):  # fmt: skip
            for block in content:
                if block["type"] == "tool_result":
                    of = blocks[block["tool_use_id"]]
                    chars, pictures = text_of(block["content"])
                    brought.append((of["brought"], chars, pictures))
                    for row, part in share(of["took"]).items():
                        seconds[row] += took * part
                        took = 0 if row == list(of["took"])[-1] else took
        else:
            if record.get("subtype") == "turn_duration":
                seconds[7] += took
                busy = False
            elif not busy and record["type"] == "user":
                seconds[0] += took
                busy = True
            elif busy:
                seconds[2] += took
            else:
                seconds[0] += took
            if record["type"] == "user":
                text = content if isinstance(content, str) else " ".join(
                    b.get("text", "") for b in content)  # fmt: skip
                row = 1 if text.startswith("Base directory for this skill") else 2
                brought.append(({row: 1.0}, len(text), 0))
    seconds[0] += max(0.0, ended - now)

    held = defaultdict(float)  # tokens in the conversation that each row brought in
    before, saves = None, []
    for key in order:
        call = calls[key]
        usage, rates = call["usage"], model_prices(call["model"])
        mine = share(call["parts"])
        output = usage["output_tokens"]
        wrote = usage.get("cache_creation_input_tokens") or 0
        read = usage.get("cache_read_input_tokens") or 0
        for row, part in mine.items():
            seconds[row] += call["took"] * part
            dollars[row] += output * part * rates["output"] / 1e6
        if (tokens := output * mine.get(3, 0)) > 0:
            saves.append(
                (
                    call["n"],
                    round(call["at"]),
                    round(tokens),
                    round(call["took"] * mine[3] + call["page"], 1),
                )
            )
        # What this call wrote to the cache: the last call's output, then what came in.
        left, came = wrote, defaultdict(float)
        if before:
            for row, part in before["mine"].items():
                came[row] += min(before["output"], wrote) * part
            left = max(0, wrote - before["output"])
        sizes = defaultdict(float)
        for rows, chars, pictures in call["in"]:
            for row, part in share(rows).items():
                sizes[row] += (chars / 3.6 + pictures * PICTURE) * part
        if before is None:
            sizes = {2: 1.0}
        for row, part in share(sizes).items():
            came[row] += left * part
        each = (price_usage({**usage, "output_tokens": 0, "input_tokens": 0,
                             "cache_read_input_tokens": 0}, call["model"]) / wrote
                if wrote else 0)  # fmt: skip
        for row, tokens in came.items():
            dollars[row] += tokens * each
        carried = min(held[1] + held[3], read)
        dollars[9] += carried * rates["read"] / 1e6
        rest = (read - carried) * rates["read"] + usage["input_tokens"] * rates["input"]
        for row, part in mine.items():
            dollars[row] += rest * part / 1e6
        for row, tokens in came.items():
            held[row] += tokens
        before = {"mine": mine, "output": output}
    own = own_calls(side, ended)
    dollars[7] += sum(call["dollars"] for call in own)
    session = sum(price_usage(c["usage"], c["model"]) or 0 for c in calls.values())
    return {
        "seconds": dict(seconds), "dollars": dict(dollars), "calls": len(order),
        "session dollars": session, "session seconds": ended - asked,
        "saves": saves, "held": dict(held),
        "own": [(round(c["from"] - asked), round(c["own"], 1), c["name"],
                 round(c["dollars"], 3)) for c in own],
    }  # fmt: skip


if __name__ == "__main__":
    run, label = Path(sys.argv[1]), sys.argv[2]
    tags = json.loads(Path(sys.argv[3]).read_text()) if len(sys.argv) > 3 else {}
    found = split(run, label, tags)
    for row, name in ROWS.items():
        print(f"{row} {name:20} {found['seconds'].get(row, 0):8.1f} s "
              f"${found['dollars'].get(row, 0):.3f}")  # fmt: skip
    print(f"  total                {sum(found['seconds'].values()):8.1f} s "
          f"${sum(found['dollars'].values()):.3f}")  # fmt: skip
    print({k: v for k, v in found.items() if k not in ("seconds", "dollars")})
