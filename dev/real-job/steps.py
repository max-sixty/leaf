"""Each step of the first page and of each later message, in order, on both sides.

    uv run --frozen python dev/real-job/steps.py RUN_DIRECTORY... > steps.json

`waits.py` has run on each run first. A stretch is cut into spells that touch, one for
each record of the session, so its steps add up to its seconds. Stretches:

- `first page`: from the request to the end of the turn that made it, when the closing
  message gives the person the address.
- `decisions`, `question`, `change`: from the person's Send to the end of the turn that
  took it. `shown` is the seconds of it until the answer was on the page: the reply to a
  question, as `waits.py` has it, and for the others the last version the turn saved. Each
  step carries how many of its seconds came before that.

A model turn is named by what it did: `writes` when it wrote 500 tokens or more, thinking
included, or else the first command it asked for. Its dollars are its whole call. A
command that runs several things goes by the slowest, as in `waits.py`, but one that also
tries a copy of the page in a browser has a name of its own. Leaf's own model calls run
beside the session, so they have dollars and no seconds.
"""

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

from score import at, lines, page_log
from waits import kind_of, versions

from leaf_dev.arms import price_usage

LONG = 500
OWN_BROWSER = re.compile(r"playwright|chromium|server st(art|op) \S*copy|\bt(ry)?\.py")
SAVED = Path(__file__).resolve().parents[2] / ".tmp/real-job/saved"


def content_of(record: dict) -> list[dict]:
    content = (record.get("message") or {}).get("content") or []
    return [{"type": "text", "text": content}] if isinstance(content, str) else content


def calls_name(name: str, given: dict) -> str:
    kind = kind_of(name, given)
    if kind == "`leaf page check`" and OWN_BROWSER.search(given["command"]):
        return "`leaf page check` and its own browser script, in one command"
    if kind != "other tools":
        return kind
    said = json.dumps(given)
    if name == "Read" and ".png" in said:
        return "looking at a picture"
    if name in ("Write", "Edit"):
        return "Write or Edit"
    return "other shell command" if name == "Bash" else f"{name} tool"


def spells(side: Path) -> list[dict]:
    """The session's records as spells that touch, and never run backwards."""
    out, last = [], None
    names, model = {}, {}
    for path in (side / "claude").glob("*.jsonl"):
        records = [r for r in lines(path) if not r.get("isSidechain")]
        for r in records:
            if r.get("type") == "assistant":
                one = model.setdefault(r["message"]["id"], {"does": None})
                one.update(usage=r["message"]["usage"], model=r["message"]["model"])
                for b in content_of(r):
                    if b["type"] == "tool_use":
                        names[b["id"]] = calls_name(b["name"], b["input"])
                        one["does"] = one["does"] or names[b["id"]]
        paid = set()
        for r in records:
            kind = r.get("type")
            stop = kind == "system" and r.get("subtype") in (
                "stop_hook_summary", "turn_duration",
            )  # fmt: skip
            if "timestamp" not in r or not (
                stop or kind in ("user", "assistant", "attachment")
            ):
                continue
            now = max(at(r["timestamp"]), last or 0)
            since, last = last or now, now
            dollars, begins = 0, True
            if kind == "assistant":
                key = r["message"]["id"]
                one = model[key]
                if (one["usage"].get("output_tokens") or 0) >= LONG:
                    name = "model turn: writes or thinks at length"
                elif one["does"]:
                    name = f"model turn: asks for {one['does']}"
                else:
                    name = "model turn: closing message"
                begins = key not in paid
                if begins:
                    paid.add(key)
                    dollars = price_usage(one["usage"], one["model"]) or 0
            elif stop:
                name = "stop hook"
            else:
                told = [b for b in content_of(r) if b["type"] == "tool_result"]
                if told:
                    name = names.get(told[0]["tool_use_id"], "other tools")
                elif kind == "attachment":
                    hook = r["attachment"].get("type") == "hook_additional_context"
                    name = (
                        "prompt hook hands over the message"
                        if hook
                        else "harness notes between steps"
                    )
                else:
                    name = "turn starts"
            out.append({"name": name, "since": since, "now": now,
                        "dollars": dollars, "begins": begins})  # fmt: skip
    return out


