"""Checkers of the pages, by code: check.py sweep|first|third [CODE...] [--set today|tuesday] [--workers N].

`sweep` keeps each page's words, settings and pictures under .tmp/false; `first` sends two checkers to each; `third` settles what either called false.
Run through day/seconds/kit/clean.sh in a worktree of Leaf at the pages' commit that `leaf-dev setup` has been run in."""
import argparse
import json
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import order
from desk import Desk, sweep

from leaf_dev import ROOT
from leaf_dev.sandbox import child_home, stop_left_running
from leaf_dev.sessions import run_agent
from leaf_dev.traces import trace_result, trace_summary

HERE = Path(__file__).parents[1]
MATERIAL = ROOT / "day/seconds/requests"
MODEL = re.search(r"--model (\S+)", (ROOT / "day/seconds/kit/write.sh").read_text())[1]  # the authors' own
RULES = (HERE / "CLAIMS.md").read_text().split("## The rule\n")[1].split("## The numbers")[0].strip()
SETS = {"today": (order.CODES, 0), "tuesday": (order.codes(("now", "plain4"), order.SEED + 10), 10)}


@contextmanager
def folder():
    """leaf_dev's `scratch` under a name that says nothing."""
    with tempfile.TemporaryDirectory(prefix="desk-") as directory:
        work = Path(directory) / "work"
        work.mkdir()
        child_home(work).mkdir(mode=0o700)
        try:
            yield work
        finally:
            stop_left_running(Path(directory))


def places(which):
    work = ROOT / ".tmp/false" / which
    source = json.loads((work / "sources.json").read_text())  # side -> folder of prepared pages
    return work, source


