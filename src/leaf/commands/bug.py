"""`leaf bug`: a draft GitHub issue naming this Leaf and what last failed on a page.

The issue is public, so the draft says nothing of the user or their work. A page's
diagnostics hold what the user typed there, and an error's message can quote a path or
the page's words, so each error appears as its time, its type and the lines of Leaf's
own code it passed through, which the commit resolves.
"""

import platform
import re
import subprocess
from datetime import UTC
from pathlib import Path

from leaf.base.harness import session_harness
from leaf.log.observation_log import observation_time, read_faults
from leaf.serving.reader import read_reader
from leaf.source.layer import payload_provenance, provenance_label

ERRORS = 5
# A line of Leaf's code in a Python traceback, or in a browser's stack.
_FRAME = re.compile(
    r"/(?P<python>src/leaf/[\w/]+\.py)\", line (?P<line>\d+)"
    r"|/(?P<script>runtime/[\w/.-]+\.js:\d+)"
)
_BROWSER_ERROR = re.compile(r"\w*Error\b")


def _harness_line() -> str:
    harness = session_harness()
    if harness is None:
        return "Run outside an agent"
    try:
        ran = subprocess.run(
            [harness.command, "--version"], capture_output=True, text=True, timeout=10
        )
    except (OSError, subprocess.TimeoutExpired):
        return harness.name
    return f"{harness.name} {ran.stdout.partition('\n')[0].strip()}".strip()


def _error_line(fault: dict) -> str | None:
    """The fault's type and the lines of Leaf's code in its stack, or None where the
    stack names none, as for an error in the page's own script."""
    stack = fault.get("detail") or fault["stack"]
    frames = [
        frame["script"] or f"{frame['python']}:{frame['line']}"
        for frame in _FRAME.finditer(stack)
    ]
    if not frames:
        return None
    named = _BROWSER_ERROR.match(stack)
    kind = (
        fault.get("exception")
        or fault.get("error")
        or (named[0] if named else fault["type"])
    )
    return f"{kind}: {', '.join(dict.fromkeys(frames))}"


def _latest_errors(page_dir: Path) -> list[str]:
    """The page's newest distinct errors, each with when it last happened."""
    latest: dict[str, str] = {}
    for fault in reversed(read_faults(page_dir)):
        if (line := _error_line(fault)) and line not in latest:
            at = observation_time(fault["ts"]).astimezone(UTC)
            latest[line] = f"{at:%Y-%m-%d %H:%M} UTC"
            if len(latest) == ERRORS:
                break
    return [f"{at} {line}" for line, at in latest.items()]


def bug_report(page_dir: Path | None) -> str:
    """The draft, in the Markdown an issue takes."""
    versions = [
        f"Leaf {provenance_label(payload_provenance())}",
        _harness_line(),
        f"{platform.platform()}, Python {platform.python_version()}",
    ]
    if page_dir is not None and (reader := read_reader(page_dir)):
        versions.append(reader["user_agent"])
    sections = [
        "## What happened",
        "_What you did, what you expected, and what Leaf did instead._",
        "## Versions",
        _bullets(versions),
    ]
    if page_dir is not None:
        errors = _latest_errors(page_dir) or ["None recorded"]
        sections += ["## Latest errors in Leaf's code on this page", _bullets(errors)]
    return "\n\n".join(sections)


def _bullets(lines: list[str]) -> str:
    return "\n".join(f"- {line}" for line in lines)