def own_calls(side: Path) -> list[dict]:
    """Leaf's own model calls, each with when it was sent and its dollars."""
    out = []
    for path in (side / "claude").rglob("calls.jsonl.record"):
        sent = None
        for r in lines(path):
            call = r.get("attachment") or {}
            if "sent" in call:
                sent = (at(r["timestamp"]), call["sent"]["model"])
            elif "came" in call and sent and call["came"].get("usage"):
                out.append({
                    "at": sent[0], "seconds": round(at(r["timestamp"]) - sent[0], 1),
                    "model": sent[1],
                    "dollars": price_usage(call["came"]["usage"], sent[1]) or 0,
                })  # fmt: skip
    return out


def stretch(side: Path, start: float, end: float, shown: float | None, paid_to: float):
    """The steps between `start` and `end` in the order they first happen. Leaf's own
    calls count up to `paid_to`, when the person's next message came."""
    steps: dict[str, dict] = {}

    def add(name, seconds, before, dollars, begins=True):
        one = steps.setdefault(
            name, {"times": 0, "seconds": 0.0, "before_shown": 0.0, "dollars": 0.0}
        )
        one["times"] += begins
        one["seconds"] += seconds
        one["before_shown"] += before
        one["dollars"] += dollars

    reached = start
    for spell in spells(side):
        if spell["now"] <= start or spell["since"] >= end:
            continue
        since, now = max(spell["since"], start), min(spell["now"], end)
        name = spell["name"]
        if name == "turn starts" or not steps:
            # Nothing of the session ran between the turn before and this one.
            name = "waiting for the turn to start"
        seen = max(0, min(now, shown or end) - since)
        add(name, now - since, seen, spell["dollars"], spell["begins"])
        reached = now
    if end > reached:
        add("turn's end is seen", end - reached,
            max(0, min(end, shown or end) - reached), 0)  # fmt: skip
    for call in own_calls(side):
        if start <= call["at"] < paid_to:
            late = call["at"] >= end - 3
            what = "after the turn" if late else "during the turn"
            add(f"Leaf's own {call['model']} call, {what}", 0, 0, call["dollars"])
    return steps


def one_side(run: Path, label: str, timed: dict, pages: Path) -> dict:
    side = run / label
    until = float((side / "quiz-at.txt").read_text())
    chat = [(at(c["at"]), c) for c in lines(side / "desk/chat.jsonl")]
    first = next(t for t, c in chat if c["from"] == "person")
    sent = sorted(
        [t for t, c in chat if c["from"] == "person" and first < t < until - 1]
        + [
            at(e["ts"])
            for e in page_log(run, label)
            if e["author"] == "user"
            and at(e["ts"]) < until
            and (e["kind"] in ("comment", "reply")
                 or (e["kind"] == "action" and e["verb"] != "tune"))
        ]
    )  # fmt: skip
    if len(sent) != len(timed["messages"]):
        raise SystemExit(f"{run} {label}: waits.py counts other messages")
    saved = [t for t, _ in versions(run, label, page_log(run, label), pages)]
    end = first + timed["finished"] * 60
    got = {
        "first page": [{
            "seconds": round(end - first, 1), "shown": None,
            "steps": stretch(side, first, end, None, min(sent, default=until)),
        }]
    }  # fmt: skip
    for number, (start, m) in enumerate(zip(sent, timed["messages"], strict=True)):
        following = sent[number + 1] if number + 1 < len(sent) else until
        done = start + m["done"]
        if m["step"] == "question" and m["right"] is not None:
            shown = start + m["right"]
        else:
            shown = max((t for t in saved if start < t <= done), default=None)
        got.setdefault(m["step"], []).append({
            "seconds": m["done"], "shown": shown and round(shown - start, 1),
            "steps": stretch(side, start, done, shown, following),
        })  # fmt: skip
    return got


if __name__ == "__main__":
    everything = defaultdict(dict)
    for argument in sys.argv[1:]:
        run = Path(argument)
        timed = json.loads((run / "waits.json").read_text())
        for label, one in zip("AB", timed, strict=True):
            everything[run.name][one["side"]] = one_side(
                run, label, one, SAVED / run.name
            )
    print(
        json.dumps(
            everything, indent=1, default=str,
        )
    )  # fmt: skip
