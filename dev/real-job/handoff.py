"""What a data job's Leaf session did up to its first handoff.

    uv run --frozen python dev/real-job/handoff.py measure RUN_DIRECTORY...
    uv run --frozen python dev/real-job/handoff.py drawn RUN_DIRECTORY...

`measure` prints, and writes to `handoff.json` beside the run (with what `drawn` prints, in
`drawn.txt`): when a message first gave the
page's address, each command that ran `leaf page check` with its seconds, the tokens of
Leaf's guides the session had read when it first wrote its page, the session's dollars
until the handoff, and the words of the last message and of the page as it opened. `drawn`
prints each line the agent said as the terminal drew it, with its seconds: Claude Code
draws a long message sent before a tool call as a shorter one, so the transcript doesn't
say what a person could read.

A guide's tokens are worked out: what a model call held more than the one before it, less
that call's own output, shared by characters among what came back in between. Words are
Leaf's where six in a row are in Leaf's own files.
"""

import json
import re
import sys
from collections.abc import Iterator
from functools import cache
from pathlib import Path

from data import first_turn, sides
from review import began
from run import SCRATCH
from score import at, leaf_calls, lines, model_calls, spent, words

DRAWING = re.compile(
    r"\x1b\]8;[^\x1b\x07]*(?:\x1b\\|\x07)|\x1b\[[0-9;?]*[a-zA-Z]|\x1b\\"
)
CLOCK = re.compile(r"( · )?\b(\d+m )?\d+s\b…?|…")
ADDRESS = "http://127.0.0.1"
# Whatever name the command gives Leaf's launcher.
CHECK = re.compile(r"\bpage\"? check\b([^;&|\n]*)")


def leaf_side(run: Path) -> str:
    return next(label for label, kind in sides(run).items() if kind != "plain")


def drawn(run: Path, label: str) -> Iterator[tuple[float, str]]:
    start, seen = began(run, label), set()
    for path in (run / label).rglob("screens.jsonl"):
        for record in lines(path):
            if (when := at(record["at"]) - start) < 0:
                continue
            rows = [r.rstrip() for r in DRAWING.sub("", record["screen"]).split("\n")]
            for n, row in enumerate(rows):
                if not row.startswith("●"):
                    continue
                end = n + 1
                while (
                    end < len(rows)
                    and rows[end].startswith("  ")
                    and not rows[end].lstrip().startswith("⎿")
                ):
                    end += 1
                said = " ".join(r.strip() for r in rows[n:end])
                key = CLOCK.sub("", said)[:70]
                if key not in seen:
                    seen.add(key)
                    yield when, said


def runs_of(text: str) -> list[tuple[str, ...]]:
    """Every six words in a row, however the text was wrapped or quoted."""
    said = re.sub(r"\\+[ntu\"]|[\"'|]", " ", text).split()
    return list(zip(*(said[n:] for n in range(6)), strict=False))


@cache
def guides_of(leaf: str) -> frozenset[tuple[str, ...]]:
    root = SCRATCH / "payloads" / leaf
    return frozenset(
        six
        for part in ("skills/leaf", "packages", "browser", "src", "server")
        for path in (root / part).rglob("*")
        if path.suffix in (".md", ".json", ".css", ".ts", ".html", ".yaml", ".py")
        and "vendor" not in path.parts
        for six in runs_of(path.read_text(errors="ignore"))
    )


def text_of(content: object) -> str:
    if isinstance(content, str):
        return content
    return "\n".join(part.get("text", "") for part in content or [])


def share(text: str, known: frozenset[tuple[str, ...]]) -> int:
    """The characters of `text` that Leaf's own files hold."""
    found = runs_of(text)
    return round(len(text) * sum(six in known for six in found) / max(1, len(found)))


