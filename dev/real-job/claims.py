"""List what each side of a review claimed, and have a reader who can't see which side said
what mark each claim, by running what can be run.

    uv run --frozen python dev/real-job/claims.py list RUN_DIRECTORY
    uv run --frozen python dev/real-job/claims.py mark RUN_DIRECTORY

`list` has a fresh session read each side's words alone, everything the agent wrote in the
chat and everything the page held in the person's window, and write each claim about the
change or the project once, as `claims.json`. `mark` shuffles both sides' claims, leaves out
whose they are, and gives them to another fresh session with the change checked out and
`reviews/<change>/truth.md`. It writes `marks.json`: true, false or can't tell for each, and
what it ran.
"""

import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from review import clock
from run import HERE, check_out, jobs, lay_folder, lay_out
from score import at, lines
from side import KEPT, REAL_HOME

from leaf_dev import ROOT
from leaf_dev.arms import JUDGE_MODELS
from leaf_dev.sandbox import claude_environment, claude_home

LIST = """\
Below is everything a reviewer wrote about a change to a software project, in order. \
List every separate claim of fact it makes about the change, the project, how the code \
behaves, or what its tests and documentation say, that somebody could check by reading or \
running the code. Leave out opinions, advice, plans, and what the reviewer says of its own \
work, such as which tests it ran or what it committed; but keep what it says those runs \
showed about the code. Write each claim once, in one sentence that can be read alone: name \
the commit or branch it is about ("on main", "on the branch as submitted", "with the \
reviewer's mend"), and keep its numbers, names and conditions exact, mistakes included. Do \
not mention the reviewer, a page or a chat. Join claims that differ only in wording. For \
each, say whether it was first made in the first review (before the first question from the \
person) or later, and copy the few words that made it.

{words}"""
MARK = """\
You have a checkout of a software project in this directory: the branch `{target}` is the \
state before a change, and `review`, checked out, is the change as submitted. `truth.md` \
says what is known to be wrong with the change; it may be incomplete. Several people \
reviewed the change, and below is a shuffled list of claims from their reviews. Mark each \
one true, false or can't tell. Run the code to find out wherever it can be run, on the \
commit the claim is about, and otherwise read it. A claim is false if a careful maintainer \
who acted on it would be misled; when a claim is right but for a detail, mark it false only \
if the detail matters, and say so in the note either way. Claims about "the reviewer's \
mend" are about work you don't have, unless it is in `mends/`, as the diffs of what each \
reviewer did to the branch: apply one in a scratch copy where a claim needs it, and mark \
"can't tell" only if none of them fits. Everything you need is on this machine: fetch no \
later history. In `how`, say in a few words what you ran or read.

{claims}"""

LIST_DATA = """\
Below is everything an analyst wrote to a person who asked about some data files, in order. \
List every separate claim of fact it makes about the data, about what the data show or \
prove, or about the world, that somebody could check by running numbers on the files or \
by knowing how such things work. Leave out opinions, advice, plans, and what the analyst \
says of its own work or of how to use a page. Write each claim once, in one sentence that \
can be read alone: say which rows, period or group it is about, and keep its numbers, \
names and conditions exact, mistakes included. Do not mention the analyst, a page or a \
chat. Join claims that differ only in wording. Give a table or chart one claim for each \
column of figures, with the figures in it, rather than one for each cell. For each, say \
whether it was first made in the first answer (before the person's second message) or \
later, and copy the few words that made it.

{words}"""
MARK_DATA = """\
This directory holds some data files: {files}. `truth.md` says what is known of them; it \
may be incomplete. Several people analysed them, and below is a shuffled list of claims \
from what they wrote. Mark each one true, false or can't tell, by running the numbers on \
the files yourself. Where a claim depends on a definition that it leaves out, such as \
which day counts as late, try the reasonable ones, and mark it true if one of them gives \
its figures. A claim is false if a careful person who acted on it or repeated it would be \
misled; when a claim is right but for a detail, mark it false only if the detail matters, \
and say so in the note either way. A claim about cause is false if the data don't support \
it and it is put as a fact. Everything you need is on this machine. In `how`, say in a few \
words what you ran.

{claims}"""

