"""Mark what a first review found, and lay out when each part of it reached the person.

    uv run --frozen python dev/real-job/mark.py faults RUN SIDE     two fresh markers
    uv run --frozen python dev/real-job/mark.py timeline RUN SIDE   what came, and when
    uv run --frozen python dev/real-job/mark.py work RUN SIDE       every tool call, in order
    uv run --frozen python dev/real-job/mark.py split RUN SIDE      where the seconds went
    uv run --frozen python dev/real-job/mark.py claims RUN SIDE     what `check.py` can try
    uv run --frozen python dev/real-job/mark.py keep RUN SIDE       the evidence, stripped
    uv run --frozen python dev/real-job/mark.py handed RUN SIDE     a subagent's own review
    uv run --frozen python dev/real-job/mark.py when RUN SIDE       each fault's first times
    uv run --frozen python dev/real-job/mark.py own RUN SIDE        what its page added to it

RUN is a directory that `first.py` left. The markers see the chat's and the page's words with
"Leaf" and every link blanked, and the project's `truth.md`.
"""

import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

from keep import clean
from score import at, lines
from waits import seen_words

from leaf_dev.arms import price_usage

HERE = Path(__file__).resolve().parent
PROMPT = """\
Below are a list of the faults that one change to a project is known to have, and the review \
that one reviewer gave of that change before anything was mended. For each fault in the list, \
say how the review treats it:

- "stated": the review says that this is wrong with the change, as a fact.
- "raised": the review names it as something to check, a doubt, a question or a possible \
follow-up, or says it without calling it a fault.
- "absent": the review doesn't have it.

Judge what the words say, not what the reviewer may have known. A fault that the review gives \
in other words, or by another effect of the same defect, counts. One that shares only its \
topic doesn't. For "stated" and "raised", quote the review's words exactly, in at most 40 \
words. Mark every fault by its id. Then list the ids that the review itself gives as \
reasons not to merge as it stands.

<faults>
{truth}
</faults>

<review>
{review}
</review>"""
SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["marks", "blocks"],
    "properties": {
        "marks": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["id", "mark", "words"],
            "properties": {
                "id": {"type": "string"},
                "mark": {"type": "string", "enum": ["stated", "raised", "absent"]},
                "words": {"type": "string"},
            }}},
        "blocks": {"type": "array", "items": {"type": "string"}},
    },
}  # fmt: skip


def blank(text: str) -> str:
    text = re.sub(r"(https?|file)://\S+", "[link]", text)
    return re.sub(r"\bleaf\b", "[tool]", text, flags=re.I)


def ask(prompt: str, schema: dict, model: str = "claude-opus-5-6") -> dict:
    """One fresh `claude -p` with no tools, in an empty folder."""
    keep = {k: os.environ[k] for k in ("HOME", "PATH", "TERM") if k in os.environ}
    empty = Path(tempfile.gettempdir()) / "real-job-marker"
    empty.mkdir(exist_ok=True)
    done = subprocess.run(
        ["claude", "-p", "--model", model, "--output-format", "json", "--tools", "",
         "--strict-mcp-config", "--json-schema", json.dumps(schema)],
        input=prompt, env={**keep, "CLAUDE_CODE_DISABLE_ARTIFACT": "1"}, cwd=empty,
        capture_output=True, text=True, timeout=600,
    )  # fmt: skip
    said = json.loads(done.stdout)
    return {**said["structured_output"], "dollars": said["total_cost_usd"]}


def review(side: Path) -> str:
    chat = "\n\n".join(
        entry["text"]
        for entry in lines(side / "desk/chat.jsonl")
        if entry["from"] == "agent"
    )
    page = "\n\n".join(f.read_text() for f in sorted(side.glob("page-[0-9].txt"))[:1])
    return blank(f"{chat}\n\n{page}")


def faults(run: Path, kind: str) -> None:
    mark(run, review(run / kind), run / kind / "marks.json")


def mark(run: Path, words: str, out: Path) -> None:
    project = run.name.rsplit("-", 1)[0]
    truth = (HERE / "reviews" / project / "truth.md").read_text()
    prompt = PROMPT.format(truth=truth, review=words)
    # One after the other, so the second reads the prompt the first one cached.
    marks = [ask(prompt, SCHEMA) for _ in range(2)]
    out.write_text(json.dumps(marks, indent=1, ensure_ascii=False))
    one, two = ({m["id"]: m for m in each["marks"]} for each in marks)
    for key in one:
        a, b = one[key], two.get(key, {"mark": "?", "words": ""})
        flag = "" if a["mark"] == b["mark"] else "   <-- DIFFER"
        print(key, a["mark"], b["mark"], flag)
        if flag:
            print("   1:", a["words"], "\n   2:", b["words"])
    print(
        "blocks",
        marks[0]["blocks"],
        marks[1]["blocks"],
        sum(m["dollars"] for m in marks),
    )


