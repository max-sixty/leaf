"""Start a detached child process and wait until it is ready.

`start_detached` spawns the child and returns the answer it gives through `answering`
once what it started stands, or raises `Refused` with the child's reason. A starter that
can't wait past a deadline, as a hook can't, leaves the child to finish by itself
(`StillStarting`), so a slow machine makes a start late rather than ending it.

The starter holds a lock that lets one start of its kind run at a time, a page's serving
lock (`leases.serving_locked`) or a Codex task's start lock, and the child inherits it
and holds it until it answers or has exited. So the next start waits for this one's
process, even where its starter was killed or left at a deadline.

A child that fails and starts again holds off on `retry_delay`'s ladder.
"""

import json
import os
import select
import subprocess
import sys
import time
import traceback
from collections.abc import Callable, Generator
from contextlib import contextmanager, suppress
from pathlib import Path

from leaf.base.harness import detached_environment
from leaf.base.harnesses.base import Harness
from leaf.base.machine import sandbox_refusal
from leaf.base.refusals import Refused
from leaf.base.state import state_home


def retry_delay(failures: int) -> int:
    """Seconds to hold off after this many consecutive failures, the first being 1.

    Every retrying process holds off on one ladder: a second after the first,
    doubling to a half-minute ceiling. The first retry is prompt because the common
    failure is a restart that is already over by the time anything noticed.
    """
    return min(30, 2 ** min(failures - 1, 5))


class StillStarting(Refused):
    """A start its starter left at its deadline. The child goes on to stand or refuse
    with nobody to tell."""


def start_detached(
    arguments: list[str],
    *,
    harness: Harness | None,
    what: str,
    lock: int,
    log: Path | None = None,
    deadline: float | None = None,
) -> dict:
    """Spawn `python -P -m leaf ARGUMENTS --starter ANSWER LOCK`, the two descriptors
    `answering` takes, in a session of its own, and return its answer. `-P` keeps the
    caller's working directory off the child's module path, as `bin/leaf` does.

    The shell that starts the child exits at once, so the child is no descendant of its
    caller: a harness that stops its background watch may stop every descendant of it.

    Detached children outlive their caller and run in `state_home()` rather than
    inheriting the caller's working directory, which a hook running inside a
    replaceable plugin tree or a removed worktree can unlink under them.

    `deadline` is a `time.monotonic()` reading, and `what` names the child in a refusal
    that carries no reason of its own. sys.executable is the resolved uv environment, so
    this skips uv."""
    reader, writer = os.pipe()
    with open(reader, "rb") as answer:
        try:
            with open(log or os.devnull, "wb", buffering=0) as output:
                subprocess.run(
                    [
                        *("/bin/sh", "-c", '"$@" &', "leaf"),
                        *(sys.executable, "-P", "-m", "leaf"),
                        *arguments,
                        *("--starter", str(writer), str(lock)),
                    ],
                    cwd=state_home(),
                    env=detached_environment(harness),
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=output,
                    start_new_session=True,
                    pass_fds=(writer, lock),
                    check=True,
                )
        finally:
            os.close(writer)
        remaining = deadline and max(0.0, deadline - time.monotonic())
        if not select.select([answer], [], [], remaining)[0]:
            raise StillStarting(f"{what} is still starting")
        told = json.loads(answer.readline() or '{"error": null}')
    if "error" in told:
        raise Refused(told["error"] or f"{what} did not start")
    return told


@contextmanager
def answering(starter: tuple[int, int]) -> Generator[Callable[[dict], None]]:
    """The child's end, around its whole start: yields what it calls once with its
    answer, when what it started stands. A start that ends in an exception first answers
    with its reason."""
    answer, lock = starter
    told = open(answer, "wb", buffering=0)

    def tell(words: dict) -> None:
        # A starter that left at its deadline hears nothing.
        with suppress(OSError), told:
            told.write(json.dumps(words).encode() + b"\n")

    def ready(words: dict) -> None:
        tell(words)
        os.close(lock)

    try:
        yield ready
    except BaseException as error:
        # Worded as the CLI words each at its own boundary: a refusal by its
        # reason, an exit by its status, and any other fault by its class.
        if isinstance(error, Refused):
            reason = sandbox_refusal(error) or str(error)
        elif isinstance(error, SystemExit):
            reason = f"exited with status {error.code}"
        else:
            reason = "".join(traceback.format_exception_only(error)).strip()
        if not told.closed:
            tell({"error": reason})
        raise