def material(request, folder):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "request.md").write_text((MATERIAL / f"{request}.md").read_text())
    if (MATERIAL / "files" / request).is_dir():
        shutil.copytree(MATERIAL / "files" / request, folder / "files", dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy(HERE / "kit/work.py", folder / "work.py")
    facts = subprocess.run([sys.executable, "-B", "work.py", request], cwd=folder, capture_output=True, text=True, check=True).stdout
    (folder / "facts.txt").write_text(facts)
    return facts


def desk_for(which, code):
    work, source = places(which)
    side, page = SETS[which][0][code]
    kept = work / "pages" / f"{code}.json"
    numbers = json.loads(kept.read_text())["numbers"] if kept.exists() else {}
    return Desk(Path(source[side]) / page, "plain" in side, page.rsplit("-", 1)[0], numbers=numbers)


def one_sweep(which, code):
    work, _ = places(which)
    out = work / "pages" / f"{code}.json"
    if out.exists():
        return
    try:
        with desk_for(which, code) as desk:
            pictures = work / "pictures" / code
            pictures.mkdir(parents=True, exist_ok=True)
            desk.pictures(pictures, "page")
            found = sweep(desk)
            found["numbers"] = desk.numbers
        out.write_text(json.dumps(found, indent=1, ensure_ascii=False))
        print(code, len(found["lines"]), "lines", len(found["sweep"]), "controls", flush=True)
    except Exception as error:
        print("FAILED", code, type(error).__name__, str(error)[:300], flush=True)


def told(rows, limit=30000):
    """The sweep in words: what each setting changed."""
    out = []
    for r in rows:
        out.append(f'## Control {r["n"]}, {r["kind"]} "{r["name"][:90]}"' + (f' (was {r["was"]!r})' if r["was"] else ""))
        for i, t in enumerate(r["tries"]):
            did = f"set to {t['value']!r}" if t["value"] is not None else "pressed" if i == 0 else "pressed again"
            out.append(f"{did}: " + (t.get("trouble") or ("nothing else on the page changed" if not t["changed"] else "")))
            out += ["    " + line for line in t.get("changed", [])]
    text = "\n".join(out)
    if len(text) > limit:  # a page of many like controls: the longest changes are cut, and can be seen by setting them
        cut = []
        for block in text.split("\n## "):
            lines = block.split("\n")
            cut.append("\n".join(lines[:14] + ([f"    ({len(lines) - 14} more lines changed: set it yourself to see them)"] if len(lines) > 14 else [])))
        text = "\n## ".join(cut)
    return text[: limit * 2]


CLIENT = """#!/bin/bash
printf '%s\\0' "$@" | curl -s --noproxy '*' --data-binary @- http://127.0.0.1:{port}/
"""
HOW = """You can work the page itself with one command, `./page`. A control goes by the number it has in the text.

  ./page set 4 "35"      sets control 4 (a box, a slider or a menu), and answers with the lines of the page that changed
  ./page press 7         presses control 7; `./page press 7 3` presses it three times
  ./page text            all the page's words as they stand now
  ./page fresh           opens the page anew, as it first was
  ./page picture         pictures of the page as it stands now, saved as now-1.jpg and so on

Several can go in one line, as `./page set 4 35; ./page press 7`. Use nothing else to reach the page. Pictures of the page as it opened are page-1.jpg{more}, top to bottom: look at each once with Read, for the drawings, charts and marks that words don't give.

Your folder holds the request in request.md{files}, the sheet of figures in facts.txt, and work.py, whose functions work the same sums for other settings. Do arithmetic by script and don't trust your head for it. Look at nothing outside this folder."""
FIRST = """You check what a page says. Someone asked an assistant for it, and you have what they gave the assistant. List every claim the page makes, and say of each whether it is true.

<rules>
{rules}
</rules>

<request>
{request}
</request>

<figures note="worked out beforehand by script, and right">
{facts}
</figures>

{how}

<page note="every word of the page as it opened, all its folded parts open, a line at a time with the line's number; what stands in [ ] is a control">
{text}
</page>

<settings note="each control set to other values from the page as it opened; - is a line that went and + one that came; every other line of the page stood unchanged beside them">
{settings}
</settings>

Go through it in this order.
1. Read the page line by line and list its claims. Check each against the request, the files and the figures; work out by script any sum that isn't on the sheet.
2. Go through the settings. Check the lines that changed. Then, for each kind of setting, read the lines that did NOT change and ask which of them were about the old value: a sentence, caption, total or label that stopped being true counts as false while that setting stands. Try what a person would try beyond these, such as two settings together, a value at the edge or an answer chosen after another, and check what the page then says about itself too.
3. Give your list. Don't look for a number of faults: a page with none is a fine answer, and so is one with many. Before you call something false, find the exact words again and make sure they say what you think they say."""
CLAIM = {
    "type": "object",
    "properties": {
        "line": {"type": "integer", "description": "its line number, or 0 for words that only a setting shows"},
        "words": {"type": "string", "description": "the claim's first few words, or its label and figure, eight words at most"},
        "is": {"enum": ["true", "false", "can't tell"]},
    },
    "required": ["line", "words", "is"],
    "additionalProperties": False,
}
STR = lambda words: {"type": "string", "description": words}
FALSE = {
    "type": "object",
    "properties": {
        "words": STR("the page's exact words"),
        "setting": STR("which controls were set to what for it to be false, or empty if it is false as the page opened"),
        "why": STR("what is so instead, with your working"),
        "sort": {"enum": ["figure", "not done", "no longer holds", "not in the material"]},
        "control_made_it_so": {"type": "boolean"},
        "misleads": {"type": "boolean"},
    },
    "required": ["words", "setting", "why", "sort", "control_made_it_so", "misleads"],
    "additionalProperties": False,
}
ANSWER = {
    "type": "object",
    "properties": {"claims": {"type": "array", "items": CLAIM}, "false": {"type": "array", "items": FALSE, "description": "each claim you called false, in full; the same statement said twice goes once"}},
    "required": ["claims", "false"],
    "additionalProperties": False,
}
THIRD = """You settle disputes about what a page says. Someone asked an assistant for the page, and you have what they gave the assistant. Somebody has said that the claims below are false. They may be wrong about any or all of them. Work each one out again yourself from the material, by script where it is arithmetic, and on the page itself where it depends on a setting.

<rules>
{rules}
</rules>

<request>
{request}
</request>

<figures note="worked out beforehand by script, and right">
{facts}
</figures>

{how}

<page note="every word of the page as it opened, all its folded parts open, a line at a time with the line's number; what stands in [ ] is a control">
{text}
</page>

<disputed>
{disputed}
</disputed>

For each, find the exact words on the page and read them where they stand, with what is around them. Put the page in the setting named and see it for yourself. Then say `false` only if the rules make it false, and `not false` if it is right, fair, stated as an assumption, or you can't show it wrong. Where two of them dispute the same statement, or the same fault in one place, settle the first and give the others `same as` with its number."""
SETTLED = {
    "type": "object",
    "properties": {"settled": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "number": {"type": "integer"},
            "is": {"enum": ["false", "not false", "same as"]},
            "same_as": {"type": "integer", "description": "the number it repeats, or 0"},
            "working": STR("how you worked it out, and what is so"),
            "sort": FALSE["properties"]["sort"],
            "control_made_it_so": {"type": "boolean"},
            "misleads": {"type": "boolean"},
        },
        "required": ["number", "is", "same_as", "working", "sort", "control_made_it_so", "misleads"],
        "additionalProperties": False,
    }}},
    "required": ["settled"],
    "additionalProperties": False,
}  # fmt: skip


