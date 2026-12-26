"""Run the transport test's start commands under one Codex ancestor.

The parent supplies the commands as JSON and a result path. Publish the complete
result atomically so the parent can observe completion before releasing the harness.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

commands = json.loads(sys.argv[1])
results = []
for command in commands:
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    results.append([result.returncode, result.stdout, result.stderr])

target = Path(sys.argv[2])
target.parent.mkdir(parents=True, exist_ok=True)
fd, staged = tempfile.mkstemp(prefix=".leaf-", suffix=".tmp", dir=target.parent)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        json.dump(results, stream)
    os.replace(staged, target)
except BaseException:
    Path(staged).unlink(missing_ok=True)
    raise