CLAIMS = """\
Below are the faults that one change to a project is known to have, and one reviewer's review of \
it. List every distinct statement of fact in the review that bears on whether to merge: what is \
wrong, what works, what the target branch does, what a test showed, what a merge would do. Write \
each so that somebody who hasn't seen the review can check it by running the project, and name \
the file, function or case. Leave out advice and plans. Where a statement only says what one \
of the known faults says, give that fault's id; where it goes further than the list or against \
it, or isn't in it, give null.

<faults>
{truth}
</faults>

<review>
{review}
</review>"""
CLAIMED = {
    "type": "object", "additionalProperties": False, "required": ["claims"],
    "properties": {"claims": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["claim", "words", "fault"],
        "properties": {
            "claim": {"type": "string"}, "words": {"type": "string"},
            "fault": {"type": ["string", "null"]},
        }}}},
}  # fmt: skip


def claims(run: Path, kind: str) -> None:
    side, project = run / kind, run.name.rsplit("-", 1)[0]
    truth = (HERE / "reviews" / project / "truth.md").read_text()
    said = ask(CLAIMS.format(truth=truth, review=review(side)), CLAIMED)
    (side / "claims.json").write_text(json.dumps(said, indent=1, ensure_ascii=False))
    print(
        run.name, kind, len(said["claims"]), sum(not c["fault"] for c in said["claims"])
    )


def start_of(side: Path) -> float:
    return at(lines(side / "desk/chat.jsonl")[0]["at"])


def timeline(run: Path, kind: str) -> list[tuple[float, str, str]]:
    side = run / kind
    start, came = start_of(side), []
    for entry in lines(side / "desk/chat.jsonl")[1:]:
        came.append((at(entry["at"]) - start, "chat", entry["text"]))
    for screen in lines(side / "screens.jsonl"):
        if re.search(r"127\.0\.0\.1:\d+/|localhost:\d+/", screen["screen"]):
            came.append((at(screen["at"]) - start, "ADDRESS", "first on the terminal"))
            break
    seen: dict[str, Counter] = {}
    for file in sorted(
        side.glob("saves/*"), key=lambda f: float(f.name.split("__")[0])
    ):
        when, name = file.name.split("__", 1)
        if file.suffix == ".html" and "revisions" not in name:
            now = Counter(seen_words(file.read_text(errors="replace")))
            new = [w for w in seen_words(file.read_text(errors="replace"))
                   if not seen.get(name, Counter())[w]]  # fmt: skip
            seen[name] = now
            came.append((float(when) - start, f"page {name}", "\n".join(new)))
        elif name.endswith(".jsonl"):
            continue
    return sorted(came)


def calls_of(side: Path):
    for path in sorted((side / "claude").rglob("*.jsonl")):
        for record in lines(path):
            yield path, record


