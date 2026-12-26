"""When a first review of `lsp-direct-proxy` met Bun, and what it did before then.

    uv run --frozen python dev/real-job/moments.py RUN_DIRECTORY [WIDTH]

Prints every step in order, seconds after the request and tokens held: `T` thinking the
transcript shows, `S` what the agent said, `R` a tool call, with an `s` after it where a
subagent did it, whose tokens are its own. `*` marks a step whose words
name Bun, `<` a call whose result does, and `=` one whose result says that a released
program is built with Bun. A hand reads the times from it, since no pattern
tells the branch's fetch code from its tests.
"""

import re
import sys
from pathlib import Path

from firsts import calls
from review import spoken
from score import at, lines

BUN = re.compile(r"\bbun\b", re.I)
# What the project's build scripts, CI file and `docs/ai/cert-proxy.md` say of it.
RELEASED = re.compile(
    r"bun build --compile|bun-compiled|bun binary|compiled binary \(--compile", re.I
)


def steps(run: Path) -> list[tuple[float, int, str, str, str]]:
    start = next(at(e["at"]) for e in spoken(run, "A") if e["from"] == "person")
    found = []
    for path in (run / "A/claude").rglob("*.jsonl"):
        sub = "s" * ("subagents" in path.parts)
        for record in lines(path):
            message = record.get("message") or {}
            if record.get("type") != "assistant":
                continue
            use = message.get("usage") or {}
            held = sum(
                use.get(k) or 0
                for k in (
                    "input_tokens",
                    "cache_read_input_tokens",
                    "cache_creation_input_tokens",
                )
            )
            for part in message["content"]:
                if part["type"] in ("thinking", "text") and (
                    words := part.get(part["type"], "").strip()
                ):
                    what = ("T" if part["type"] == "thinking" else "S") + sub
                    found.append(
                        (at(record["timestamp"]) - start, held, what, words, "")
                    )
    for call in calls(run):
        words = call["input"].get("command") or str(call["input"])
        what = "R" + "s" * call["sub"] + "!" * call["error"]
        took = f"({(call['ended'] or call['at']) - call['at']:.0f}s) "
        found.append(
            (call["at"] - start, call["context"], what, took + words, call["said"])
        )
    return sorted(found)


if __name__ == "__main__":
    wide = int(sys.argv[2]) if len(sys.argv) > 2 else 400
    for when, held, what, words, said in steps(Path(sys.argv[1])):
        mark = "*" * bool(BUN.search(words)) + "<" * bool(BUN.search(said))
        mark += "=" * bool(RELEASED.search(said))
        print(f"{when:5.0f} {held // 1000:4}k {what}{mark} {words[:wide]}")
