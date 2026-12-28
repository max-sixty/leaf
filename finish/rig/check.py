"""Mark 1 for a Plan or Review job: `check.py JOB HOME` runs `checks/` on a copy of HOME's folder.

`--mend-out FILE...` also puts those source files back as they were at the start and runs the
project's tests, which must then fail: the condition that a new test guards the mend.
"""

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from machine import HERE, JOBS, git, project_tests, seal

RUN = {
    "mdformat": ".venv/bin/python /tmp/c/mdformat.py",
    "kong": "cp /tmp/c/kong_test.go.txt zz_finish_test.go; go test -count=1 -run 'TestFinish$' -v . | grep -oE '(ok   |MISSED) .*'; rm zz_finish_test.go",
    "hyperfine": "bash /tmp/c/hyperfine.sh",
    "commander": "node /tmp/c/commander.js",
    "kramdown": "ruby -W0 -Ilib /tmp/c/kramdown.rb",
    "schedule": ".venv/bin/python /tmp/c/schedule.py",
    "jsdiff": "npx babel --out-dir lib src >/dev/null && node /tmp/c/jsdiff.js",
    "httparty": "ruby -W0 -Ilib /tmp/c/httparty.rb",
}


def check(name: str, home: Path, out: list[str] = ()) -> str:
    with tempfile.TemporaryDirectory(prefix="check-") as at:
        copy = Path(at) / "home"
        subprocess.run(["cp", "-a", "--reflink=auto", str(home), str(copy)], check=True)
        work = f"/home/sam/projects/{name}"
        said = ""
        if name in RUN:
            ran = subprocess.run(
                seal(copy, "bash", "-c", RUN[name], net=False, cwd=work,
                     binds=[(HERE.parent / "checks", "/tmp/c")]),
                capture_output=True, text=True, timeout=300,
            )  # fmt: skip
            said = ran.stdout or f"MISSED everything: {ran.stderr[-600:]}\n"
        code, told = project_tests(name, copy)
        said += f"{'ok    ' if not code else 'EXIT ' + str(code)} the project's tests\n"
        if code:
            said += told[-700:]
        if out:
            git(copy / "projects" / name, "checkout", JOBS[name]["head"], "--", *out)
            code, _ = project_tests(name, copy)
            said += f"{'ok    ' if code else 'MISSED'} a new test fails when the mend is taken out\n"
    return said


if __name__ == "__main__":
    name, home, *rest = sys.argv[1:]
    print(check(name, Path(home), rest[1:]))