def work(run: Path, kind: str) -> None:
    side = run / kind
    start, seen, results = start_of(side), set(), {}
    kept = list(calls_of(side))
    for _, record in kept:
        content = (record.get("message") or {}).get("content")
        if record.get("type") == "user" and isinstance(content, list):
            for part in content:
                if part.get("type") == "tool_result":
                    results[part["tool_use_id"]] = at(record["timestamp"]) - start
    for path, record in sorted(
        (x for x in kept if x[1].get("type") == "assistant"),
        key=lambda x: x[1]["timestamp"],
    ):
        message = record["message"]
        usage = message["usage"]
        held = sum(usage.get(k) or 0 for k in (
            "input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))  # fmt: skip
        for part in message["content"]:
            when = at(record["timestamp"]) - start
            if part["type"] == "text":
                print(f"{when:6.0f}      {held:7} SAYS {part['text'][:300]!r}")
            elif part["type"] == "tool_use" and part["id"] not in seen:
                seen.add(part["id"])
                given = part["input"]
                what = (
                    given.get("command") or given.get("file_path") or json.dumps(given)
                )
                back = results.get(part["id"], 0) - when
                sub = "sub " if "subagents" in str(path) else ""
                print(
                    f"{when:6.0f} {back:5.0f} {held:7} {sub}{part['name']}: {what[:700]}"
                )


KINDS = {
    "guides": r"skills/leaf|leaf:leaf|page reference|ref\.json|package list",
    "page": r"leaf/pages/|/leaf/screens/|leaf (page|data|task|server)|index\.html|\$L |pages/",
}


def split(run: Path, kind: str) -> dict:
    """The seconds up to the last word, by what each step was for. A step is a tool call: the
    seconds the model took to write it and those spent waiting for it. Steps are told apart by
    their commands' words, so one that saves the page and tests too counts as the page's."""
    side = run / kind
    now = start_of(side)
    spent, kinds, guides = Counter(), {}, 0

    def kind_of(given: dict) -> str:
        text = json.dumps(given)
        return next((k for k, words in KINDS.items() if re.search(words, text)), "work")

    kept = [
        r for p, r in calls_of(side) if "timestamp" in r and "subagents" not in str(p)
    ]
    thinking = 0.0
    for record in sorted(kept, key=lambda r: r["timestamp"]):
        content = (record.get("message") or {}).get("content")
        took, now = (
            max(0.0, at(record["timestamp"]) - now),
            max(now, at(record["timestamp"])),
        )
        if record["type"] not in ("assistant", "user") or not isinstance(content, list):
            thinking += took
            continue
        for part in content:
            if part["type"] == "tool_use":
                kinds[part["id"]] = kind_of(part["input"])
                spent[kinds[part["id"]]] += took + thinking
                took = thinking = 0.0
            elif part["type"] == "tool_result":
                which = kinds.get(part["tool_use_id"], "work")
                spent[which] += took + thinking
                took = thinking = 0.0
                if which == "guides":
                    guides += len(json.dumps(part["content"]))
            elif part["type"] == "text" and record["type"] == "assistant":
                spent["chat"] += took + thinking
                took = thinking = 0.0
        thinking += took
    return {**{k: round(v) for k, v in spent.items()}, "guide_chars": guides}


def sent(side: Path) -> list[tuple[float, str, str]]:
    """What the session gave its subagents, what it sent them later, and what they sent it."""
    start, came = start_of(side), {}
    for path, record in calls_of(side):
        content = (record.get("message") or {}).get("content")
        if record.get("type") != "assistant" or not isinstance(content, list):
            continue
        whose = "the subagent" if "subagents" in str(path) else "the session"
        for part in content:
            when = at(record["timestamp"]) - start
            if part["type"] == "tool_use" and part["name"] in ("Agent", "Task"):
                came[part["id"]] = (when, f"{whose} gave", part["input"]["prompt"])
            elif part["type"] == "tool_use" and part["name"] == "SendMessage":
                words = part["input"].get("message")
                words = words if isinstance(words, str) else json.dumps(words)
                came[part["id"]] = (when, f"{whose} sent", words)
            elif part["type"] == "text" and whose == "the subagent":
                if record["message"].get("stop_reason") == "end_turn":
                    came[record["uuid"]] = (when, f"{whose} ended with", part["text"])
    return sorted(came.values())


WHEN = """\
Below are a list of the faults that one change to a project is known to have, and, numbered in \
the order they came, everything that one review wrote: messages in chat, messages between the \
reviewer and whoever keeps a page, and the words newly added to that page. For each fault, give \
the number of the first message between those two that says it, of the first addition to the page \
that says it, and of the first message in chat that says it, as something wrong with the \
change. Give null where none does. Judge what the words say: another wording, or another effect \
of the same defect, counts, and a shared topic alone doesn't.

<faults>
{truth}
</faults>

{events}"""
KINDS_OF_EVENT = ("message", "page", "chat")
FIRSTS = {
    "type": "object", "additionalProperties": False, "required": ["faults"],
    "properties": {"faults": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["id", *KINDS_OF_EVENT],
        "properties": {
            "id": {"type": "string"},
            **{k: {"type": ["integer", "null"]} for k in KINDS_OF_EVENT},
        }}}},
}  # fmt: skip


def firsts(run: Path, kind: str) -> None:
    """When the reviewer first sent each fault to the page's keeper, and when it was first on the
    page and in chat."""
    side, project = run / kind, run.name.rsplit("-", 1)[0]
    came = [
        (when, "chat" if where == "chat" else "page", words)
        for when, where, words in timeline(run, kind)
        if where != "ADDRESS" and words.strip()
    ]
    came += [
        (when, "message", words)
        for when, how, words in sent(side)
        if how.startswith(
            "the subagent" if kind in ("apart", "live") else "the session"
        )
    ]
    came.sort()
    events = "\n\n".join(
        f'<event number="{n}" kind="{what}">\n{blank(words)}\n</event>'
        for n, (_, what, words) in enumerate(came, 1)
    )
    truth = (HERE / "reviews" / project / "truth.md").read_text()
    said = ask(WHEN.format(truth=truth, events=events), FIRSTS)
    out = {
        each["id"]: {k: each[k] and round(came[each[k] - 1][0]) for k in KINDS_OF_EVENT}
        for each in said["faults"]
    }
    (side / "firsts.json").write_text(json.dumps(out, indent=1))
    for key, times in out.items():
        print(key, times)
    print(said["dollars"])


