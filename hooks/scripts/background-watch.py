#!/usr/bin/env python3
"""Claude Code's background-watch transport, separate from Leaf's application.

The automatic hook gate execs the watch so Claude Code can cancel its child.
A real failure goes back to that gate to pause the session.

This supervisor calls `bin/leaf` with its own arguments, which the registration
states (`hook --harness claude-code --if-claimed --watch`). Claude's asyncRewake registration
wakes on exit 2, a status uv can also use for startup failures, so only a clean
Leaf return with a nonempty result becomes stderr and exit 2 here. A failure pauses automatic
Leaf calls with its diagnostic; cancellation stays quiet.
The harness's timeout signal is forwarded to the child, allowing the watch to
release its lease. Only Claude Code's registrations run it: Codex
ignores asyncRewake and would wait on this long-running command.
"""

import signal
import subprocess
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]


def pause(diagnostic: str) -> None:
    """Claim the session's pause, keeping the first failure nonblocking and visible."""
    reporter = Path(__file__).with_name("claude-hook")
    result = subprocess.run([reporter, "pause"], input=diagnostic, text=True)
    sys.exit(result.returncode)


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
        pause(f"Leaf watch could not start: {error}")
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
        pause(f"Leaf watch failed (exit {child.returncode}): {errors}".rstrip())
    if woke.strip():
        sys.stderr.write(woke)
        sys.exit(2)


if __name__ == "__main__":
    watch(sys.argv[1:], sys.stdin.read())
