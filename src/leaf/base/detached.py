"""Start a detached child process and wait until it is ready.

For example, `hosting._starting_server` starts a page server this way (`leaf
server _serve`), and `codex_adapter` starts the Codex delivery adapter (`leaf codex
run`). `starting_detached` spawns the child and yields what it sends through
`Handshake.announce`, or raises `StartRefused` with the child's reason.

Leaving the parent's `with` block normally accepts the start, and an exception
abandons it. Only after acceptance does the child run the `commit` callback it gave
`announce`, then send a confirmation. The page server writes its service record and
claim in that callback, so an abandoned start publishes nothing. The Codex adapter
passes no callback: it checks its queue command before announcing and exits if
abandoned. A child that fails and starts again holds off on `retry_delay`'s ladder.

A starter that can't wait past a deadline, as a hook can't, accepts the start as it
leaves (`StillStarting`), so a slow machine makes the start late rather than ending it.

The child says it is ready over the `--starter` socket. The starter holds a lock that lets one start of its kind run at a time, a page's
serving lock (`leases.serving_locked`) or a Codex task's start lock, and hands it to
the child, which holds it until it stands (`Handshake.stands`) or has exited. So the
next start waits for this one's process, whether this one was refused, or its starter
was killed or left at a deadline.

A missing confirmation raises `StartUnconfirmed`, though the child may have
committed. `hosting.claim_and_start` then stops the server only while the page still
holds the claim it captured, and never restores the claim that start replaced.
"""

import json
import os
import socket
import subprocess
import sys
import time
import traceback
from collections.abc import Callable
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


class StartRefused(Refused):
    """A detached start the producer refused, carrying its reason."""


class StartUnconfirmed(Refused):
    """An accepted start whose confirmation did not arrive. The child may have
    committed, though the caller reports it like a refusal."""


class StillStarting(Refused):
    """A start its starter left, accepted, at its deadline. The child goes on to
    commit or refuse with nobody to tell."""


@contextmanager
def starting_detached(
    arguments: list[str],
    *,
    harness: Harness | None,
    what: str,
    lock: int,
    log: Path | None = None,
    deadline: float | None = None,
    module: str = "leaf",
    launcher: Path | None = None,
):
    """Spawn `python -P -m MODULE ARGUMENTS --starter FD` in a session of its own,
    and yield its announcement, then accept and confirm on context exit. `-P` keeps
    the caller's working directory off the child's module path, as `bin/leaf` does.

    Detached children outlive their caller and run in `state_home()` rather than
    inheriting the caller's working directory, which a hook running inside a
    replaceable plugin tree or a removed worktree can unlink under them (causing
    `uv` in a later follow launch to fail on `getcwd`).

    Raises `StartRefused` with the child's reason when it refuses or exits, and
    `StillStarting` where it has not answered or confirmed by `deadline`, a
    `time.monotonic()` reading; a child that has not answered by then is accepted as it
    is left, so only a caller with nothing to decide in the block passes one.
    `lock` is the descriptor of the lock the child holds with its starter
    (`state.flocked_for_start`). It travels over the handshake socket rather than as an
    inherited descriptor, of which the `uv` that `launcher` runs would keep a copy for
    as long as the child lives.
    `what` names the child in a refusal that carries no reason of its own.
    sys.executable is the resolved uv environment, so this skips uv. A child that
    the copy now at this one's path runs, as the successor of a server or adapter
    whose copy was replaced in place does, starts through that copy's `launcher`
    instead; the handshake descriptor passes through the launcher's exec chain
    unchanged.
    """
    caller, child = socket.socketpair()
    try:
        socket.send_fds(caller, [b"\n"], [lock])
        environment = detached_environment(harness)
        with open(log or os.devnull, "wb", buffering=0) as output:
            subprocess.Popen(
                [
                    *(
                        [str(launcher)]
                        if launcher
                        else [sys.executable, "-P", "-m", module]
                    ),
                    *arguments,
                    "--starter",
                    str(child.fileno()),
                ],
                cwd=state_home(),
                env=environment,
                stdin=subprocess.DEVNULL,
                stdout=output,
                stderr=output,
                start_new_session=True,
                pass_fds=(child.fileno(),),
            )
        child.close()

        def answer_line() -> bytes:
            if deadline is not None:
                if (remaining := deadline - time.monotonic()) <= 0:
                    raise TimeoutError
                caller.settimeout(remaining)
            try:
                return caller.makefile("rb").readline()
            except ConnectionResetError:
                # The child ended before it read the lock sent above, which Linux
                # reports as a reset rather than an end of stream.
                return b""

        try:
            line = answer_line()
        except TimeoutError:
            with suppress(OSError):
                caller.sendall(b"\n")
            raise StillStarting(f"{what} is still starting") from None
        answer = json.loads(line) if line else {"error": None}
        if "error" in answer:
            raise StartRefused(answer["error"] or f"{what} did not start")
        yield answer
        caller.sendall(b"\n")
        try:
            confirmed = answer_line()
        except TimeoutError:
            raise StillStarting(f"{what} is still starting") from None
        if not confirmed:
            raise StartUnconfirmed(
                f"{what} was accepted but did not confirm publication"
            )
        answer = json.loads(confirmed)
        if "error" in answer:
            raise StartRefused(answer["error"] or f"{what} did not commit")
    finally:
        caller.close()
        child.close()


class Handshake:
    """The child's end: refuse with a reason, or announce and wait for acceptance.

    Used as a context manager around the child's whole start, so a start that ends
    in an exception before announcing — a refusal or a fault — reaches the
    caller as its reason rather than as a bare end of stream.
    """

    def __init__(self, fd: int) -> None:
        self._socket = socket.socket(fileno=fd)
        self._answered = False
        [self.lock] = socket.recv_fds(self._socket, 1, 1)[1]

    def announce(
        self,
        answer: dict | None = None,
        *,
        commit: Callable[[], dict] | None = None,
    ) -> bool:
        """Send `answer`, wait for the caller to accept, and return whether it did.

        On acceptance, run `commit` if given and send its result as the
        confirmation. A child that passes no `commit` has already set up its
        resource, and cleans it up itself when this returns False. A confirmation
        that fails to send does not undo the commit.
        """
        # A starter that left at its deadline can't hear the answer, and accepted
        # before it went.
        with suppress(OSError):
            self._socket.sendall(json.dumps(answer or {}).encode() + b"\n")
        try:
            accepted = self._socket.recv(1) == b"\n"
        except OSError:
            accepted = False
        if not accepted:
            self._answered = True
            self._socket.close()
            return False
        result = commit() if commit is not None else answer or {}
        self._answered = True
        try:
            self._socket.sendall(json.dumps(result).encode() + b"\n")
        except OSError:
            pass  # The caller already committed; confirmation cannot revoke it.
        finally:
            self._socket.close()
        return True

    def stands(self) -> None:
        """Let go of the lock this start held, now that what it started stands. A
        child that never calls this holds the lock until it exits."""
        os.close(self.lock)

    def __enter__(self):
        return self

    def __exit__(self, kind, error, _traceback) -> None:
        if error is not None and not self._answered:
            # Worded as the CLI words each at its own boundary: a refusal by its
            # reason, an exit by its status, and any other fault by its class.
            if isinstance(error, Refused):
                reason = sandbox_refusal(error) or str(error)
            elif isinstance(error, SystemExit):
                reason = f"exited with status {error.code}"
            else:
                reason = "".join(traceback.format_exception_only(kind, error)).strip()
            try:
                self._socket.sendall(json.dumps({"error": reason}).encode() + b"\n")
            except OSError:
                pass
        self._socket.close()