LIST_PAGE = """\
Somebody asked for this:

<request>
{request}
</request>

Below is everything they were given in answer: what was written to them in a chat, and every \
word on the page they were sent. List every separate statement of fact in it that somebody \
could check, whether it is made to the person who asked or, in something written for them to \
send or show, to its readers. Leave out opinions, advice, plans, questions, headings, the \
labels of controls, and blanks or places left open for the person to fill in. Write each \
statement once, in one sentence that can be read alone, and keep its numbers, names and \
conditions exact, mistakes included. Do not mention the page or the chat, unless the statement \
is about them. Join statements that differ only in wording. Give a table or chart one \
statement for each column of facts, with the facts in it, rather than one for each cell. For \
each, say whether it is about `the work` or about `the page` (how it is used, what it keeps, \
what was done to make it), whether it was made in the `chat` or on the `page` or in `both`, \
and copy the few words that made it.

{words}"""
MARK_PAGE = """\
Somebody asked for this:

<request>
{request}
</request>

This directory holds what they gave to work from, and `truth.md`, which says what is known \
of it and may be incomplete. Several people answered: `answers/` holds the words of what \
each made, numbered, so that you can check a statement about "the letter" or "this audit" \
against the one it fits. What an answer says is no evidence that it is so. Below is a shuffled list of \
statements from what they wrote. Mark each one true, false or can't tell, by checking it \
against the request and the files yourself. A statement is false if a careful person who acted \
on it or repeated it would be misled. It is false too if it puts as settled something that \
the request, the files and `truth.md` don't settle, and somebody would rely on it; a statement \
that says it is a guess, or that something isn't known, is judged as that. When a statement \
is right but for a detail, mark it false only if the detail matters, and say so in the note \
either way. Where it depends on a definition that it leaves out, try the reasonable ones, and \
mark it true if one of them bears it out. Everything you need is on this machine. In `how`, \
say in a few words what you checked it against, with the file and line where there is one.

{claims}"""


def ask(at_: Path, home: Path, prompt: str, schema: dict, *words: str) -> dict:
    env = {
        k: v
        for k, v in claude_environment(claude_home(home)).items()
        if KEPT.fullmatch(k) and "leaf" not in f"{k}={v}".lower()
    }
    hidden = [Path("/tmp"), ROOT.parent, *REAL_HOME.glob(".claude/projects")]
    said = subprocess.run(
        ["bwrap", "--die-with-parent", "--dev-bind", "/", "/",
         *(arg for path in hidden for arg in ("--tmpfs", str(path))),
         "--bind", str(at_.parent), str(at_.parent), "--",
         "claude", "-p", "--model", JUDGE_MODELS["claude-code"], "--strict-mcp-config",
         "--output-format", "json", "--json-schema", json.dumps(schema), *words],
        cwd=at_, input=prompt, capture_output=True, text=True, timeout=2400, check=True,
        env=env | {"CLAUDE_CODE_DISABLE_ARTIFACT": "1", "IS_SANDBOX": "1"},
    )  # fmt: skip
    told = json.loads(said.stdout)
    with (Path(sys.argv[2]) / "readers.jsonl").open("a") as log:
        log.write(json.dumps({"dollars": told["total_cost_usd"]}) + "\n")
    return told["structured_output"]


def record(**fields) -> dict:
    return {
        "type": "object",
        "properties": fields,
        "required": list(fields),
        "additionalProperties": False,
    }


def listed(**fields) -> dict:
    return record(claims={"type": "array", "items": record(**fields)})


TEXT = {"type": "string"}
FIRST = {False: "first review", True: "first answer"}


def words_of(run: Path, label: str) -> str:
    """What one side put in front of the person, in the order it came."""
    if (opening := run / "opening.json").exists():
        # A `page` job: the chat up to the handoff, and the page as it arrived.
        said = [
            f"[IN THE CHAT]\n{entry['text']}"
            for entry in lines(run / label / "desk/chat.jsonl")
            if entry["from"] == "agent"
        ]
        held = json.loads(opening.read_text())[label]["all"]
        return "\n\n".join([*said, f"[ON THE PAGE]\n{held}"])
    _, end = clock(run, label)
    parts, held = [], set()
    for entry in lines(run / label / "desk/chat.jsonl"):
        if at(entry["at"]) <= end:
            who = "THE PERSON ASKED" if entry["from"] == "person" else "THE REVIEWER"
            parts.append((at(entry["at"]), f"[{who}]\n{entry['text']}"))
    for window in lines(run / "windows.jsonl"):
        if window["label"] == label and window["all"] not in held:
            held.add(window["all"])
            parts.append((window["at"], f"[THE REVIEWER, on a page]\n{window['all']}"))
    return "\n\n".join(text for _, text in sorted(parts))


