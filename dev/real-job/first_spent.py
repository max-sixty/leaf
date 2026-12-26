"""What a first review's seconds went on, and how much stood in context as it began to test.

    uv run --frozen python dev/real-job/first_spent.py SIDE_DIRECTORY...

Each command is put in one row by what it names: Leaf's guides, the page, or the change. The
seconds the model took to write a command or a message are measured, and the thinking before
it goes with it, as does a line said on the way to it. A command's own seconds are those after the model's last word that nothing
else in its call was already waiting for.
"""

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

from first_read import Side

GUIDE = re.compile(
    r"skills/leaf|references/|SOUL\.md|leaf page reference|package list|ref\.json"
)
PAGE = re.compile(
    r"index\.html|leaf (page|server|data|task|package run)|state/leaf|/pages/|"
    r"build\.py|\.png"
)
TEST = re.compile(
    r"pytest (?!--version)[^|;]*test|go (test|run|build|vet)|probe\.py|"
    r"python3? [\w/.$-]*\.py|make |bin/glab "
)


def row(tool: dict, leaf: bool) -> str:
    if not leaf:
        return "change"
    words = tool["input"].get("command") or json.dumps(tool["input"])
    if tool["name"] == "Skill":
        return "guides"
    if PAGE.search(words) and (len(words) > 1500 or not GUIDE.search(words)):
        return "page"
    return "guides" if GUIDE.search(words) else "change"


def main(path: Path) -> dict:
    side, leaf = Side(path), not path.name.startswith("plain")
    seconds, ready, began = defaultdict(float), 0.0, None
    guide_words, first_page = 0, None
    for call in side.calls():
        done = [(tool["at"], row(tool, leaf)) for tool in call["tools"]]
        for at in call["said"]:
            done.append((at, next((k for t, k in sorted(done) if t >= at), "words")))
        for when, kind in sorted(done):
            seconds[kind] += max(0.0, when - ready)
            ready = max(ready, when)
        for tool in call["tools"]:
            kind = row(tool, leaf)
            words = tool["input"].get("command") or ""
            if kind == "guides":
                guide_words += len(tool["result"])
            if kind == "change" and began is None and TEST.search(words):
                began = {"at": round(tool["at"]), "context": call["context"]}
            if first_page is None and re.search(r"index\.html|build\.py", words):
                first_page = round(tool["at"])
        for tool in sorted(call["tools"], key=lambda t: t["done"] or 0):
            if tool["done"]:
                seconds[row(tool, leaf)] += max(0.0, tool["done"] - ready)
                ready = max(ready, tool["done"])
    return {
        "side": f"{path.parent.name} {path.name.removesuffix('-raw')}",
        "began_to_test": began,
        "first_page_written": first_page,
        "guide_tokens": round(guide_words / 4),
        "seconds": {k: round(v) for k, v in seconds.items()},
        "context_at_end": side.calls()[-1]["context"],
    }


if __name__ == "__main__":
    for each in sys.argv[1:]:
        print(json.dumps(main(Path(each))))