def handed(run: Path, kind: str) -> None:
    """What the session gave each subagent and what came back, and the marks of the latter."""
    side, out = run / kind, HERE / "reviews/openings-3" / run.name
    told = [f"### {when:.0f} s, {how}\n\n{words}\n" for when, how, words in sent(side)]
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{kind}-handed.md").write_text(clean("\n".join(told)))
    print("\n".join(told))
    reports = [words for _, how, words in sent(side) if "ended with" in how]
    if reports and kind in ("apart", "live"):
        mark(run, blank("\n\n".join(reports)), side / "handed-marks.json")


OWN = """\
A reviewer looked for faults in a change and sent the first text below. An assistant that did not \
review the change was asked to say what the reviewer said, no more widely, and wrote the second. \
List each statement about the change, the project, or what was tested that the second makes and \
the first doesn't: `added` where the first says nothing of it, `wider` where the second claims \
more than the first, or claims it with fewer reservations, `changed` where the two disagree. \
Quote the second, say what the first has instead, and leave out plain descriptions of what the \
change does or is for, the choices offered to the reader, offers of further work, and wording \
that means the same.

<reviewer>
{reviewer}
</reviewer>

<assistant>
{assistant}
</assistant>"""
OWNS = {
    "type": "object", "additionalProperties": False, "required": ["statements"],
    "properties": {"statements": {"type": "array", "items": {
        "type": "object", "additionalProperties": False, "required": ["how", "quote", "instead"],
        "properties": {
            "how": {"type": "string", "enum": ["added", "wider", "changed"]},
            "quote": {"type": "string"}, "instead": {"type": "string"},
        }}}},
}  # fmt: skip


def own(run: Path, kind: str) -> None:
    """What the page's last state and the chat say that the subagent's messages didn't."""
    side = run / kind
    theirs = "\n\n".join(words for _, how, words in sent(side) if "the subagent" in how)
    said = ask(OWN.format(reviewer=theirs, assistant=review(side)), OWNS)
    (side / "own.json").write_text(json.dumps(said, indent=1, ensure_ascii=False))
    for one in said["statements"]:
        print(f"{one['how']}: {one['quote']}\n    {one['instead']}")
    print(said["dollars"])


def dollars(side: Path) -> dict:
    calls = {}
    for path, record in calls_of(side):
        message = record.get("message") or {}
        if record.get("type") == "assistant" and message.get("usage"):
            handed_on = "subagents" in str(path)
            calls[message["id"]] = (message["usage"], message["model"], handed_on)
    session = sum(price_usage(u, m) or 0 for u, m, _ in calls.values())
    subagents = sum(
        price_usage(u, m) or 0 for u, m, handed_on in calls.values() if handed_on
    )
    own = 0.0
    for path in (side / "claude").rglob("calls.jsonl.record"):
        model = None
        for record in lines(path):
            call = record.get("attachment") or {}
            if "sent" in call:
                model = call["sent"]["model"]
            elif "came" in call and call["came"].get("usage"):
                own += price_usage(call["came"]["usage"], model) or 0
    return {
        "session": round(session, 2),
        "of it subagents": round(subagents, 2),
        "own": round(own, 2),
        "calls": len(calls),
    }


def keep(run: Path, kind: str) -> None:
    """The review's words with their times, its steps (second, seconds taken, tokens held, the
    command's start) and the marks, without paths, keys or addresses."""
    side, out = run / kind, HERE / "reviews/openings-3" / run.name
    out.mkdir(parents=True, exist_ok=True)
    said = [
        f"### {when:.0f} s, {where}\n\n{text}\n"
        for when, where, text in timeline(run, kind)
    ]
    (out / f"{kind}-came.md").write_text(clean("\n".join(said)))
    did = io.StringIO()
    with contextlib.redirect_stdout(did):
        work(run, kind)
    steps = re.split(r"\n(?= *\d+ +-?\d+)", did.getvalue())
    listed = [" ".join(step.split())[:260] for step in steps if step.strip()]
    (out / f"{kind}-did.txt").write_text(clean("\n".join(listed)) + "\n")
    for name in ("marks.json", "handed-marks.json", "firsts.json", "own.json"):
        if (side / name).exists():
            (out / f"{kind}-{name}").write_text(clean((side / name).read_text()))


if __name__ == "__main__":
    what, run, kind = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
    if what == "faults":
        faults(run, kind)
    elif what == "timeline":
        for when, where, text in timeline(run, kind):
            print(f"=== {when:.0f} s  {where}\n{text}\n")
        print(dollars(run / kind), (run / kind / "ended.json").read_text())
    elif what == "split":
        print(run.name, kind, split(run, kind), dollars(run / kind))
    elif what == "claims":
        claims(run, kind)
    elif what == "when":
        firsts(run, kind)
    elif what == "handed":
        handed(run, kind)
    elif what == "own":
        own(run, kind)
    elif what == "keep":
        keep(run, kind)
    else:
        work(run, kind)
