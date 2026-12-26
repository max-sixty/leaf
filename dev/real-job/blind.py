"""A fresh reader, told nothing of the versions, says which session it would rather have had.

    uv run --frozen python dev/real-job/blind.py OUT.json RUN_DIRECTORY...

It gets each run's request, chat, finished page and the page's picture under a letter, in an
order drawn for each reading, and two readings are made. It is a place to look, not a result.
"""

import json
import random
import shutil
import sys
import tempfile
from pathlib import Path

from keep import clean
from review import clock, spoken
from run import request
from score import at

from leaf_dev.arms import JUDGE_MODELS
from leaf_dev.sandbox import child_home
from leaf_dev.sessions import run_agent
from leaf_dev.traces import trace_result

ASK = """\
Somebody asked a coding agent for the piece of work in `request.txt`. The directories {names} \
each hold what came of it with a different agent: `chat.md`, everything the two of them said, \
`page.txt`, the words of the finished page, and `page.png`, a picture of it from top to \
bottom. Read all of it, pictures included. Then say which you would rather have been given, \
in order, and why: name the words or the thing on the page that decided it. For each, list \
what is wrong, misleading, missing, said twice or hard to follow, quoting it. Read nothing \
outside this directory."""
TEXT = {"type": "string"}
SCHEMA = {
    "type": "object",
    "properties": {
        "order": {"type": "array", "items": TEXT},
        "margin": {"type": "string", "enum": ["none", "slight", "clear", "strong"]},
        "why": TEXT,
        "faults": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"which": TEXT, "fault": TEXT, "quote": TEXT},
                "required": ["which", "fault", "quote"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["order", "margin", "why", "faults"],
    "additionalProperties": False,
}


def main(out: Path, runs: list[Path]) -> None:
    readings = []
    for _ in range(2):
        root = Path(tempfile.mkdtemp(prefix="reader-"))
        desk = root / "desk"
        desk.mkdir()
        child_home(desk).mkdir(mode=0o700)
        letters = dict(zip("PQRSTU", random.sample(runs, len(runs)), strict=False))
        for letter, run in letters.items():
            to = desk / letter
            to.mkdir()
            start, _ = clock(run, "A")
            (to / "chat.md").write_text(clean("\n".join(
                f"### {entry['from']}, {at(entry['at']) - start:.0f} s\n\n{entry['text']}\n"
                for entry in spoken(run, "A")
            )))  # fmt: skip
            (to / "page.txt").write_text(
                clean((run / "A/page-reloaded.txt").read_text())
            )
            shutil.copy(run / "A/page-reloaded.png", to / "page.png")
        job = json.loads((Path(__file__).parent / "jobs.json").read_text())
        named = next(name for name in job if runs[0].name.startswith(name))
        (desk / "request.txt").write_text(request(named))
        trace = run_agent(
            desk, ASK.format(names=", ".join(letters)), "--tools", "Read",
            "--json-schema", json.dumps(SCHEMA), out=root / "out.jsonl",
            err=root / "err.txt", model=JUDGE_MODELS["claude-code"],
            env={"CLAUDE_CODE_DISABLE_ARTIFACT": "1"}, limit=900,
        )  # fmt: skip
        said = trace_result(trace).get("structured_output")
        readings.append(
            {"letters": {k: v.name for k, v in letters.items()}, "said": said}
        )
        shutil.rmtree(root)
    out.write_text(json.dumps(readings, indent=1, ensure_ascii=False))
    print(out.read_text())


if __name__ == "__main__":
    main(Path(sys.argv[1]), [Path(each).resolve() for each in sys.argv[2:]])
