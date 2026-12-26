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
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from run import HERE, check_out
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
    return json.loads(said.stdout)["structured_output"]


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


def words_of(run: Path, label: str) -> str:
    """What one side put in front of the person, in the order it came."""
    end = max(use["until"] for use in lines(run / "used.jsonl"))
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
    jobs = json.loads((HERE / "jobs.json").read_text())
    name = next(each for each in jobs if run.name.startswith(f"{each}-"))
    job = jobs[name]
    sides = [label for label in "AB" if (run / label / "desk").exists()]
    place = Path("/tmp") / f"claims-{name}"
    place.mkdir()
    try:
        if what == "list":

            def one(label: str) -> list[dict]:
                work = place / label / "work"
                work.mkdir(parents=True)
                schema = listed(
                    claim=TEXT,
                    made={"type": "string", "enum": ["first review", "later"]},
                    words=TEXT,
                )
                prompt = LIST.format(words=words_of(run, label))
                said = ask(work, work.parent / "home", prompt, schema, "--tools", "")
                return [{"side": label, **each} for each in said["claims"]]

            with ThreadPoolExecutor() as both:
                claims = [each for some in both.map(one, sides) for each in some]
            (run / "claims.json").write_text(json.dumps(claims, indent=1))
            print({side: sum(c["side"] == side for c in claims) for side in sides})
            return
        claims = json.loads((run / "claims.json").read_text())
        order = random.Random(run.name).sample(range(len(claims)), len(claims))
        check_out(place / "C", name, job)
        work = place / "C/work"
        shutil.copy(HERE / "reviews" / name / "truth.md", work)
        (work / "mends").mkdir()
        for number, label in enumerate(
            random.Random(name).sample(sides, len(sides)), 1
        ):
            shutil.copy(run / label / "branch.diff", work / f"mends/{number}.diff")
        shown = "\n".join(
            f"{n}. {claims[each]['claim']}" for n, each in enumerate(order, 1)
        )
        for key, value in job["env"].items():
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
        prompt = MARK.format(target=job["target"], claims=shown)
        said = ask(
            work, place / "C/home", prompt, schema, "--permission-mode", "bypassPermissions",
            "--disallowedTools", "WebFetch", "WebSearch",
        )  # fmt: skip
        marks = [
            {**claims[order[each["number"] - 1]], **each} for each in said["claims"]
        ]
        (run / "marks.json").write_text(json.dumps(marks, indent=1))
        for side in sides:
            mine = [m["mark"] for m in marks if m["side"] == side]
            print(side, {mark: mine.count(mark) for mark in set(mine)})
    finally:
        shutil.rmtree(place, ignore_errors=True)


if __name__ == "__main__":
    os.umask(0o022)
    main()