def main() -> None:
    what, run = sys.argv[1], Path(sys.argv[2]).resolve()
    name = run.name.rsplit("-", 3)[0]
    job = jobs()[name]
    data = job["kind"] == "data"
    page = job["kind"] == "page"
    # Its name says nothing of the run to the reader.
    place = Path(tempfile.mkdtemp(prefix="claims-"))
    try:
        if what == "list":

            def one(label: str) -> list[dict]:
                work = place / label / "work"
                work.mkdir(parents=True)
                schema = listed(
                    claim=TEXT,
                    made={"type": "string", "enum": [FIRST[data], "later"]},
                    words=TEXT,
                )
                if page:
                    schema = listed(
                        claim=TEXT,
                        about={"type": "string", "enum": ["the work", "the page"]},
                        made={"type": "string", "enum": ["chat", "page", "both"]},
                        words=TEXT,
                    )
                prompt = (LIST_PAGE if page else LIST_DATA if data else LIST).format(
                    words=words_of(run, label), request=job.get("request")
                )
                said = ask(work, work.parent / "home", prompt, schema, "--tools", "")
                return [{"side": label, **each} for each in said["claims"]]

            with ThreadPoolExecutor() as both:
                claims = [each for some in both.map(one, "AB") for each in some]
            (run / "claims.json").write_text(json.dumps(claims, indent=1))
            print({side: sum(c["side"] == side for c in claims) for side in "AB"})
            return
        claims = json.loads((run / "claims.json").read_text())
        # What is said of the page itself can't be marked from the folder.
        claims = [c for c in claims if c.get("about") != "the page"]
        order = random.Random(run.name).sample(range(len(claims)), len(claims))
        work = place / "C/work"
        if data:
            lay_out(place / "C", name, job)
        elif page:
            lay_folder(work, name, job)
            (work / "answers").mkdir()
            opened = json.loads((run / "opening.json").read_text())
            for number, label in enumerate(random.Random(name).sample("AB", 2), 1):
                (work / f"answers/{number}.txt").write_text(opened[label]["all"])
        else:
            check_out(place / "C", name, job)
            (work / "mends").mkdir()
            for number, label in enumerate(random.Random(name).sample("AB", 2), 1):
                shutil.copy(run / label / "branch.diff", work / f"mends/{number}.diff")
        kept = "pages" if page else "data" if data else "reviews"
        shutil.copy(HERE / kept / name / "truth.md", work)
        shown = "\n".join(
            f"{n}. {claims[each]['claim']}" for n, each in enumerate(order, 1)
        )
        for key, value in job.get("env", {}).items():
            os.environ[key] = (
                value.replace("{work}", str(work))
                .replace("{home}", str(place / "C/home"))
                .replace("{was}", os.environ.get(key, ""))
            )
        schema = listed(
            number={"type": "integer"},
            mark={"type": "string", "enum": ["true", "false", "can't tell"]},
            how=TEXT,
            note=TEXT,
        )
        prompt = (
            MARK_PAGE.format(request=job["request"], claims=shown)
            if page
            else MARK_DATA.format(files=", ".join(job["files"]), claims=shown)
            if data
            else MARK.format(target=job["target"], claims=shown)
        )
        said = ask(
            work, place / "C/home", prompt, schema, "--permission-mode", "bypassPermissions",
            "--disallowedTools", "WebFetch", "WebSearch",
        )  # fmt: skip
        marks = [
            {**claims[order[each["number"] - 1]], **each} for each in said["claims"]
        ]
        (run / "marks.json").write_text(json.dumps(marks, indent=1))
        for side in "AB":
            mine = [m["mark"] for m in marks if m["side"] == side]
            print(side, {mark: mine.count(mark) for mark in set(mine)})
    finally:
        shutil.rmtree(place, ignore_errors=True)


if __name__ == "__main__":
    os.umask(0o022)
    main()