def answer(desk, args, folder):
    name, rest = args[0], args[1:]
    if name == "text":
        return numbered(desk.last["lines"])
    if name == "fresh":
        desk.fresh()
        return "(opened anew)"
    if name == "picture":
        return "saved " + ", ".join(p.name for p in desk.pictures(folder, "now"))
    if name in ("set", "press"):
        got = desk.do(int(rest[0].strip("[]")), " ".join(rest[1:]) if name == "set" else None, 1 if name == "set" or len(rest) < 2 else min(30, int(rest[1])))
        return "\n".join(got) or "(nothing on the page changed)"
    return "The commands are set, press, text, fresh and picture."


def numbered(lines):
    return "\n".join(f"{i}: {l}" for i, l in enumerate(lines, 1))


def session(which, code, prompt, schema, evidence):
    """One fresh agent with the page behind `./page`; what it answered, what it did and what it cost."""
    work, _ = places(which)
    page = json.loads((work / "pages" / f"{code}.json").read_text())
    request = SETS[which][0][code][1].rsplit("-", 1)[0]
    calls, done = queue.Queue(), {}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            args, reply = self.rfile.read(int(self.headers["Content-Length"])).decode().split("\0")[:-1], queue.Queue()
            calls.put((args, reply))
            data = reply.get().encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    evidence.mkdir(parents=True, exist_ok=True)
    used, desk = [], None
    try:
        with folder() as cwd:
            facts = material(request, cwd)
            shots = sorted((work / "pictures" / code).glob("page-*.jpg"))
            for shot in shots:
                shutil.copy(shot, cwd / shot.name)
            (cwd / "page").write_text(CLIENT.replace("{port}", str(server.server_port)))
            (cwd / "page").chmod(0o755)
            how = HOW.replace("{more}", f" to page-{len(shots)}.jpg" if len(shots) > 1 else "").replace("{files}", ", the files that came with it in files/" if (cwd / "files").is_dir() else "")
            for key, value in {"how": how, "rules": RULES, "request": (cwd / "request.md").read_text().strip(), "facts": facts, "text": numbered(page["lines"]), "settings": told(page["sweep"]) or "(there are no controls to set)"}.items():
                prompt = prompt.replace("{" + key + "}", value)
            if len(prompt.encode()) > 125_000:
                raise RuntimeError(f"the prompt is {len(prompt.encode())} bytes")

            def agent():
                try:
                    done["trace"] = run_agent(cwd, prompt, "--tools", "Bash,Read", "--json-schema", json.dumps(schema), out=evidence / "stream.jsonl", err=evidence / "err.txt",
                                              env={"CLAUDE_CODE_DISABLE_ARTIFACT": "1"}, model=MODEL, limit=25 * 60)  # fmt: skip
                except Exception as error:
                    done["error"] = repr(error)

            started = time.monotonic()
            worker = threading.Thread(target=agent, daemon=True)
            worker.start()
            while worker.is_alive():
                try:
                    args, reply = calls.get(timeout=0.3)
                except queue.Empty:
                    continue
                try:  # the browser opens when the checker first asks for it
                    if desk is None:
                        desk = desk_for(which, code)
                        desk.__enter__()
                    said = answer(desk, args, cwd)
                except Exception as error:
                    said = f"({str(error).splitlines()[0][:300]})"
                used.append(args)
                reply.put(said[:29000] + "\n")
            if "trace" not in done:
                raise RuntimeError(done.get("error", "no trace"))
    finally:
        server.shutdown()
        if desk is not None:
            desk.__exit__(None, None, None)
    result = trace_result(done["trace"]).get("structured_output")
    if result is None:
        raise RuntimeError("no structured answer")
    return result, {"dollars": trace_summary(done["trace"])["cost_usd"], "seconds": round(time.monotonic() - started), "used": used}


