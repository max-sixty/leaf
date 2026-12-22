"""Claude Code's background-watch transport, separate from Leaf's application.

This supervisor calls `bin/leaf` with its own arguments, which the registration
states (`hook --harness claude-code --if-claimed --watch`). Claude's asyncRewake registration
wakes on exit 2, a status uv can also use for startup failures, so only a clean
Leaf return with a nonempty result becomes stderr and exit 2 here. A failure exits 1
with its diagnostic, which Claude Code keeps out of the conversation; cancellation
stays quiet. The watch runs only while Leaf's hooks module says that it delivers to
this Claude Code process (`LEAF_DELIVERS`, `announce` in `claude-code.ts`): where Claude
Code didn't load the module, or the module paused its launches, nothing hands over what
the watch would wake for, so it stands down without starting Leaf.
The harness's timeout signal is forwarded to the child, allowing the watch to
release its lease. Only Claude Code's registrations run it: Codex
ignores asyncRewake and would wait on this long-running command.

They run it on the Python of Leaf's own environment, so it needs none on the host,
where Claude Code would show nothing of its failure and the session would never wake.
Until that environment stands no Leaf has run from this copy, and nothing is watched.
"""

import os
import signal
import subprocess
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]


def watch(args: list[str], payload: str) -> None:
    """Run the watch, and wake the session, by exiting 2 with it on stderr, only
    with what the watch printed on a clean exit. uv and Python spend exit 2 on their
    own failures, so the status alone would wake the session with an error at
    every turn's end."""
    delivers = os.environ.get("LEAF_DELIVERS")
    if not delivers or delivers != os.environ.get("CLAUDE_PID"):
        return
    children = []
    cancelled = False

    def cancel(signum, _frame):
        nonlocal cancelled
        cancelled = True
        if children:
            children[0].terminate()
        else:
            sys.exit(128 + signum)

    # A harness timeout forwards termination so the watch releases its lease.
    for ending in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(ending, cancel)
    try:
        children.append(
            subprocess.Popen(
                [str(PROJECT / "bin" / "leaf"), *args],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
        )
    except OSError as error:
        sys.exit(f"Leaf watch could not start: {error}")
    [child] = children
    woke, errors = child.communicate(payload)
    if cancelled or child.returncode in (
        -signal.SIGHUP,
        -signal.SIGTERM,
        128 + signal.SIGHUP,
        128 + signal.SIGTERM,
    ):
        return
    if child.returncode != 0:
        sys.exit(f"Leaf watch failed (exit {child.returncode}): {errors}".rstrip())
    if woke.strip():
        sys.stderr.write(woke)
        sys.exit(2)


if __name__ == "__main__":
    watch(sys.argv[1:], sys.stdin.read())
