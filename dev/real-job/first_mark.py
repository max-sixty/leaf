"""Mark the first reviews of a `first.py` round with sessions that can't see whose they are.

    uv run --frozen python dev/real-job/first_mark.py faults ROUND_DIRECTORY
    uv run --frozen python dev/real-job/first_mark.py claims ROUND_DIRECTORY

`faults` gives two fresh sessions each side's whole review and `truth.md`, and writes what
each said of every known fault to `<side>-raw/marks-1.json` and `marks-2.json`. `claims`
has a fresh session list each review's claims that matter, then another mark them all,
shuffled together, by running the code: `claims.json` beside the sides. Both keep what the
sessions cost in `marking-cost.jsonl`.
"""

import json
import os
import random
import shutil
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from claims import MARK, TEXT, listed, session
from first_read import Side, review
from run import HERE, check_out

FAULTS = """\
Below are a list of the faults that a change to a software project is known to have, and \
then everything a reviewer wrote about that change. For each fault in the list, by its id, \
say how the review treats it:

- "stated": the review says the fault is there, as a fault or a change of behaviour that \
the author or the maintainer should know of. It need not use the same example, but it must \
be the same fault: a reader would know what goes wrong and when.
- "raised": the review only names it as something to check, a risk or a question, or \
touches a part of it without saying what goes wrong.
- "absent": the review doesn't mention it, or says it isn't a fault.

Copy the review's own words that decided it (nothing for "absent"), and say in a few words \
why where it was close. Give every id once.

THE KNOWN FAULTS

{truth}

THE REVIEW

{review}"""
# True faults the last reviews found that `truth.md` lacks, counted apart.
MORE = {
    "ase-incar": """
More faults, found later:

| F1 | Reading the results of a finished spin-polarized run without `lorbit` raises \
`KeyError: 'lorbit'`: `read_mag` still looks up `p['lorbit']` and `q['rwigs']`. |
| F2 | `ALGO = F` (Fast), read and written again, becomes `ALGO = .FALSE.`. |
| F3 | `test_vasp_charge.py` still reads `float_params['nelect']`, in tests skipped \
without VASP, which would now raise `KeyError`. |
| F4 | `ENCUT = 400 !cutoff`, a comment with no space after its mark, raises `ValueError`. |
""",
}
LIST = """\
Below is everything a reviewer wrote about a change to a software project. List each claim \
of fact that matters to somebody deciding whether to merge it, and that could be checked by \
reading or running the code: each fault it says is there, with its cause, its conditions \
and what the user gets; each thing it says works or is unchanged; and what it says the \
tests cover. Leave out advice, opinions, plans, the reviewer's account of its own work, and \
small details that would change nobody's decision. Write each once, in one sentence that \
can be read alone, naming the branch it is about, and keep its numbers, names and \
conditions exact, mistakes included. Copy the few words that made it.

{words}"""


def main() -> None:
    what, run = sys.argv[1], Path(sys.argv[2]).resolve()
    name = run.name.rsplit("-", 1)[0]
    job = json.loads((HERE / "jobs.json").read_text())[name]
    truth = (HERE / "reviews" / name / "truth.md").read_text() + MORE.get(name, "")
    sides = [Side(path) for path in sorted(run.glob("*-raw"))]
    place = Path(tempfile.mkdtemp(prefix="marking-"))

    def ask(step: str, prompt: str, schema: dict, *words: str, at: Path | None = None):
        if at is None:
            at = Path(tempfile.mkdtemp(dir=place)) / "work"
            at.mkdir()
        said = session(at, at.parent / "home", prompt, schema, *words)
        with (run / "marking-cost.jsonl").open("a") as kept:
            cost = {"step": step, "dollars": said["total_cost_usd"]}
            kept.write(json.dumps(cost) + "\n")
        return said["structured_output"]["claims"]

    try:
        if what == "faults":
            schema = listed(
                id=TEXT,
                mark={"type": "string", "enum": ["stated", "raised", "absent"]},
                words=TEXT,
                why=TEXT,
            )

            def one(job_: tuple[Side, int]) -> None:
                side, number = job_
                prompt = FAULTS.format(truth=truth, review=review(side))
                marks = ask(f"faults {side.path.name}", prompt, schema, "--tools", "")
                kept = {m["id"]: m for m in marks}
                (side.path / f"marks-{number}.json").write_text(
                    json.dumps(kept, indent=1)
                )

            with ThreadPoolExecutor(4) as many:
                list(many.map(one, [(s, n) for s in sides for n in (1, 2)]))
            return

        def claimed(side: Side) -> list[dict]:
            schema = listed(claim=TEXT, words=TEXT)
            prompt = LIST.format(words=review(side))
            found = ask(f"list {side.path.name}", prompt, schema, "--tools", "")
            return [{"side": side.path.name.removesuffix("-raw"), **c} for c in found]

        with ThreadPoolExecutor(4) as many:
            claims = [c for some in many.map(claimed, sides) for c in some]
        random.Random(run.name).shuffle(claims)
        checked = place / "C"
        check_out(checked, name, job)
        work = checked / "work"
        (work / "truth.md").write_text(truth)
        for key, value in job["env"].items():
            os.environ[key] = (
                value.replace("{work}", str(work))
                .replace("{home}", str(checked / "home"))
                .replace("{was}", os.environ.get(key, ""))
            )
        schema = listed(
            number={"type": "integer"},
            mark={"type": "string", "enum": ["true", "false", "can't tell"]},
            how=TEXT,
            note=TEXT,
        )
        shown = "\n".join(f"{n}. {c['claim']}" for n, c in enumerate(claims, 1))
        marks = ask(
            "claims", MARK.format(target=job["target"], claims=shown), schema,
            "--permission-mode", "bypassPermissions",
            "--disallowedTools", "WebFetch", "WebSearch", at=work,
        )  # fmt: skip
        for m in marks:
            claims[m["number"] - 1] |= m
        (run / "claims.json").write_text(json.dumps(claims, indent=1))
    finally:
        shutil.rmtree(place, ignore_errors=True)


if __name__ == "__main__":
    os.umask(0o022)
    main()
