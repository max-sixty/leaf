"""Copy what a reader of the report needs from finished runs to one set's directory.

    uv run --frozen python dev/real-job/keep.py --to results-4 RUN_DIRECTORY...

Paths lose the directory they were under, and page addresses their keys.
`{leaf,plain}-models.txt` is the model of every turn of the agent's session, one a line in
order, as Claude Code's transcript names it.
"""

import argparse
import json
import re
import shutil
from datetime import datetime
from pathlib import Path

from score import lines, page_log


def clean(text: str) -> str:
    text = re.sub(r"/tmp/work-\w+(/me)?", "~", text)
    text = re.sub(r"/tmp/claude-\d+[\w./-]*", "/tmp/…", text)
    text = re.sub(r"/(root|home/[\w.-]+)\b", "~", text)
    text = re.sub(r"\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b", "…", text)
    text = re.sub(r"([?&#/](?:key|k|token|t)[=/])[\w-]{8,}", r"\1…", text)
    text = re.sub(r"(127\.0\.0\.1:\d+)/[0-9a-f]{16}\b", r"\1/…", text)
    return re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "…@…", text)


def models(side: Path) -> list[str]:
    """Each model turn's model once, in order. A turn is one message of the transcript,
    which can span several records."""
    turns = {}
    for path in (side / "claude").glob("*.jsonl"):
        for record in lines(path):
            if record.get("type") == "assistant" and not record.get("isSidechain"):
                turns.setdefault(record["message"]["id"], record["message"]["model"])
    return list(turns.values())


def keep(run: Path, results: Path) -> None:
    out = results / run.name
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    order = run.name.rsplit("-", 1)[0].split("-")[-2:]
    did = [
        {k: v for k, v in use.items() if k != "until"} | {
            "seconds": round(use["until"] - use["at"], 1)
        }
        for use in lines(run / "used.jsonl")
    ]  # fmt: skip
    (out / "person-did.jsonl").write_text(
        clean("".join(json.dumps(use, ensure_ascii=False) + "\n" for use in did))
    )
    for name in ("verdict.json", "costs.json"):
        if (run / name).exists():
            (out / name).write_text(clean((run / name).read_text()))
    for label, kind in zip("AB", order, strict=True):
        side = run / label
        chat = lines(side / "desk/chat.jsonl")
        if not chat:
            continue
        (out / f"{kind}-models.txt").write_text("\n".join(models(side)) + "\n")
        start = datetime.fromisoformat(chat[0]["at"])
        said = [
            f"### {'Person' if entry['from'] == 'person' else 'Agent'}, "
            f"{(datetime.fromisoformat(entry['at']) - start).total_seconds() / 60:.1f} min"
            f"\n\n{entry['text']}\n"
            for entry in chat
        ]
        (out / f"{kind}-chat.md").write_text(clean("\n".join(said)))
        for name in ("page-left.txt", "page-reloaded.txt"):
            if (side / name).exists():
                (out / f"{kind}-{name}").write_text(clean((side / name).read_text()))
        events = page_log(run, label)
        for event in events:
            # Words cut mid-word, which the spelling check reads as mistakes.
            for cut in ("prefix", "suffix"):
                (event.get("anchor") or {}).pop(cut, None)
        if events:
            (out / f"{kind}-log.jsonl").write_text(
                clean("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events))
            )


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--to", required=True, help="the set's directory, beside this file")
parser.add_argument("runs", nargs="+", type=Path)
args = parser.parse_args()
for run in args.runs:
    keep(run, Path(__file__).resolve().parent / args.to)
