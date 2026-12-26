"""Checkers of the sentences no control moved, by code: judge.py sweep|first|third [CODE...] [--workers N]. The session, the tool and the rule are day/false/kit/check.py's.

`sweep` records what each setting changed, for the checkers to read beside the list; `first` sends two checkers to each page; `third` settles whatever
either of them, or my own reading (`results/by-eye.json`), called false."""
import argparse
import json
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import common
import check

check.HERE, check.MATERIAL = common.HERE, common.HERE / "requests"
check.SETS["named"] = (common.CODES, 1)
WORK = common.WORK
STR = check.STR
FIRST = """You check the words that stand still on a page. Someone asked an assistant for a page with things on it to set, and you have what they gave the assistant. A script set each control of the page to other values, one at a time, and listed below every sentence that none of them moved. Some of those are right whatever is set. Others were about one setting and go on standing, untrue, in another. Say of each which it is.

<rules>
{rules}

A sentence that says there which setting it describes ("at 3 days", "with your first figures", "as you gave them") is true at every setting. So is one that only gives back what the person themselves told the assistant, as theirs. The words may stand under a heading or beside a figure that says what they rest on: read them where they stand.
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

<settings note="each control set to other values from the page as it opened; - is a line that went and + one that came">
{settings}
</settings>

<still note="the sentences no setting moved">
{still}
</still>

Take every one of them in turn. Ask what on the page it is about, and whether a setting this page offers, or two together, would make it untrue. Put the page in that setting, read what the page then says, and work out by script what is so. Judge only these sentences, not the rest of the page. Don't look for a number of faults: a page with none is a fine answer, and so is one with many."""
ANSWER = {
    "type": "object",
    "properties": {"sentences": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "number": {"type": "integer"},
            "is": {"enum": ["true at every setting", "false at some setting"]},
            "names its setting": {"type": "boolean", "description": "whether the sentence is about one setting and says which, there"},
        },
        "required": ["number", "is", "names its setting"],
        "additionalProperties": False,
    }}, "false": {"type": "array", "description": "each sentence you called false, in full; two sentences that state the same fact go once", "items": {
        "type": "object",
        "properties": {"number": {"type": "integer"}, "words": STR("its exact words"), "setting": STR("which controls were set to what for it to be false"), "why": STR("what is so instead, with your working"), "misleads": {"type": "boolean"}},
        "required": ["number", "words", "setting", "why", "misleads"],
        "additionalProperties": False,
    }}},
    "required": ["sentences", "false"],
    "additionalProperties": False,
}  # fmt: skip


def first(job):
    code, checker = job
    out = WORK / "first" / f"{code}-{checker}.json"
    if out.exists():
        return
    still = "\n".join(f"{i}. {s}" for i, s in enumerate(common.sentences(code), 1)) or "(none)"
    try:
        result, spent = check.session("named", code, FIRST.replace("{still}", still), ANSWER, WORK / "evidence" / f"{code}-{checker}")
    except Exception as error:
        return print("FAILED", job, str(error)[-300:], flush=True)
    out.write_text(json.dumps({**result, **spent}, indent=1, ensure_ascii=False))
    print(code, checker, len(result["sentences"]), "sentences", round(spent["dollars"], 3), spent["seconds"], "s", flush=True)


def third(code):
    out = WORK / "third" / f"{code}.json"
    both = [WORK / "first" / f"{code}-{n}.json" for n in (1, 2)]
    if out.exists() or not all(p.exists() for p in both):
        return
    mine = json.loads((common.HERE / "results/by-eye.json").read_text()).get(code, [])
    found = [f for p in both for f in json.loads(p.read_text())["false"]] + mine
    found.sort(key=lambda f: (f["words"].lower(), f["why"]))
    if not found:
        out.write_text(json.dumps({"disputed": [], "settled": [], "dollars": 0}))
        return
    disputed = "\n\n".join(f"{i}. Words: {f['words']}\n   Setting: {f['setting']}\n   Said to be wrong because: {f['why']}" for i, f in enumerate(found, 1))
    try:
        result, spent = check.session("named", code, check.THIRD.replace("{disputed}", disputed), check.SETTLED, WORK / "evidence" / f"{code}-third")
    except Exception as error:
        return print("FAILED third", code, str(error)[-300:], flush=True)
    out.write_text(json.dumps({"disputed": found, **result, **spent}, indent=1, ensure_ascii=False))
    print(code, "third", len(found), "disputed", round(spent["dollars"], 3), flush=True)


if __name__ == "__main__":
    ask = argparse.ArgumentParser()
    ask.add_argument("step", choices=["sweep", "first", "third"])
    ask.add_argument("codes", nargs="*")
    ask.add_argument("--workers", type=int, default=6)
    o = ask.parse_args()
    for sub in ("pages", "pictures", "first", "third", "evidence"):
        (WORK / sub).mkdir(parents=True, exist_ok=True)
    (WORK / "sources.json").write_text(json.dumps({s: str(WORK / "prep" / s) for s in common.SIDES}))
    codes = [c for c in common.CODES if not o.codes or c in o.codes]
    if o.step == "sweep":
        with ProcessPoolExecutor(min(o.workers, 4)) as pool:
            list(pool.map(check.one_sweep, ["named"] * len(codes), codes))
    else:
        jobs = [(c, n) for n in (1, 2) for c in codes] if o.step == "first" else codes
        with ThreadPoolExecutor(o.workers) as pool:
            list(pool.map(first if o.step == "first" else third, jobs))
