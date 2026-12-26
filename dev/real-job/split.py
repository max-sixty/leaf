"""Where each first review's seconds and dollars went, by a rule rather than by hand.

    uv run --frozen python dev/real-job/split.py RUN_DIRECTORY...

`costs.py` splits a session by which row each tool call belongs to. Here a pattern says:
Leaf's guides, the page's source, Leaf's own commands, or pictures of the page; whatever is
left is reading and testing the change. A call that did two things goes whole to the first
row that matches, so a row is good to some seconds, not to one. `began` is the first call
that ran the change or its checks, and the tokens in context then.
"""

import json
import re
import sys
from pathlib import Path

from costs import main as split
from costs import read_session
from firsts import calls
from review import spoken
from score import at

GUIDES = re.compile(
    r"skills/leaf(?!/packages)|(?:cat|sed|head|jq)[^|;&]*(?:authoring-|conversation-loop|handoff\.md|page-\w+\.md|SOUL\.md)"
    r"|leaf package list|leaf page (?:reference|init)|ref\.json"
)
SOURCE = re.compile(
    r"(?:pages/|\$P\b|\$\{?PAGE|\$\{?D\}?/index)[^\n]*index\.html|build\.py|styles\.css"
)
LEAF = re.compile(r"\bleaf (?:page|server|task|data|thread|package|state)\b")
RAN = re.compile(
    r"mise exec -- (?:bun|bunx|npx|node|node_modules/\.bin/\w+)(?! --version)\b"
    r"|timeout \d+ (?:bun|node|bunx|npx)\b|\bnode (?:node_modules|/tmp|\$)"
    r"|\bcargo (?:x?test|build|check|clippy|fmt|nextest|run|xtask)\b|xtask[\w./-]* migration"
)
NAMES = {0: "system", 1: "guides", 2: "review", 3: "page", 4: "leaf", 5: "pictures", 6: "chat", 9: "carry"}  # fmt: skip


def row(part: dict) -> int:
    said = json.dumps(part["input"])
    if part["name"] == "Skill" or (GUIDES.search(said) and not SOURCE.search(said)):
        return 1
    if part["name"] == "Read" and "/screens/" in said:
        return 5
    if SOURCE.search(said):
        return 3
    return 4 if LEAF.search(said) else 2


def rules(run: Path) -> dict:
    found = {}
    for number, call in enumerate(read_session(run / "A")[0]):
        tools = [part for _, part in call["parts"] if part["type"] == "tool_use"]
        for tool, part in enumerate(tools):
            found[f"{number}.{tool}"] = row(part)
    return found


if __name__ == "__main__":
    for argument in sys.argv[1:]:
        run = Path(argument)
        got = split(run, "A", rules(run))
        start = next(at(e["at"]) for e in spoken(run, "A") if e["from"] == "person")
        began = next(
            c for c in calls(run)
            if c["tool"] == "Bash" and RAN.search(c["input"].get("command", ""))
        )  # fmt: skip
        kept = {
            "seconds": {NAMES[int(k)]: v for k, v in got["seconds"].items()},
            "dollars": {NAMES[int(k)]: v for k, v in got["dollars"].items()},
            "session_dollars": got["session_dollars"],
            "leaf_dollars": got["leaf_started_dollars"],
            "began": {
                "seconds": round(began["at"] - start), "context": began["context"],
                "command": began["input"]["command"][:160],
            },
        }  # fmt: skip
        (run / "split.json").write_text(json.dumps(kept, indent=1))
        s = kept["seconds"]
        page = sum(s.get(k, 0) for k in ("page", "leaf", "pictures"))
        print(
            f"{run.name:36} review {s.get('review', 0):5.0f}s  guides {s.get('guides', 0):3.0f}s"
            f"  page {page:4.0f}s  chat {s.get('chat', 0):3.0f}s  began "
            f"{kept['began']['seconds']:3}s at {kept['began']['context']}"
            f"  ${kept['session_dollars']:.2f}+{kept['leaf_dollars']:.2f}"
        )
