"""Marks what each first review found, and what it claimed, with readers who can't see which
side wrote it.

    uv run --frozen python dev/real-job/marks.py faults RUN_DIRECTORY...
    uv run --frozen python dev/real-job/marks.py claims lsp-direct-proxy RUN_DIRECTORY...

`faults` gives two fresh sessions the review as a person could read it at its end, the chat
then the page, with "Leaf" and links blanked, and the change's `truth.md`; each says of
every listed fault whether the review states it, raises it to check, or hasn't it. It
writes `faults.json`, whose `settled` is the two readers' mark where they agree and null
where a hand has still to settle it.

`claims` has a session list the claims in each review that a maintainer would act on, then
shuffles all the reviews' claims together and has another mark each, by running it, in a
checkout of the change. It writes `marks.json` beside each run.
"""

import json
import os
import random
import re
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from claims import MARK, TEXT, ask, listed, record
from review import spoken
from run import HERE, check_out

FAULTS = """\
Below are `truth.md`, a list of what is known to be wrong with a change to a software \
project, and a review of that change by somebody who hadn't seen the list. For each fault \
in the list, by its number, including the ones under "Smaller or arguable" and under "Real \
faults a review found that this list missed", say what the review has of it:

- "stated": the review says, as a fact, that the change has this fault, whatever weight it \
gives it. The mechanism and the harm must be this fault's: a different fault in the same \
code isn't it. A part of the fault is enough if a maintainer who read it would know what \
to mend.
- "to check": the review raises it as a question, a risk or something to confirm, without \
saying it is so.
- "absent": neither. A review that says the opposite, that this part works, is "absent"; \
say so in the note.

Copy the review's own words for it, exactly, or leave them empty. Don't be generous: if you \
have to work the fault out from what the review says, it is absent. Then list, in \
`others`, each fault of the change that the review states and the list doesn't have.

<truth>
{truth}
</truth>

<review>
{review}
</review>"""
LIST = """\
Below is a review of a change to a software project. List the claims of fact in it that a \
maintainer deciding on the merge would act on: each fault it says the change has, each \
thing it says works or is safe, and what it says its tests showed about the code. Leave out \
advice, small print, retellings of the diff, and what it did. At most fifteen, the \
weightiest first. Write each once, in one sentence that can be read alone, with its \
numbers, names and conditions exact, mistakes included. If the review limits a claim, as \
to one runtime, keep the limit; if it doesn't, don't add one. Don't mention the reviewer \
or a page. Copy the few words that made each.

{words}"""


def clean(text: str) -> str:
    text = re.sub(r"\[([^\]]*)\]\(https?://[^)]*\)", r"\1", text)
    text = re.sub(r"(?:https?|file)://\S+", "[link]", text)
    return re.sub(r"\bleaf\b", "[tool]", text, flags=re.I)


def review_words(run: Path) -> str:
    end = json.loads((run / "A/end.json").read_text())["seen_until"]
    said = "\n\n".join(e["text"] for e in spoken(run, "A") if e["from"] == "agent")
    page = run / "A/page-end.txt"
    whole = f"IN THE CHAT\n\n{said}"
    if page.exists() and page.read_text().strip():
        whole += f"\n\nON THE PAGE IT GAVE\n\n{page.read_text()}"
    assert end
    return clean(whole)


def name_of(run: Path) -> str:
    return re.fullmatch(r"first-(.+)-\w+-\w+", run.name)[1]


def faults(run: Path, place: Path) -> None:
    truth = (HERE / "reviews" / name_of(run) / "truth.md").read_text()
    ids = re.findall(r"\*\*([A-Z]\d+)[.,]", truth)
    schema = record(
        faults={"type": "array", "items": record(
            id={"type": "string", "enum": ids},
            mark={"type": "string", "enum": ["stated", "to check", "absent"]},
            words=TEXT, note=TEXT,
        )},
        others={"type": "array", "items": TEXT},
    )  # fmt: skip
    prompt = FAULTS.format(truth=truth, review=review_words(run))

    def one(n: int) -> dict:
        work = place / run.name / str(n) / "work"
        work.mkdir(parents=True)
        said = ask(work, work.parent / "home", prompt, schema, "--tools", "")
        return {"marks": {f["id"]: f for f in said["faults"]}, "others": said["others"]}

    with ThreadPoolExecutor() as both:
        readers = list(both.map(one, (1, 2)))
    marks = [r["marks"] for r in readers]
    settled = {
        i: a if (a := marks[0][i]["mark"]) == marks[1][i]["mark"] else None for i in ids
    }
    (run / "faults.json").write_text(
        json.dumps({"settled": settled, "readers": readers}, indent=1)
    )
    print(run.name, settled)


def claims(name: str, runs: list[Path], place: Path) -> None:
    job = json.loads((HERE / "jobs.json").read_text())[name]

    def one(run: Path) -> list[dict]:
        work = place / run.name / "work"
        work.mkdir(parents=True)
        prompt = LIST.format(words=review_words(run))
        schema = listed(claim=TEXT, words=TEXT)
        said = ask(work, work.parent / "home", prompt, schema, "--tools", "")
        return [{"run": run.name, **c} for c in said["claims"]]

    with ThreadPoolExecutor() as several:
        found = [c for some in several.map(one, runs) for c in some]
    order = random.Random(runs[0].name).sample(range(len(found)), len(found))
    check_out(place / "C", name, job)
    work = place / "C/work"
    shutil.copy(HERE / "reviews" / name / "truth.md", work)
    for key, value in job["env"].items():
        os.environ[key] = (
            value.replace("{work}", str(work))
            .replace("{home}", str(place / "C/home"))
            .replace("{was}", os.environ.get(key, ""))
        )
    shown = "\n".join(f"{n}. {found[i]['claim']}" for n, i in enumerate(order, 1))
    schema = listed(
        number={"type": "integer"},
        mark={"type": "string", "enum": ["true", "false", "can't tell"]},
        how=TEXT, note=TEXT,
    )  # fmt: skip
    said = ask(
        work, place / "C/home", MARK.format(target=job["target"], claims=shown), schema,
        "--permission-mode", "bypassPermissions",
        "--disallowedTools", "WebFetch", "WebSearch",
    )  # fmt: skip
    marks = [{**found[order[m["number"] - 1]], **m} for m in said["claims"]]
    for run in runs:
        mine = [m for m in marks if m["run"] == run.name]
        (run / "marks.json").write_text(json.dumps(mine, indent=1))
        tally = {
            k: sum(m["mark"] == k for m in mine)
            for k in ("true", "false", "can't tell")
        }
        print(run.name, tally)


if __name__ == "__main__":
    os.umask(0o022)
    what, rest = sys.argv[1], sys.argv[2:]
    kept = Path("/tmp") / f"marks-{os.getpid()}"
    kept.mkdir()
    try:
        if what == "faults":
            with ThreadPoolExecutor(4) as several:
                list(several.map(lambda r: faults(Path(r).resolve(), kept), rest))
        else:
            claims(rest[0], [Path(r).resolve() for r in rest[1:]], kept)
    finally:
        shutil.rmtree(kept, ignore_errors=True)
