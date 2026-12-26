"""Runs a bug's deciding tests, and its project's own, on what a session did.

    uv run --frozen python dev/real-job/decide.py bench JOB
    uv run --frozen python dev/real-job/decide.py tests JOB NAME=DIFF...
    uv run --frozen python dev/real-job/decide.py own JOB NAME=DIFF...

`bench` makes a checkout under `/tmp/bench`, as a session's is made, for the other two to
put each diff in. `tests` adds `fixes/JOB/`'s tests to it and prints which pass; `own` runs
the project's tests that the bug's code can break. An empty DIFF is the code before the
mend. `fixes/JOB/decide.json` says how each is run: a command whose output is JUnit XML at
`$OUT`, or `go test -json`'s lines there. `beyond` names the tests that ask for more than the
symptom, which decide nothing.
"""

import fcntl
import json
import os
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import run as rig
from fix import check_out, job_of

from leaf_dev.arms import environment

BENCHES = Path("/tmp/bench")


def results(out: Path) -> dict[str, str]:
    if not out.exists():
        return {}
    text = out.read_text()
    if text.lstrip().startswith("{"):
        found = {}
        for line in text.splitlines():
            event = json.loads(line) if line.startswith("{") else {}
            if event.get("Test") and event["Action"] in ("pass", "fail", "skip"):
                found[event["Test"]] = event["Action"]
        return found
    return {
        f"{case.get('classname')}::{case.get('name')}": "fail"
        if case.find("failure") is not None or case.find("error") is not None
        else "skip" if case.find("skipped") is not None else "pass"
        for case in ET.fromstring(text).iter("testcase")
    }  # fmt: skip


def tried(name: str, diff: str, what: str) -> dict[str, str]:
    """One try at a time in each bench."""
    with (BENCHES / f"{name}.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return try_one(name, diff, what)


def try_one(name: str, diff: str, what: str) -> dict[str, str]:
    root, job = BENCHES / name, job_of(name)
    work, plan = root / "work", rig.HERE / "fixes" / name
    how = json.loads((plan / "decide.json").read_text())
    rig.git(work, "reset", "-q", "--hard", job["head"])
    rig.git(work, "clean", "-qfd")
    if diff:
        subprocess.run(["git", "-C", str(work), "apply", "--whitespace=nowarn",
                        str(Path(diff).resolve())], check=True, timeout=60)  # fmt: skip
    if what == "tests":
        for source, to in how["files"].items():
            (work / to).parent.mkdir(parents=True, exist_ok=True)
            if (plan / source).is_dir():
                shutil.copytree(plan / source, work / to, dirs_exist_ok=True)
            else:
                shutil.copy(plan / source, work / to)
    out = root / "out"
    out.unlink(missing_ok=True)
    env = environment(HOME=str(root / "home"), OUT=str(out))
    for key, value in job["env"].items():
        env[key] = value.replace("{work}", str(work)).replace(
            "{home}", str(root / "home")).replace("{was}", env.get(key, ""))  # fmt: skip
    with (root / f"{what}.txt").open("w") as said:
        subprocess.run(["bash", "-c", how[what]], cwd=work, env=env, stdout=said,
                       stderr=said, timeout=900)  # fmt: skip
    found = results(out)
    rig.git(work, "reset", "-q", "--hard", job["head"])
    rig.git(work, "clean", "-qfd")
    return found


def main() -> None:
    what, name, *rest = sys.argv[1:]
    if what == "bench":
        shutil.rmtree(BENCHES / name, ignore_errors=True)
        check_out(BENCHES / name, name, job_of(name))
        return
    for each in rest:
        label, _, diff = each.partition("=")
        found = tried(name, diff, what)
        kept = rig.SCRATCH / "decided" / name / f"{label}-{what}.json"
        kept.parent.mkdir(parents=True, exist_ok=True)
        kept.write_text(json.dumps(found, indent=1))
        # A Go test that holds others fails with them.
        found = {t: how for t, how in found.items()
                 if not any(other.startswith(f"{t}/") for other in found)}  # fmt: skip
        wrong = [test for test, how in found.items() if how == "fail"]
        print(f"{label}: {sum(v == 'pass' for v in found.values())} pass, "
              f"{len(wrong)} fail", *wrong[:40], sep="\n    ", flush=True)  # fmt: skip


if __name__ == "__main__":
    os.umask(0o022)
    main()
