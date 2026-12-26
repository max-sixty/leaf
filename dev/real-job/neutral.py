"""Has a fresh session, with none of our notes, say whether a bug's tests would fail a right
fix. `neutral.py JOB...` writes `.tmp/real-job/neutral/JOB.json`."""

import json
import os
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import run as rig
from claims import TEXT, ask, record
from decide import BENCHES
from fix import job_of

READ = """\
You have a checkout of a software project in this directory, with a bug. A person says:

<symptom>
{says}
</symptom>

`{tests}` holds tests that will judge other people's fixes, which may be written in any way: \
other names, another file, another design. Find the bug's cause, then read each test. For \
each, say whether a fix that is right by the project's own documentation and conventions \
could fail it, because the test asks for a name, a message, an order, an internal or a \
choice that a right fix needn't make; and whether it asks for something beyond the symptom \
that a person who told it wouldn't expect a fix to reach. Don't be generous. Change nothing \
in the checkout. Everything you need is here; fetch nothing."""


def read(name: str) -> None:
    job, bench = job_of(name), BENCHES / name / "work"
    how = json.loads((rig.HERE / "fixes" / name / "decide.json").read_text())
    place = Path("/tmp") / f"neutral-{name}"
    work = place / "work"
    try:
        shutil.copytree(bench, work, symlinks=True)
        for source, to in how["files"].items():
            at = rig.HERE / "fixes" / name / source
            if at.is_dir():
                shutil.copytree(at, work / to, dirs_exist_ok=True)
            else:
                shutil.copy(at, work / to)
        tests = {"type": "array", "items": record(
            test=TEXT,
            a_right_fix_could_fail_it={"type": "boolean"},
            beyond_the_symptom={"type": "boolean"},
            why=TEXT,
        )}  # fmt: skip
        said = ask(
            work, place / "home",
            READ.format(says=job["says"], tests=", ".join(how["files"].values())),
            record(cause=TEXT, tests=tests),
            "--tools", "Read,Grep,Glob",
        )  # fmt: skip
    finally:
        shutil.rmtree(place, ignore_errors=True)
    out = rig.SCRATCH / "neutral" / f"{name}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(said, indent=1))
    print(name, said["cause"][:300])
    for test in said["tests"]:
        if test["a_right_fix_could_fail_it"] or test["beyond_the_symptom"]:
            print("  ", json.dumps(test))


if __name__ == "__main__":
    os.umask(0o022)
    with ThreadPoolExecutor() as several:
        list(several.map(read, sys.argv[1:]))
