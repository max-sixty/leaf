"""Each step of a session's turns, in order, with its seconds and dollars.

    uv run --frozen python dev/real-job/steps.py RUN_DIRECTORY... [--list]

Splits a side's record into spans: `first`, from the request to the end of the first turn,
and one for each later message, from the person's Send to the end of the turn that took it.
Writes `steps.json` beside the run. A span's seconds are cut at every record of the
transcript and each cut goes whole to one step, so the steps add up to the span; a call's
dollars go to the model step that made it, so they add up to the session's. Leaf's own
calls (`calls.jsonl.record`) are steps of the span they were sent in, with their dollars
and `own` seconds, which pass beside the session's rather than in it.

A model step is named for the commands it asks for, a command for the slowest Leaf command
in it, as `waits.py` has it. `--list` prints every step rather than sums by name.
"""

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

from score import at, leaf_calls, lines, spent
from waits import walk

from leaf_dev.arms import price_usage

READS = re.compile(
    r"plugin/(skills|packages)|references/|SKILL\.md|SOUL\.md|leaf\"? page reference|"
    r"leaf\"? package list|leaf\"? guide|--help"
)
LAUNCHER = re.compile(r"(?:\$\{?(?:L|LEAF|leaf)\}?|[\w./~${}-]*bin/leaf)(?=[\s\"'])")


def leaf_commands(command: str) -> list[str]:
    command = LAUNCHER.sub("leaf", command)
    found = re.findall(
        r"\bleaf\"? ((?:page|server|package|thread|task|delivery|data|file) [\w-]+)([^;&|\n]*)",
        command,
    )
    return [
        name + (" --render" if name == "page check" and "--render" in rest else "")
        for name, rest in found
        if "--help" not in rest
    ]


# The slowest first: what a command that runs several goes by.
ORDER = (
    "page check --render", "page check", "page export", "server start", "page stamp",
    "thread reply", "thread open", "thread create", "page init",
)  # fmt: skip


def name_of(tool: str, given: dict) -> str:
    said = json.dumps(given)
    if tool == "Skill":
        return "load the skill"
    if tool == "Read":
        if re.search(r"\.(png|jpe?g|webp)", said):
            return "look at pictures"
        return "read instructions" if READS.search(said) else "other command"
    if tool in ("Write", "Edit"):
        return "write files"
    if tool == "Bash":
        ran = leaf_commands(given.get("command", ""))
        for name in ORDER:
            if name in ran:
                return f"leaf {name}"
        if re.search(r"playwright|chromium|chrome|puppeteer", said):
            return "its own browser script"
        if READS.search(LAUNCHER.sub("leaf", said)):
            return "read instructions"
        if ran:
            return f"leaf {ran[0]}"
        if re.search(r"cat >|<<|write_text|sed -i|\.write\(", said):
            return "write files"
    return "other command"


def spans_of(run: Path, label: str) -> list[tuple[str, float, float]]:
    """(name, from, until) of the first page and of each message `waits.json` timed."""
    side = run / label
    chat = lines(side / "desk/chat.jsonl")
    first = next(at(c["at"]) for c in chat if c["from"] == "person")
    kind = run.name.rsplit("-", 1)[0].split("-")[-2:]["AB".index(label)]
    timed = next(
        w for w in json.loads((run / "waits.json").read_text()) if w["side"] == kind
    )
    found = [("first", first, first + timed["finished"] * 60)]
    for message in timed["messages"]:
        sent, done = message["sent"], message["sent"] + message["done"]
        if len(found) > 1 and sent < found[-1][2]:
            # Taken by the turn that was already running for the one before.
            name, start, end = found.pop()
            found.append((f"{name} and {message['step']}", start, max(end, done)))
        else:
            found.append((message["step"], sent, done))
    return found


def main_steps(path: Path, until: float) -> list[dict]:
    """The transcript's steps, each with when it ended, its seconds and its dollars."""
    steps, made, asked = [], {}, {}
    reached = None
    for record, content, since, now in walk(
        [r for r in lines(path) if not r.get("isSidechain")]
    ):
        if now > until:
            break
        message = record.get("message") or {}
        kind = record["type"]
        # A result can be stamped before the words that were streamed after its call.
        begun = max(since, reached or since) if since != now else now
        took, reached = max(0.0, now - begun), max(now, reached or now)
        if kind == "assistant":
            step = made.get(message["id"])
            if step is None:
                step = made[message["id"]] = {
                    "who": "model", "from": now - took, "at": now, "seconds": 0.0, "asks": [],
                    "dollars": 0.0, "out": 0, "read": 0, "wrote": 0,
                }  # fmt: skip
                steps.append(step)
            step["seconds"] += took
            step["at"] = now
            usage = message.get("usage") or {}
            step["dollars"] = price_usage(usage, message.get("model")) or 0
            step["out"] = usage.get("output_tokens") or 0
            step["read"] = usage.get("cache_read_input_tokens") or 0
            step["wrote"] = usage.get("cache_creation_input_tokens") or 0
            for block in content:
                if block["type"] == "tool_use":
                    name = name_of(block["name"], block["input"])
                    step["asks"].append(name)
                    asked[block["id"]] = (name, block["input"])
        else:
            told = [b for b in content if b["type"] == "tool_result"]
            if told:
                name, given = asked.get(told[0]["tool_use_id"], ("other command", {}))
                steps.append({
                    "who": "command", "from": now - took, "at": now, "seconds": took,
                    "name": name, "dollars": 0.0,
                    "leaf": leaf_commands(given.get("command", "")),
                })  # fmt: skip
            else:
                event = (record.get("attachment") or {}).get("hookEvent") or kind
                steps.append({
                    "who": "hook", "from": now - took, "at": now, "seconds": took,
                    "name": f"wait at {event}", "dollars": 0.0,
                })  # fmt: skip
    for step in steps:
        if step["who"] == "model":
            asks = step["asks"]
            step["name"] = (
                "end the turn" if not asks else next(
                    (f"ask: {n}" for n in (*(f"leaf {o}" for o in ORDER), "write files",
                     "its own browser script", "look at pictures") if n in asks),
                    f"ask: {asks[0]}",
                )
            )  # fmt: skip
    return steps


