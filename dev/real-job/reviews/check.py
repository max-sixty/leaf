"""Have a fresh Claude mark a run's claims, shuffled, without saying who made which.

    uv run --frozen python dev/real-job/reviews/check.py CLAIMS.json PROJECT TRUTH.md OUT.json [MOUNT]

CLAIMS.json is a list of {"id", "side", "when", "claim"}. The checker sees each claim's words
and a number, a copy of PROJECT on its branch `review`, and TRUTH.md. MOUNT is where that copy
is seen, for a build that holds its own path (it needs root). OUT.json gets each claim with its mark.
"""

import json
import os
import random
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PROMPT = """\
You are checking statements that reviewers made about one change to a project. The project is \
in this directory, with the change on the branch `review` and what it is merged into on \
`master`. `{truth}` lists faults that the change is known to have. It isn't complete, so a \
statement that isn't in it can still be true.

Mark each statement true, false or can't tell, as it stands for the change at the head of \
`review`, before anyone mended anything, or on the branch that it names. Run what can be run (the project is built, and its \
tests run) rather than judge by reading. A statement is false if a part of it that matters is \
wrong; say which part. For each, give the evidence in a sentence or two, say whether you ran \
something or only read, and, where it is one of the listed faults, give that fault's id. \
Leave the project as you found it, put what you write in a directory of your own under /tmp, \
fetch nothing from the network, and mark every statement.

{claims}"""
SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["marks"],
    "properties": {"marks": {"type": "array", "items": {
        "type": "object", "additionalProperties": False,
        "required": ["n", "mark", "evidence", "ran", "fault"],
        "properties": {
            "n": {"type": "integer"},
            "mark": {"type": "string", "enum": ["true", "false", "can't tell"]},
            "evidence": {"type": "string"}, "ran": {"type": "boolean"},
            "fault": {"type": ["string", "null"]},
        }}}},
}  # fmt: skip
KEEP = ("HOME", "PATH", "TERM", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy",
        "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS")  # fmt: skip

claims_file, project, truth, out = map(Path, sys.argv[1:5])
mount = Path(sys.argv[5]) if len(sys.argv) > 5 else None
claims = json.loads(claims_file.read_text())
random.Random(20261226).shuffle(claims)
root = Path(tempfile.mkdtemp(prefix="check-"))
subprocess.run(["cp", "-a", project, root / "project"], check=True)
shutil.copy(truth, root / "truth.md")
at = mount or root / "project"
listed = "\n".join(f"{n}. {each['claim']}" for n, each in enumerate(claims, 1))
command = shlex.join([
    "claude", "-p", PROMPT.format(truth=root / "truth.md", claims=listed),
    "--model", "claude-opus-5-6", "--output-format", "json", "--json-schema",
    json.dumps(SCHEMA), "--strict-mcp-config", "--allowedTools", "Bash Read Grep Glob Write",
    "--add-dir", str(root),
])  # fmt: skip
script = f"cd {shlex.quote(str(at))} && {command}"
if mount:
    mount.mkdir(parents=True, exist_ok=True)
    script = f"mount --bind {root / 'project'} {mount} && {script}"
    call = ["unshare", "-m", "bash", "-c", script]
else:
    call = ["bash", "-c", script]
env = {k: os.environ[k] for k in KEEP if k in os.environ}
done = subprocess.run(
    call, env={**env, "CLAUDE_CODE_DISABLE_ARTIFACT": "1"}, capture_output=True, text=True,
    timeout=2700, stdin=subprocess.DEVNULL,
)  # fmt: skip
try:
    marks = json.loads(done.stdout)["structured_output"]["marks"]
except (ValueError, KeyError, TypeError):
    sys.exit(done.stdout[-3000:] + done.stderr[-3000:])
for mark in marks:
    claims[mark.pop("n") - 1].update(mark)
out.write_text(json.dumps(claims, indent=1, ensure_ascii=False))
shutil.rmtree(root)