def measure(run: Path) -> dict:
    label = leaf_side(run)
    side, start = run / label, began(run, label)
    ended = first_turn(run, label)
    saved = next(
        (
            each["at"]
            for each in lines(side / "page-files.jsonl")
            if each["path"].endswith("index.html")
        ),
        float("inf"),
    )
    known = guides_of((run / "leaf.txt").read_text().strip())
    asked, checks, came, reads = {}, [], [], []
    before, guide, last = 0, 0.0, None
    (path,) = (side / "claude").glob("*.jsonl")
    for record in lines(path):
        message = record.get("message") or {}
        content = message.get("content")
        if record.get("isSidechain") or "timestamp" not in record or not content:
            continue
        when = at(record["timestamp"])
        blocks = (
            content
            if isinstance(content, list)
            else [{"type": "text", "text": content}]
        )
        if record["type"] == "assistant":
            usage = message["usage"]
            if message["id"] != last:
                last = message["id"]
                holds = sum(
                    usage.get(k) or 0
                    for k in (
                        "input_tokens",
                        "cache_creation_input_tokens",
                        "cache_read_input_tokens",
                    )
                )
                if came and before and when < saved:
                    new = max(0, holds - before)
                    total = sum(size for size, _, _ in came) or 1
                    for _size, ours, name in came:
                        if ours:
                            guide += new * ours / total
                            reads.append(
                                [
                                    round(when - start),
                                    round(new * ours / total),
                                    name[:160],
                                ]
                            )
                came = []
            before = holds + (usage.get("output_tokens") or 0)
            for block in blocks:
                if block["type"] == "tool_use":
                    given = block["input"]
                    asked[block["id"]] = (
                        given.get("command") or json.dumps(given),
                        when,
                    )
        else:
            for block in blocks:
                if block["type"] == "tool_result":
                    command, _ = asked.get(block["tool_use_id"], ("", when))
                    said = text_of(block["content"])
                    came.append((len(said), share(said, known), command))
                    ran = [
                        "page check" + " --render" * ("--render" in rest)
                        for rest in CHECK.findall(command)
                        if "--help" not in rest
                    ]
                    if ran and when <= ended:
                        called = asked[block["tool_use_id"]][1]
                        checks.append(
                            {
                                "at": round(called - start, 1),
                                "seconds": round(when - called, 1),
                                "ran": ran,
                                "command": command,
                            }
                        )
                elif block["type"] == "text":
                    came.append(
                        (len(block["text"]), share(block["text"], known), "skill")
                    )
    said = [
        e
        for e in lines(side / "desk/chat.jsonl")
        if e["from"] == "agent" and at(e["at"]) <= ended + 2
    ]
    # Claude Code draws the page's address in a band of its own under the chat too.
    linked = [when for when, text in drawn(run, label) if ADDRESS in text]
    band = next(
        (
            at(r["at"]) - start
            for p in side.rglob("screens.jsonl")
            for r in lines(p)
            if ADDRESS in r["screen"]
        ),
        None,
    )
    windows = [w for w in lines(run / "windows.jsonl") if w["label"] == label]
    cost = [spent(f(side, ended + 1))["dollars"] for f in (model_calls, leaf_calls)]
    found = {
        "run": run.name,
        "handoff": round(ended - start, 1),
        "address_in_a_message": linked and round(linked[0], 1),
        "address_on_the_screen": band and round(band, 1),
        "page_first_saved": round(saved - start, 1),
        "checks": checks,
        "guide_tokens": round(guide),
        "guides": reads,
        "dollars_to_handoff": round(sum(cost), 2),
        "words_last_message": words(said[-1]["text"]) if said else 0,
        "words_page": words(windows[0]["shown"]) if windows else 0,
    }
    (run / "handoff.json").write_text(json.dumps(found, indent=1))
    (run / "drawn.txt").write_text(
        "".join(f"{when:6.1f} {text}\n" for when, text in drawn(run, label))
    )
    return found


if __name__ == "__main__":
    for each in map(Path, sys.argv[2:]):
        if sys.argv[1] == "measure":
            found = measure(each)
            print(
                json.dumps(
                    found
                    | {
                        "checks": [
                            [c["at"], c["seconds"], *c["ran"]] for c in found["checks"]
                        ],
                        "guides": len(found["guides"]),
                    }
                )
            )
        else:
            print(f"## {each.name}")
            for when, text in drawn(each, leaf_side(each)):
                print(f"{when:6.1f} {text}")
