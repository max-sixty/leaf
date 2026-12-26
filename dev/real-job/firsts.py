"""One first review, moment by moment, for a hand to read its times from.

    uv run --frozen python dev/real-job/firsts.py RUN_DIRECTORY [WIDTH]

Seconds count from the request. `CHAT` is what the agent said, as the terminal drew it;
`PAGE` a version of the page going live, with the words new in it; `LOG` what the agent put
on the page beside its source; `OPEN` the first time the terminal showed an address; `RUN` a
tool call, with how long it took and the tokens in context when it was made.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

from first import ADDRESS, ANSI
from keep import clean
from review import spoken
from score import at, leaf_pages, lines
from waits import seen_words, versions


def calls(run: Path) -> list[dict]:
    """The session's tool calls and its subagents', oldest first."""
    found, ended = {}, {}
    for path in (run / "A/claude").rglob("*.jsonl"):
        sub = "subagents" in path.parts
        for record in lines(path):
            message = record.get("message") or {}
            content = message.get("content")
            if not isinstance(content, list) or "timestamp" not in record:
                continue
            for part in content:
                if part.get("type") == "tool_use":
                    use = message.get("usage") or {}
                    found[part["id"]] = {
                        "at": at(record["timestamp"]), "tool": part["name"],
                        "input": part["input"], "sub": sub,
                        "context": sum(use.get(k) or 0 for k in (
                            "input_tokens", "cache_read_input_tokens",
                            "cache_creation_input_tokens")),
                    }  # fmt: skip
                elif part.get("type") == "tool_result":
                    ended[part["tool_use_id"]] = (at(record["timestamp"]), part)
    for key, call in found.items():
        done, part = ended.get(key, (None, {}))
        said = part.get("content") or ""
        if isinstance(said, list):
            said = "\n".join(p.get("text", "[picture]") for p in said)
        call |= {"ended": done, "said": said, "error": bool(part.get("is_error"))}
    return sorted(found.values(), key=lambda c: c["at"])


def opened(run: Path) -> float | None:
    for screen in lines(run / "A/screens.jsonl"):
        if ADDRESS.search(ANSI.sub("", screen["screen"])):
            return at(screen["at"])
    return None


def timeline(run: Path) -> list[tuple[float, str, str]]:
    chat = spoken(run, "A")
    start = next(at(e["at"]) for e in chat if e["from"] == "person")
    rows = [(at(e["at"]), "CHAT", e["text"]) for e in chat if e["from"] == "agent"]
    log = [e for page in leaf_pages(run / "A") for e in lines(page / "events.jsonl")]
    seen: Counter = Counter()
    for when, source in versions(run, "A", log, None) if log else ():
        new = []
        for line in seen_words(source):
            if not seen[line]:
                new.append(line)
            seen[line] += 1
        rows.append((when, "PAGE", "\n".join(new)))
    for event in log:
        if event["author"] == "agent" and event["kind"] != "activation":
            kept = {k: v for k, v in event.items() if k not in ("id", "ts", "author")}
            rows.append((at(event["ts"]), "LOG", json.dumps(kept, ensure_ascii=False)))
    if when := opened(run):
        rows.append((when, "OPEN", ""))
    for call in calls(run):
        said = call["input"].get("command") or json.dumps(call["input"])
        took = f"{call['ended'] - call['at']:.0f}s" if call["ended"] else "unended"
        where = "sub " if call["sub"] else ""
        rows.append((call["at"], "RUN", f"[{where}{call['tool']} {took} "
                     f"{call['context']}{' ERROR' * call['error']}] {said}"))  # fmt: skip
    return sorted((round(when - start, 1), what, text) for when, what, text in rows)


def keep(run: Path, to: Path) -> None:
    """What the person could read and when, for the repository: no command, no transcript."""
    end = json.loads((run / "A/end.json").read_text())
    kept = [
        f"The session ended {end['ended'] - end['asked']:.0f} s after the request "
        f"({end['how']}), played beside {' and '.join(end['beside'])}.\n"
    ]
    for when, what, text in timeline(run):
        if what in ("CHAT", "PAGE", "OPEN"):
            title = {
                "CHAT": "In the chat",
                "PAGE": "On the page, the words new in this version",
                "OPEN": "The terminal shows the page's address",
            }[what]
            kept.append(f"### {title}, {when:.0f} s\n\n{text}\n")
    to.mkdir(parents=True, exist_ok=True)
    name = run.name.removeprefix("first-") + ".md"
    (to / name).write_text(clean("\n".join(kept)))


if __name__ == "__main__":
    if sys.argv[1] == "keep":
        for each in sys.argv[3:]:
            keep(Path(each), Path(sys.argv[2]))
        sys.exit()
    run = Path(sys.argv[1])
    wide = int(sys.argv[2]) if len(sys.argv) > 2 else 600
    for when, what, text in timeline(run):
        text = re.sub(r"\n(?=.)", "\n        ", text[:wide])
        print(f"{when:7.0f} {what} {text}")
