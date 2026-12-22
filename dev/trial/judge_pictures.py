"""Judge pictures of two pages blind: judge_pictures.py PAIRS.json LOG.jsonl

PAIRS.json is a list of {"brief": name, "task": the brief's request, "a": [arm, picture], "b": [arm, picture]}.
Each pair is judged by Opus in both orders. A rerun fills the gaps."""

import json
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SCHEMA = {
    "type": "object",
    "properties": {
        "winner": {"enum": ["1", "2", "tie"]},
        "margin": {"enum": ["slight", "clear"]},
        "reason": {"type": "string"},
        "worst_fault_of_1": {"type": "string"},
        "worst_fault_of_2": {"type": "string"},
    },
    "required": ["winner", "margin", "reason", "worst_fault_of_1", "worst_fault_of_2"],
    "additionalProperties": False,
}
PROMPT = (
    "Read the two pictures {d}/1.png and then {d}/2.png. They are two web pages made for the same reader and task, 1280 pixels wide, cut off below about 1900 pixels. "
    "The task: {task} Judge only how each looks and reads: whether the eye finds the title, the state of things and the place to decide; type size and contrast; grouping and spacing; "
    "whether controls look like controls and chosen values look chosen; and whether you'd be glad to use it. Ignore differences in what the words say. "
    "Say which one is better, by a slight or a clear margin, or a tie if you see no real difference. Give the reason in a sentence, naming what you see, and the worst fault of each."
)
pairs, log = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2])
done = (
    {tuple(json.loads(line)["job"]) for line in log.read_text().splitlines()}
    if log.exists()
    else set()
)
lock = threading.Lock()


def run(job):
    brief, task, one, two = job
    key = (brief, one[0], two[0])
    if key in done:
        return
    with tempfile.TemporaryDirectory() as d:
        for n, side in ((1, one), (2, two)):
            Path(d, f"{n}.png").write_bytes(Path(side[1]).read_bytes())
        r = subprocess.run(
            [
                "claude",
                "-p",
                "--safe-mode",
                "--tools",
                "Read",
                "--allowedTools",
                "Read",
                "--model",
                "claude-opus-5-6",
                "--no-session-persistence",
                "--output-format",
                "json",
                "--json-schema",
                json.dumps(SCHEMA),
            ],
            input=PROMPT.format(d=d, task=task),
            capture_output=True,
            text=True,
            cwd=d,
        )
    try:
        v = json.loads(r.stdout)["structured_output"]
    except (ValueError, KeyError):
        print(key, (r.stdout or r.stderr)[-300:], flush=True)
        return
    v["winner"] = {"1": one[0], "2": two[0], "tie": "tie"}[v["winner"]]
    with lock, log.open("a") as f:
        f.write(json.dumps({"job": key, **v}) + "\n")
    print(key, v["winner"], v["margin"], flush=True)


jobs = [
    (p["brief"], p["task"], *order)
    for p in pairs
    for order in ((p["a"], p["b"]), (p["b"], p["a"]))
]
with ThreadPoolExecutor(4) as pool:
    list(pool.map(run, jobs))
