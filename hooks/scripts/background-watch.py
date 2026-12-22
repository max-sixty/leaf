"""Claude Code's background-watch transport, separate from Leaf's application.

This supervisor calls `bin/leaf` with its own arguments, which the registration
states (`hook --harness claude-code --if-claimed --watch`). Claude's asyncRewake registration
wakes on exit 2, a status uv can also use for startup failures, so only a clean
Leaf return with a nonempty result becomes stderr and exit 2 here. A failure exits 1
with its diagnostic, which Claude Code shows at the next prompt (measured at 2.1.354),
and only where none of the session's hooks was already failing (`failed`); cancellation
stays quiet.
The harness's timeout signal is forwarded to the child, allowing the watch to
release its lease. Only Claude Code's registrations run it: Codex
ignores asyncRewake and would wait on this long-running command.

They run it on the Python of Leaf's own environment, so it needs none on the host,
where Claude Code would show nothing of its failure and the session would never wake.
Until that environment stands no Leaf has run from this copy, and nothing is watched.
"""

import contextlib
import os
import signal
import subprocess
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
# The directory that says which of the session's hooks are failing, which `claude-hook`
# names and describes, and this watch's file in it.
FAILING = Path(os.environ["LEAF_FAILING"])
MARK = FAILING / "watch"


def failed(diagnostic: str) -> None:
    """Exit with `diagnostic`, or quietly where another failure has been shown."""
    shown = FAILING.is_dir()
    FAILING.mkdir(exist_ok=True)
    MARK.touch()
    sys.exit(
        0 if shown else f"Leaf can't wake this session for a comment. {diagnostic}"
    )


def works() -> None:
    """Take back this watch's failure, so that a later one shows."""
    MARK.unlink(missing_ok=True)
    with contextlib.suppress(OSError):
        FAILING.rmdir()


def watch(args: list[str], payload: str) -> None:
    """Run the watch, and wake the session, by exiting 2 with it on stderr, only
    with what the watch printed on a clean exit. uv and Python spend exit 2 on their
    own failures, so the status alone would wake the session with an error at
    every turn's end."""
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
        failed(f"Its watch could not start: {error}")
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
        failed(f"Its watch exited with code {child.returncode}: {errors}".rstrip())
    works()
    if woke.strip():
        sys.stderr.write(woke)
        sys.exit(2)


if __name__ == "__main__":
    watch(sys.argv[1:], sys.stdin.read())
