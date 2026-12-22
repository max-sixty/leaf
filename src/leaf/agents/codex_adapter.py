"""How the Codex delivery adapter offers a Codex task its input between turns
(`Offers`), and the start a claim makes or joins (`preparing_adapter`). The adapter
itself, the detached process that carries input into the task's later turns, is `leaf
codex run` (`codex_run.py`).

While a turn runs, its hooks hand it the input, between its steps and as it would end
(`hook_transport.carry_turn`). The adapter offers what waits only once that turn ends, or
at once where nothing would show it the turn's end. It asks the pages what waits each time
(`codex.waiting_delivery`), so what a turn read or answered meanwhile is never offered.

Where the desktop app exposes its router, the adapter asks the app to start a turn
with the complete delivery as a tool output (`codex_desktop.py`). If the router is absent
or refuses the start, the adapter uses `codex queue` as it does in a terminal.
Codex shows that message in the user's name. Send only the XML pointer so the
one line the user sees identifies Leaf as its source.

Input in the queue is still unread, so the page doesn't acknowledge it and the hooks of
whichever turn runs next hand it over. The adapter queues each input once
(`codex.needs_turn`), whether or not Codex ever opens its pointer. What comes before a
pointer opens is handed over by that turn's hooks, so the adapter queues no second pointer
until a turn has opened, or until one should have (`SETTLE_WINDOW`), since Codex may have
lost the first.

On the macOS desktop, the adapter wakes a queued chat
through the app's background deep link: an external queue write alone waits for
Codex's ten-second check. Queue acceptance precedes the wake, so a failed wake cannot
resend accepted input.
"""

import os
import shutil
import subprocess
import sys
import time
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from pathlib import Path

from leaf.agents.codex import (
    AppServerDeliveryUncertain,
    fail_unconfirmed,
    record_taken,
    waiting_delivery,
)
from leaf.agents.codex_desktop import DesktopUnavailable, start_desktop_delivery
from leaf.agents.delivery import (
    confirm_entered,
    delivery_pointer_xml,
    inline_delivery,
)
from leaf.agents.presence import session_turn_running
from leaf.base.codex_transcript import sync_transcript_turn
from leaf.base.detached import starting_detached
from leaf.base.harness import harness_argument
from leaf.base.harnesses.base import Harness
from leaf.base.leases import adapter_is_live, adapter_leaf, wait_is_live
from leaf.base.refusals import Refused
from leaf.base.sessions import ensure_session, hooks_ran, session_record, turn_open
from leaf.base.state import flocked_for_start, session_file
from leaf.records.transaction import held_pages
from leaf.source.layer import is_running_leaf

QUEUE_TIMEOUT = 20
# How long an idle chat may take to show a start the app never confirmed: longer than
# the app's router waits on one (`app_server.START_TIMEOUT`), with room for the app to
# load the chat first. Codex opens a queued pointer sooner, within its ten-second check.
SETTLE_WINDOW = 60


