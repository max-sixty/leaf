"""Claude Code's background-watch transport, separate from Leaf's application.

This supervisor calls `bin/leaf` with its own arguments, which the registration
states (`hook --harness claude-code --if-claimed --watch`). Claude's asyncRewake registration
wakes on exit 2, a status uv can also use for startup failures, so only a clean
Leaf return with a nonempty result becomes stderr and exit 2 here. A failure exits 1
with its error, which Claude Code shows at the next prompt (measured at 2.1.354), once
a session (`failed`); cancellation stays quiet.
The harness's timeout signal is forwarded to the child, allowing the watch to
release its lease. Only Claude Code's registrations run it: Codex
ignores asyncRewake and would wait on this long-running command.

They run it on the Python of Leaf's own environment, so it needs none on the host.
Until that environment stands no Leaf has run from this copy, and nothing is watched.
"""

import hashlib
import os
import signal
import subprocess
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]


def failed(said: str, error: str) -> None:
    """Exit with `error` where the session hasn't shown it or can't keep that it has,
    and quietly otherwise (`claude-hook`)."""
    named = hashlib.sha256(error.encode()).hexdigest()[:32]
    try:
        Path(f"{os.environ['LEAF_SHOWN']}-{named}").mkdir()
    except FileExistsError:
        sys.exit(0)
    except OSError:
        pass
    sys.exit(f"Leaf can't wake this session for a comment. {said}{error}")


def watch(args: list[str], payload: str) -> None:
    """Run the watch, and wake the session, by exiting 2 with it on stderr, only
    with what the watch printed on a clean exit, and only while the prompt hook that
    would hand the input over works (`claude-hook`). uv and Python spend exit 2 on
    their own failures, so the status alone would wake the session with an error at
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
                # Relative, as `claude-hook` runs it, so one broken launcher gives
                # both the same error.
                ["bin/leaf", *args],
                cwd=PROJECT,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
        )
    except OSError as error:
        failed("", str(error))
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
        failed(f"Its watch exited with code {child.returncode}: ", errors.rstrip("\n"))
    # A prompt's watch starts beside that prompt's hook, which may have failed since.
    if woke.strip() and not Path(os.environ["LEAF_UNDELIVERED"]).exists():
        sys.stderr.write(woke)
        sys.exit(2)


if __name__ == "__main__":
    watch(sys.argv[1:], sys.stdin.read())
