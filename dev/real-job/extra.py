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

A model step goes whole to one name: `writing` when it wrote 500 tokens or more, thinking
included, or else by its first command. A command goes by the slowest thing in it, as `waits.py` has it. The
tokens a result adds are the context's growth from one call to the next, shared among what
came between by its characters.
"""

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

from score import at, leaf_calls, lines, spent
from waits import kind_of, walk

from leaf_dev.arms import model_prices

NAMES = ("instructions", "writing", "checks", "later", "hooks")
READS = re.compile(
    r"plugin/(skills|packages)|references/|SKILL\.md|SOUL\.md|leaf page reference|"
    r"leaf package list|leaf guide|--help"
)
BROWSER = re.compile(r"playwright|chrom|puppeteer|remote-debugging", re.I)
LONG = 500  # tokens
PICTURE = 6000


def text_of(block: dict) -> str:
    inner = block.get("content") or block.get("text") or ""
    if isinstance(inner, list):
        # A picture's tokens, as the characters of a text that long.
        inner = "".join(x.get("text", " " * PICTURE) for x in inner)
    return inner


def strings(value) -> list[str]:
    if isinstance(value, dict):
        return [said for v in value.values() for said in strings(v)]
    if isinstance(value, list):
        return [said for v in value for said in strings(v)]
    return [value] if isinstance(value, str) else []


def handling(value) -> int:
    """The characters of every `handling` a delivery in these words prints."""
    total = 0
    for said in strings(value):
        for found in re.finditer(r'"handling": (?=\{)', said):
            try:
                given, _ = json.JSONDecoder().raw_decode(said, found.end())
            except ValueError:
                continue
            total += len(json.dumps(given))
    return total


def name_of_call(name: str, given: dict, drivers: set[str]) -> str:
    """`drivers` gathers the scripts written so far that start a browser, since running
    one later names no browser."""
    kind = kind_of(name, given)
    said = given.get("command", "") + given.get("content", "")
    ran = set(re.findall(r"(?:node|python3?) (?:\S*/)?([\w.-]+\.(?:m?js|py))", said))
    # A copy of one, edited on the way, is another.
    if BROWSER.search(said) or any(script in said for script in drivers if script):
        wrote = re.findall(r">\s*(?:\S*/)?([\w.-]+\.(?:m?js|py))", said)
        drivers.update(wrote, [Path(given.get("file_path", "")).name])
    if kind == "reading instructions":
        return "instructions"
    if kind == "browser scripts it wrote" or re.match(
        r"`leaf (page (check|export|init)|server)", kind
    ):
        return "checks"
    if ran & drivers:
        return "checks"
    if re.search(r"screenshot|\.png|127\.0\.0\.1|localhost", json.dumps(given)):
        return "checks" if name in ("Bash", "Read") else "writing"
    return "writing"


def session(path: Path, ready: float, until: float) -> list[dict[str, float]]:
    """Seconds and dollars by name, from one transcript."""
    seconds, dollars, tokens = (defaultdict(float) for _ in range(3))
    calls: dict[str, dict] = {}
    order, results, between = [], {}, []
    drivers: set[str] = set()
    for record, content, since, now in walk(lines(path)):
        if now > until:
            break
        spell = now - since
        kind, message = record["type"], record.get("message") or {}
        if kind == "assistant":
            if message["id"] not in calls:
                calls[message["id"]] = {
                    "seconds": 0, "at": now, "names": [], "before": between,
                }  # fmt: skip
                order.append(calls[message["id"]])
                between = []
            one = calls[message["id"]]
            one["seconds"] += spell
            one["usage"], one["model"] = message["usage"], message["model"]
            for block in content:
                if block["type"] == "tool_use":
                    name = name_of_call(block["name"], block["input"], drivers)
                    reads = name == "instructions" or bool(
                        READS.search(json.dumps(block["input"]))
                    )
                    results[block["id"]] = (name, reads)
                    one["names"].append(name)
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
                words = text_of(block)
                reads = results.get(block.get("tool_use_id"), ("", False))[1]
                reads = reads or "Base directory for this skill" in words
                share = len(words) if reads else handling(words)
                between += [(share, True), (len(words) - share, False)]
            if kind == "attachment" and record["attachment"].get("type") not in (
                "prompt_snapshot", "command_permissions",
            ):  # fmt: skip
                share = handling(record["attachment"])
                whole = sum(map(len, strings(record["attachment"])))
                between += [(share, True), (max(0, whole - share), False)]
    carried = size = came_out = 0
    for one in order:
        usage, rates = one["usage"], model_prices(one["model"])
        if rates is None:
            continue
        name = "writing"
        out = usage.get("output_tokens") or 0
        if out < LONG and one["names"]:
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
        tokens["added"] += new
        tokens["carried"] += carried
        dollars[name] += (put_in - cost + out * rates["output"]) / 1e6
        carried, size, came_out = carried + new, whole, out
    return [seconds, dollars, tokens]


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
    seconds, dollars, tokens = (defaultdict(float) for _ in range(3))
    main = set((side / "claude").glob("*.jsonl"))
    for path in (side / "claude").rglob("*.jsonl"):
        took, paid, held = session(path, ready, until)
        # A subagent's seconds pass while its session waits for it.
        for total, part in (
            (seconds, took if path in main else {}),
            (dollars, paid),
            (tokens, held),
        ):
            for name, value in part.items():
                total[name] += value
    dollars["hooks"] += spent(leaf_calls(side, until))["dollars"]
    return {
        "seconds": {n: round(seconds[n], 1) for n in NAMES},
        "dollars": {n: round(dollars[n], 3) for n in NAMES},
        "instruction_tokens": {n: round(tokens[n]) for n in ("added", "carried")},
    }


def main(run: Path) -> dict:
    order = run.name.rsplit("-", 1)[0].split("-")[-2:]
    got = {kind: one_side(run / label) for label, kind in zip("AB", order, strict=True)}
    costs = json.loads((run / "costs.json").read_text())
    kinds = {c["kind"]: c for c in costs.values()}
    got["extra"] = {
        unit: {n: round(got["leaf"][unit][n] - got["plain"][unit][n], 3) for n in NAMES}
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
