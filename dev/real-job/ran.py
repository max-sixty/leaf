"""What each first review ran against the change, in order.

    uv run --frozen python dev/real-job/ran.py RUN_DIRECTORY... > ran.md

One line for each command that ran a test, a build, a check or a program: the seconds from
the request, the thousands of tokens then in context, and the agent's own description of the
command, or its first words where it gave none.
"""

import json
import re
import sys
from pathlib import Path

from keep import clean
from score import at

RUNS = re.compile(
    r"\b(jest|vitest|bunx?|tsx|node|npx|npm (run|test)|cargo|nextest|tsc|eslint)\b"
)


def main() -> None:
    for run in map(Path, sys.argv[1:]):
        asked = json.loads((run / "A/end.json").read_text())["asked"]
        print(f"\n## {run.name.removeprefix('first-')}\n")
        (log,) = (run / "A/claude").glob("*.jsonl")
        for line in log.read_text().splitlines():
            entry = json.loads(line)
            if entry.get("type") != "assistant":
                continue
            use = entry["message"]["usage"]
            held = sum(v for k, v in use.items() if re.fullmatch(
                r"input_tokens|cache_(read|creation)_input_tokens", k))  # fmt: skip
            for part in entry["message"]["content"]:
                command = part.get("input", {}).get("command", "")
                if RUNS.search(command):
                    said = part["input"].get("description") or command
                    words = clean(" ".join(said.split()))[:140].replace("`", "'")
                    seconds = round(at(entry["timestamp"]) - asked)
                    print(f"- {seconds} s, {held // 1000}k: {words}")


if __name__ == "__main__":
    main()
