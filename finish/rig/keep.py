"""Copy a finished run's evidence to `finish/JOB/SIDE/`, without keys, paths or names:
`keep.py RUN...`. Transcripts stay where they are."""

import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from jobs import JOBS  # noqa: E402


def clean(text: str) -> str:
    text = re.sub(r"/root/[\w./-]*", "…", text)
    text = text.replace("/home/sam", "~")
    text = re.sub(r"([?&](?:key|k|token|t)=)[\w-]{8,}", r"\1…", text)
    text = re.sub(r"((?:127\.0\.0\.1|localhost):\d+)/[0-9a-f]{16}\b", r"\1/…", text)
    text = re.sub(r"\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b", "…", text)
    return re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "…@…", text)


for run in map(Path, sys.argv[1:]):
    job, side, _ = run.name.rsplit("-", 2)
    out, desk = HERE.parent / job / side, run / "person/desk"
    out.mkdir(parents=True, exist_ok=True)

    def put(name: str, text: str) -> None:
        (out / name).write_text(clean(text))

    said = [json.loads(x) for x in (desk / "chat.jsonl").read_text().splitlines()]
    start = said[0]["at"]
    put("chat.md", "\n".join(f"### {s['from'].title()}, {s['at'] - start:.0f} s\n\n{s['text']}\n" for s in said))
    people = json.loads((run / "person.json").read_text())
    put("person.md", (desk / "note.md").read_text() + "\n\n---\n\n" + (people[-1].get("result") or ""))
    put("person-did.jsonl", (desk / "used.jsonl").read_text())
    put("last-screen.txt", (desk / "last-screen.txt").read_text())
    for name in ("marks.md", "truth.md"):
        if (run / name).exists():
            put(name, (run / name).read_text())
    work = run / "home/projects" / job

    put("change.diff", subprocess.run(["git", "-C", str(work), "diff", JOBS[job]["head"]], capture_output=True, text=True).stdout)
    for page in run.glob("home/.local/state/leaf/pages/*/index.html"):
        put(f"page-{page.parent.name}.html.txt", page.read_text())
    if (desk / "windows.jsonl").exists():
        put("page-as-drawn.jsonl", (desk / "windows.jsonl").read_text())
        # The first the person saw, the one they left and the one they ended on.
        shots = sorted((desk / "windows").glob("*.png"))
        for label, shot in zip(("first", "end"), (shots[0], shots[-1])) if shots else ():
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(shot), "-vf", "scale=960:-1", "-q:v", "6", str(out / f"{label}.jpg")])
    print(out)
