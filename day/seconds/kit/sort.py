"""Sorts each visit's steps into the kinds KINDS.md fixes: sort.py first|second|FOLDER [SLUG...], into kinds.json, kinds-second.json or kinds-FOLDER.json.

A reader sees one visit's steps and that file, and nothing of any other reader's sorting. `second` sorts ten visits drawn by a seed, five a side."""
import json
import random
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parents[1]
FOLDER = sys.argv[1] if sys.argv[1] not in ("first", "second") else "visits"
KINDS = ["reading to find an answer", "scrolling or searching", "opening something closed", "working the page's controls", "choosing or sending", "writing to the agent", "dealing with Leaf", "waiting for the page"]
SCHEMA = {"type": "object", "properties": {"kinds": {"type": "array", "items": {"type": "object", "properties": {"step": {"type": "integer"}, "kind": {"enum": KINDS}}, "required": ["step", "kind"], "additionalProperties": False}}}, "required": ["kinds"], "additionalProperties": False}


def told(visit):
    lines = []
    for i, s in enumerate(visit["steps"], 1):
        t, new = s["target"] or {}, s["new"]
        line = f"{i}. {s['do']} {json.dumps(' '.join(s['args'])[:300], ensure_ascii=False) if s['args'] else ''}"
        if t:
            line += f" -> {'one of Leaf\'s own surfaces, ' if t.get('leaf') else ''}{t.get('kind')} {json.dumps(t.get('name', '')[:120], ensure_ascii=False)}{' (' + t['state'] + ')' if t.get('state') else ''}"
        line += f"; moved {s['windows']} windows" if s["windows"] else ""
        line += f"; FAILED: {s['trouble']}" if s["trouble"] else ""
        line += f"; the page then showed for the first time: {json.dumps(' '.join(new['page'].split()[:45]), ensure_ascii=False)}" if new["page_n"] else ""
        line += f"; Leaf's own surfaces then showed: {json.dumps(' '.join(new['leaf'].split()[:45]), ensure_ascii=False)}" if new["leaf_n"] else ""
        lines.append(line)
    return "\n".join(lines)


def sort(slug):
    visit = json.loads((HERE / FOLDER / f"{slug}.json").read_text())
    prompt = f"{(HERE / 'KINDS.md').read_text()}\n\nBelow are the steps of one person's visit to one page. They typed this request to an assistant and got the page back:\n\n<request>\n{(HERE / 'requests' / (visit['request'] + '.md')).read_text()}\n</request>\n\nGive every step exactly one kind, by the rules above.\n\n<steps>\n{told(visit)}\n</steps>"
    for _ in range(3):
        with tempfile.TemporaryDirectory(prefix="sort-") as cwd:
            done = subprocess.run(["claude", "-p", "--model", "claude-opus-5-6", "--tools", "", "--output-format", "json", "--json-schema", json.dumps(SCHEMA), "--strict-mcp-config", "--setting-sources", ""], cwd=cwd, input=prompt, capture_output=True, text=True, timeout=400)
        try:
            result = json.loads(done.stdout)
            kinds = {k["step"]: k["kind"] for k in result["structured_output"]["kinds"]}
            return [kinds[i] for i in range(1, len(visit["steps"]) + 1)], result["total_cost_usd"]
        except (KeyError, ValueError, TypeError) as error:
            print("again", slug, repr(error)[:200], flush=True)
    return None, 0


if __name__ == "__main__":
    reader, only = sys.argv[1], sys.argv[2:]
    target = HERE / ("kinds.json" if reader == "first" else f"kinds-{reader}.json")
    known = json.loads(target.read_text()) if target.exists() else {}
    slugs = sorted(p.stem for p in (HERE / FOLDER).glob("*.json"))
    if reader == "second":
        rng = random.Random(20261225)
        slugs = [s for side in ("leaf", "plain") for s in rng.sample([x for x in slugs if f"-{side}-" in x], 5)]
    todo, spent = [s for s in (only or slugs) if s not in known], 0
    with ThreadPoolExecutor(6) as pool:
        for slug, (kinds, dollars) in zip(todo, pool.map(sort, todo)):
            spent += dollars
            if kinds:
                known[slug] = kinds
                target.write_text(json.dumps(known, indent=0) + "\n")
    print(len(known), "sorted,", round(spent, 2), "dollars")
    if reader == "second":
        first = json.loads((HERE / "kinds.json").read_text())
        both = [(a, b) for slug in known for a, b in zip(first[slug], known[slug])]
        print(f"agree on {sum(a == b for a, b in both)} of {len(both)}")
        for pair in sorted({p for p in both if p[0] != p[1]}, key=both.count, reverse=True):
            print(both.count(pair), *pair, sep=" | ")