def own_calls(side: Path, until: float) -> list[dict]:
    """Leaf's own model calls: when each was sent and came, what for, its dollars. Two can
    be open at once, so each answer is matched to its request by its chain of parents."""
    found = []
    for path in (side / "claude").rglob("calls.jsonl.record"):
        call_of = {}
        for record in lines(path):
            given = record.get("attachment") or {}
            if "sent" in given:
                model = given["sent"]["model"]
                call = {"from": at(record["timestamp"]), "model": model, "name": (
                    "title the thread" if "haiku" in model
                    else "say on the page what is under way" if given["source"] == "fork"
                    else "write the question the check found"
                )}  # fmt: skip
            else:
                call = call_of.get(record.get("parentUuid"))
            if call is None:
                continue
            call_of[record["uuid"]] = call
            if "leaf-fork-check" in json.dumps(record.get("message") or {}):
                call["name"] = "check the page at the turn's end"
            if "came" in given and at(record["timestamp"]) < until:
                usage = given["came"].get("usage")
                if usage:
                    found.append({
                        "who": "Leaf's call", "from": call["from"],
                        "at": at(record["timestamp"]), "seconds": 0.0,
                        "own": at(record["timestamp"]) - call["from"],
                        "name": call["name"],
                        "dollars": price_usage(usage, call["model"]) or 0,
                    })  # fmt: skip
    return found


def side_steps(run: Path, label: str) -> dict:
    side = run / label
    until = float((side / "quiz-at.txt").read_text())
    steps = []
    for path in (side / "claude").glob("*.jsonl"):
        steps += main_steps(path, until)
    subagents = 0.0
    for path in (side / "claude").rglob("*.jsonl"):
        if path.parent == side / "claude":
            continue
        priced = {}
        for record in lines(path):
            message = record.get("message") or {}
            if record.get("type") == "assistant" and message.get("usage"):
                priced[message["id"]] = price_usage(message["usage"], message["model"])
        subagents += sum(p or 0 for p in priced.values())
    steps += own_calls(side, until)
    steps.sort(key=lambda s: s["at"])
    spans = spans_of(run, label)
    for number, (_name, start, end) in enumerate(spans):
        after = spans[number + 1][1] if number + 1 < len(spans) else until
        for step in steps:
            if "span" not in step and start - 1 <= step["from"] < max(end + 0.5, after):
                step["span"] = number
    return {
        "spans": [
            {"name": n, "start": s, "seconds": round(e - s, 1)} for n, s, e in spans
        ],
        "steps": steps,
        "subagents": round(subagents, 3),
        "leaf_calls": spent(leaf_calls(side, until)),
        "dollars": round(sum(s["dollars"] for s in steps) + subagents, 3),
    }


def show(run: Path, listed: bool) -> None:
    order = run.name.rsplit("-", 1)[0].split("-")[-2:]
    got = {
        kind: side_steps(run, label) for label, kind in zip("AB", order, strict=True)
    }
    (run / "steps.json").write_text(json.dumps(got, indent=1))
    costs = {
        c["kind"]: c for c in json.loads((run / "costs.json").read_text()).values()
    }
    for kind, side in got.items():
        print(
            f"\n## {run.name} {kind}: steps ${side['dollars']}, measured ${costs[kind]['dollars']}"
        )
        for number, span in enumerate(side["spans"]):
            steps = [s for s in side["steps"] if s.get("span") == number]
            # A turn's end hook and Leaf's check run after the span's last second.
            print(
                f"### {span['name']}: {span['seconds']} s measured, "
                f"{sum(s['seconds'] for s in steps):.1f} s in steps, "
                f"${sum(s['dollars'] for s in steps):.3f}"
            )
            if listed:
                for s in steps:
                    print(
                        f"  {s['from'] - span['start']:7.1f} {s['seconds']:6.1f}s "
                        f"${s['dollars']:.3f} {s['who']:11} {s['name'][:90]}"
                        + (f" out {s['out']}" if "out" in s else "")
                        + (f" own {s['own']:.1f}s" if "own" in s else "")
                        + (f" {s['leaf']}" if s.get("leaf") else "")
                    )
            else:
                total = defaultdict(lambda: [0, 0.0, 0.0])
                for s in steps:
                    one = total[s["who"], s["name"][:60]]
                    one[0] += 1
                    one[1] += s["seconds"]
                    one[2] += s["dollars"]
                for (who, name), (n, seconds, dollars) in total.items():
                    print(f"  {n}x {seconds:6.1f}s ${dollars:.3f} {who} {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", type=Path, nargs="+")
    parser.add_argument("--list", action="store_true")
    args = parser.parse_args()
    for run in args.runs:
        show(run, args.list)