def _run_codex(codex_path: str, *arguments: str) -> None:
    try:
        completed = subprocess.run(
            [codex_path, *arguments],
            capture_output=True,
            text=True,
            timeout=QUEUE_TIMEOUT,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise Refused("Codex queue command timed out") from error
    if completed.returncode == 0:
        return
    detail = completed.stderr.strip() or completed.stdout.strip()
    if not detail:
        detail = f"Codex exited with status {completed.returncode}"
    raise Refused(detail)


def check_queue_command(codex_path: str) -> None:
    """Prove that this Codex installation provides durable task queueing."""
    _run_codex(codex_path, "queue", "--help")


def queue_delivery(
    codex_path: str,
    thread_id: str,
    prompt: str,
) -> None:
    """Hand one pointer prompt to Codex's durable same-task queue."""
    arguments = ["queue"]
    arguments.extend(["--thread", thread_id, "--message", prompt])
    _run_codex(codex_path, *arguments)


def _in_desktop_chat() -> bool:
    return os.environ.get("CODEX_INTERNAL_ORIGINATOR_OVERRIDE") == "Codex Desktop"


def _wake_desktop_queue(thread_id: str) -> None:
    """Resume an already queued desktop chat without opening or focusing it.

    The app handles `threads/wake` by reading the queue and resuming its thread;
    Codex still owns dispatch and starts only when idle. If the wake fails, the
    accepted message remains in the queue for Codex's external-write watcher.
    """
    if sys.platform != "darwin" or not _in_desktop_chat():
        return
    try:
        subprocess.run(
            ["open", "-g", f"codex://threads/wake/{thread_id}"],
            capture_output=True,
            text=True,
            timeout=QUEUE_TIMEOUT,
            check=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        print(
            f"Codex queue wake failed; input remains queued: {error}",
            file=sys.stderr,
            flush=True,
        )


def adapter_log_path(session_id: str) -> Path:
    return session_file(session_id, "codex.log")


def adapter_start_lock_path(session_id: str) -> Path:
    return session_file(session_id, "start")


@dataclass(frozen=True)
class Handed:
    """A delivery given to Codex that no page says it has yet: the turn that took it, or
    None for its queue. `asked` is when the app was asked for a turn it never confirmed."""

    payload: dict
    turn: str | None = None
    asked: float | None = None


class Offers:
    """One adapter's offers to its task, one delivery at a time.

    `handed` is what the last offer left unsettled, and nothing else is offered until
    `_settle` clears it: page writes cut short after Codex took the delivery, or a
    desktop start the app may have run. It lives in this process alone, since what it
    guards is recorded elsewhere: an adapter started after this one died finds in the
    pages what was handed over, and in the task's transcript what reached the model.
    """

    def __init__(self, codex_path: str, harness: Harness):
        self.codex_path = codex_path
        self.harness = harness
        self.session_id = harness.session
        self.handed: Handed | None = None
        # When Codex's queue last took a pointer, and the session's latest turn then.
        self.queued: tuple[float, str | None] | None = None

    def step(self, waits: bool) -> bool:
        """Settle the last offer, then offer the task what waits on its pages where the
        caller found some (`waits`) and no running turn would take it through a hook.
        Return whether Codex took something."""
        # Resume may start with no input and therefore no prompt hook, so read the
        # provider's lifecycle first, which also closes an interrupted turn.
        observed = sync_transcript_turn(self.session_id)
        if self.handed is not None:
            self._settle()
        if self.handed is not None or not waits:
            return False
        if (hooks_ran(self.session_id) or self._transcript()) and (
            self._pointer_waits(observed) or self._turn_running()
        ):
            # Codex runs a queued pointer only once the running turn ends, as a turn
            # of its own on a message in the user's name. So the input waits for the
            # turn's hooks to hand it in quietly, from the turn's start, wherever
            # Leaf will see that turn end: through the hooks, where one has run in
            # this instance, or through Codex's transcript, read above, which shows
            # a turn before the instance's first hook has run. With neither, nothing
            # shows the end before the claim's turn ages out, so the input goes to
            # the queue at once. It waits the same way for the turn a pointer already
            # queued is about to open.
            return False
        # An interrupted turn runs no later hook to confirm what it read.
        self._confirm_entered()
        payload = waiting_delivery(self.session_id)
        if payload is None or session_record(self.session_id) != observed:
            # A prompt, an ending or a tool step came while the pages were read, and
            # its hooks may hand over the same input: look again.
            return False
        if _in_desktop_chat() and self._started_in_desktop_chat(payload):
            return self.handed is None
        queue_delivery(
            self.codex_path, self.session_id, delivery_pointer_xml(payload["id"])
        )
        # `codex queue` takes no message id and lists nothing queued, so an adapter that
        # dies here leaves the input to be queued again rather than risk losing it. The
        # second turn's `leaf delivery read` says it repeats the first
        # (`delivery.earlier_pickup`).
        self.handed = Handed(payload)
        self.queued = time.monotonic(), observed["turn"] if observed else None
        self._settle()
        _wake_desktop_queue(self.session_id)
        return True

    def _started_in_desktop_chat(self, payload: dict) -> bool:
        """Whether the desktop app took this delivery's start, confirmed or not. False
        leaves it to the queue, with the reason in the adapter's log."""
        try:
            self.handed = Handed(
                payload, start_desktop_delivery(self.session_id, payload)
            )
        except DesktopUnavailable as error:
            print(
                f"Codex desktop start not taken; queueing instead: {error}",
                file=sys.stderr,
                flush=True,
            )
            return False
        except AppServerDeliveryUncertain as error:
            print(
                "Codex desktop start unconfirmed; settling it from the chat's "
                f"transcript: {error}",
                file=sys.stderr,
                flush=True,
            )
            self.handed = Handed(payload, asked=time.monotonic())
            return True
        self._settle()
        return True

    def _settle(self) -> None:
        """Write on the pages what became of the delivery last handed over, and clear it.

        The app may have run a start it never confirmed, and may still steer it into a
        running turn. So such a delivery stands until the chat's transcript shows it, or
        until the chat has been idle past `SETTLE_WINDOW`, when the user is told that
        nothing confirmed it and Leaf doesn't send it again."""
        assert self.handed is not None
        payload = self.handed.payload
        if self.handed.asked is None:
            record_taken(payload, self.session_id, self.handed.turn)
        elif self._entered(payload["id"]):
            self._confirm_entered()
        elif (
            self._turn_running()
            or time.monotonic() - self.handed.asked <= SETTLE_WINDOW
        ):
            return
        else:
            # A turn the user prompted meanwhile may have been handed the same input.
            self._confirm_entered()
            fail_unconfirmed(payload, self.session_id)
        self.handed = None

    def _pointer_waits(self, observed: dict | None) -> bool:
        """Whether the last pointer queued may still open a turn: none has opened since,
        and Codex has had no longer than it may take."""
        if self.queued is None or observed is None:
            return False
        at, turn = self.queued
        return observed["turn"] == turn and time.monotonic() - at <= SETTLE_WINDOW

    def _transcript(self) -> str | None:
        return (session_record(self.session_id) or {}).get("transcript_path")

    def _turn_running(self) -> bool:
        """Whether the task's turn runs, by the dated activity the page shows, so a turn
        a crash left open never holds the task's input back for good."""
        return turn_open(session_record(self.session_id)) and session_turn_running(
            self.session_id
        )

    def _entered(self, delivery_id: str) -> bool:
        contexts = self.harness.entered_context(
            {"transcript_path": self._transcript()}, delivery_id
        )
        return any(
            inline is not None and inline[0]["id"] == delivery_id
            for inline in map(inline_delivery, contexts)
        )

    def _confirm_entered(self) -> None:
        confirm_entered(self.harness, {"transcript_path": self._transcript()})


@contextmanager
def preparing_adapter(harness: Harness, deadline: float | None = None):
    """Retain a ready adapter for `harness`'s task until the caller commits page
    ownership (`hosting.preparing_delivery`), unless a model wait this task
    already selected remains its watcher. An adapter another copy of Leaf runs, as an
    update leaves it, gives way to one of this copy (`codex_run.run_adapter`), which a
    hook doesn't wait for, since the old one carries the task's input until then.

    The same task start lock serializes adapter startup and no-page retirement.
    Holding it across the caller's publication lets delivery prepare before any
    claim exists, without an adapter retiring in that gap, and a failed
    preparation precedes any page ownership transition. Its holder may be waiting
    for a page's serving lock, which comes after it (`leases.serving_locked`), so a
    hook passes its `deadline`, past which it is refused, or leaves an adapter it
    started to finish starting (`detached.StillStarting`).
    """
    if wait_is_live(None, harness.session) and not adapter_is_live(harness.session):
        yield
        return
    executable = shutil.which("codex")
    if executable is None:
        raise Refused("cannot find the `codex` executable on PATH")
    executable = str(Path(executable).absolute())
    session_id = harness.session
    with ExitStack() as held:
        try:
            lock = held.enter_context(
                flocked_for_start(
                    adapter_start_lock_path(session_id), deadline=deadline
                )
            )
        except TimeoutError:
            raise Refused("the task's Codex delivery is still being prepared") from None
        if (running := adapter_leaf(session_id)) and is_running_leaf(running):
            yield
            return
        # Existing active ownership already proves the canonical owner and
        # generation. A new acquisition establishes that evidence in its own harness.
        # held_pages checks generation and liveness, so retained claims cannot
        # lend an ended session their former authority.
        if not held_pages(session_id):
            ensure_session(session_id, harness.owner())
        if running and deadline is not None:
            deadline = time.monotonic()
        start_adapter(harness, executable, lock, deadline)
        yield


def start_adapter(
    harness: Harness, codex_path: str, lock: int, deadline: float | None
) -> None:
    """Start an adapter for `harness`'s task and return once it holds the task's watch
    and its queue command answers, or leave it to finish by itself at `deadline`. The
    caller holds the task's start lock, `lock`, which the adapter holds too until
    then."""
    with starting_detached(
        ["codex", "run", "--codex-path", codex_path]
        + ["--harness", harness_argument(harness)],
        harness=harness,
        what="Codex delivery",
        log=adapter_log_path(harness.session),
        lock=lock,
        deadline=deadline,
    ):
        pass