def first(which, job):
    code, checker = job
    work, _ = places(which)
    out = work / "first" / f"{code}-{checker}.json"
    if out.exists():
        return
    try:
        result, spent = session(which, code, FIRST, ANSWER, work / "evidence" / f"{code}-{checker}")
    except Exception as error:
        return print("FAILED", job, str(error)[-300:], flush=True)
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps({**result, **spent}, indent=1, ensure_ascii=False))
    print(code, checker, len(result["claims"]), "claims", len(result["false"]), "false", round(spent["dollars"], 3), spent["seconds"], "s", flush=True)


def third(which, code):
    work, _ = places(which)
    out = work / "third" / f"{code}.json"
    both = [work / "first" / f"{code}-{n}.json" for n in (1, 2)]
    if out.exists() or not all(p.exists() for p in both):
        return
    found = [f for p in both for f in json.loads(p.read_text())["false"]]
    found.sort(key=lambda f: f["words"].lower())  # so that the order doesn't say who found it
    out.parent.mkdir(exist_ok=True)
    if not found:
        out.write_text(json.dumps({"disputed": [], "settled": [], "dollars": 0}))
        return
    disputed = "\n\n".join(f"{i}. Words: {f['words']}\n   Setting: {f['setting'] or 'as the page opened'}\n   Said to be wrong because: {f['why']}" for i, f in enumerate(found, 1))
    try:
        result, spent = session(which, code, THIRD.replace("{disputed}", disputed), SETTLED, work / "evidence" / f"{code}-third")
    except Exception as error:
        return print("FAILED third", code, str(error)[-300:], flush=True)
    out.write_text(json.dumps({"disputed": found, **result, **spent}, indent=1, ensure_ascii=False))
    print(code, "third", len(found), "disputed", sum(s["is"] == "false" for s in result["settled"]), "false", round(spent["dollars"], 3), flush=True)


if __name__ == "__main__":
    ask = argparse.ArgumentParser()
    ask.add_argument("step", choices=["sweep", "first", "third"])
    ask.add_argument("codes", nargs="*")
    ask.add_argument("--set", default="today", dest="which")
    ask.add_argument("--workers", type=int, default=5)
    o = ask.parse_args()
    known, more = SETS[o.which]
    wanted = [c for c in known if not o.codes or c in o.codes]
    for sub in ("pages", "pictures", "first", "third", "evidence"):
        (places(o.which)[0] / sub).mkdir(parents=True, exist_ok=True)
    if o.step == "sweep":
        with ProcessPoolExecutor(o.workers) as pool:
            list(pool.map(one_sweep, [o.which] * len(wanted), wanted))
    else:
        todo = [j for j in order.jobs(known, order.SEED + more) if j[0] in wanted] if o.step == "first" else [c for c, n in order.jobs(known, order.SEED + more) if n == 1 and c in wanted]
        with ThreadPoolExecutor(o.workers) as pool:
            list(pool.map(lambda j: (first if o.step == "first" else third)(o.which, j), todo))
