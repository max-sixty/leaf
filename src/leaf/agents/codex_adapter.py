"""How the Codex delivery adapter offers a Codex task its deliveries, and the start a
claim makes or joins (`preparing_adapter`). The adapter itself, the detached process
that carries delivery into the task's later turns, is `leaf codex run`
(`codex_run.py`).

While a turn runs, its tool hook can offer the shared record between steps, and its
Stop hook as it would end (`codex.offer_hook_delivery`). The adapter offers a
delivery itself only once that turn ends, or at once where nothing would show it the
turn's end (`offer_queued_delivery`), and an unread hook pointer then falls back to
the same durable delivery.

Where the desktop app exposes its router, the adapter asks the app to start a turn
with the complete delivery as a tool output (`codex_desktop.py`). A start the app
may have run waits for the chat's transcript to settle it. If the router is absent
or refuses the start, the adapter uses `codex queue` as it does in a terminal.
Codex shows that message in the user's name. Send only the XML pointer so the
one line the user sees identifies Leaf as its source.

On the macOS desktop, the adapter wakes a queued chat
through the app's background deep link: an external queue write alone waits for
Codex's ten-second check. Queue acceptance precedes the wake, so a failed wake cannot
resend accepted input.

`codex.py` owns the delivery records the hooks and the queue share.
"""

import os
import shutil
import subprocess
import sys
from contextlib import ExitStack, contextmanager
from pathlib import Path
from typing import TYPE_CHECKING

from leaf.agents import codex
from leaf.agents.codex import (
    AppServerDeliveryUncertain,
    accept_codex_delivery,
    append_batch,
    delivery_records,
    offer_delivery,
)
from leaf.agents.codex_desktop import (
    DesktopUnavailable,
    settle_desktop_start,
    start_desktop_delivery,
)
from leaf.agents.codex_state import (
    delivery_lock_path,
    delivery_turn,
)
from leaf.agents.delivery import delivery_pointer_xml
from leaf.base.codex_transcript import sync_transcript_turn
from leaf.base.detached import starting_detached
from leaf.base.harness import harness_argument
from leaf.base.harnesses.base import Harness
from leaf.base.leases import adapter_is_live, wait_is_live
from leaf.base.refusals import Refused
from leaf.base.sessions import ensure_session, hooks_ran, session_record
from leaf.base.state import flocked, flocked_for_start, session_file
from leaf.records.transaction import PageTransaction, held_pages

if TYPE_CHECKING:
    from leaf.records.work_state import WorkState

QUEUE_TIMEOUT = 20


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


def _start_in_desktop_chat(thread_id: str, payload: dict) -> bool:
    """Whether the desktop app took this delivery's start, confirmed or not. False
    leaves it to the queue, with the reason in the adapter's log."""
    if not _in_desktop_chat():
        return False
    try:
        start_desktop_delivery(thread_id, payload)
    except DesktopUnavailable as error:
        print(
            f"Codex desktop start not taken; queueing instead: {error}",
            file=sys.stderr,
            flush=True,
        )
        return False
    except AppServerDeliveryUncertain as error:
        print(
            f"Codex desktop start unconfirmed; settling it from the chat's transcript: {error}",
            file=sys.stderr,
            flush=True,
        )
    return True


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


def capture_batch(
    session_id: str,
    page: PageTransaction,
    batch: list[dict],
    *,
    work: "WorkState | None" = None,
) -> bool:
    """Persist `batch`, read under the page's transaction `page`, in the session's
    collecting record, by the page's work, `work` where the caller has already
    read it (`codex.append_batch`)."""
    with flocked(delivery_lock_path(session_id)):
        captured = append_batch(session_id, page.page_dir, page, batch, work=work)
    return captured is not None


def offer_queued_delivery(codex_path: str, session_id: str) -> bool:
    """Offer one collecting delivery to an open desktop chat, or else queue it as
    the task's next message, once no running turn would take it through a hook.
    The watcher waits for the start or the queue command without holding shared
    locks."""
    # Resume may start with no input and therefore no prompt hook. Read the
    # provider's lifecycle before reserving the idle queue, including while
    # the resumed turn is still executing its first tool.
    observed = sync_transcript_turn(session_id)
    # A start the desktop app may have run holds later input back until the
    # chat's transcript settles it, even in an adapter the chat started outside
    # the app, as a terminal resume does.
    if settle_desktop_start(session_id):
        return False
    if (
        observed is not None
        and (hooks_ran(session_id) or observed.get("transcript_path"))
        and delivery_turn(session_id) is not None
    ):
        # Codex runs a queued pointer only once the running turn ends, as a turn
        # of its own on a message in the user's name. So the input waits for the
        # turn's tool hook, or its Stop, to hand it in quietly, from the turn's
        # start, wherever Leaf will see that turn end: through the hooks, where
        # one has run in this instance, or through Codex's transcript, read
        # above, which shows a turn before the instance's first hook has run.
        # Once the turn ends, the queue takes the input, or a pointer the turn
        # left unread. With neither, nothing shows the end before the claim's
        # turn ages out, so the input goes to the queue at once.
        return False
    lock = delivery_lock_path(session_id)
    with flocked(lock):
        if session_record(session_id) != observed:
            # A prompt, ending, or tool step changed while activity was read.
            # Retry before reserving a transport against that newer observation.
            return False
        unoffered = next(
            (
                (path, record)
                for path, record in delivery_records(session_id)
                if isinstance(record, (codex.Collecting, codex.Offering))
            ),
            None,
        )
        if unoffered is None:
            return False
        prepared = offer_delivery(*unoffered)
    if _start_in_desktop_chat(session_id, prepared.payload):
        return True
    queue_delivery(codex_path, session_id, delivery_pointer_xml(prepared.payload["id"]))
    # `codex queue` takes no message id and lists nothing queued, so a failure
    # before this acceptance is recorded leaves the offer to be queued again rather
    # than risk losing it. A turn that acknowledges the first pointer before then
    # accepts it (`codex.confirm_codex_pointer`); otherwise Codex runs a turn
    # for each, and the second one's `delivery read` or `delivery ack` says it
    # repeats the first (`delivery.earlier_pickup`).
    accept_codex_delivery(session_id, prepared.payload["id"], None)
    _wake_desktop_queue(session_id)
    return True


@contextmanager
def preparing_adapter(harness: Harness, deadline: float | None = None):
    """Retain a ready adapter for `harness`'s task until the caller commits page
    ownership (`hosting.preparing_delivery`), unless a model wait this task
    already selected remains its watcher.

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
        if adapter_is_live(session_id):
            yield
            return
        # Existing active ownership already proves the canonical owner and
        # generation. A new acquisition establishes that evidence in its own harness.
        # held_pages checks generation and liveness, so retained claims cannot
        # lend an ended session their former authority.
        if not held_pages(session_id):
            ensure_session(session_id, harness.owner())
        start_adapter(harness, executable, None, lock, deadline)
        yield


def start_adapter(
    harness: Harness,
    codex_path: str,
    launcher: Path | None,
    lock: int,
    deadline: float | None = None,
) -> None:
    """Start an adapter for `harness`'s task through `launcher`, or else under this
    process's interpreter, and return once it holds its leases and its queue
    command answers. The caller holds the task's start lock, `lock`, which the adapter
    holds too until then."""
    with starting_detached(
        ["codex", "run", "--codex-path", codex_path]
        + ["--harness", harness_argument(harness)],
        harness=harness,
        what="Codex delivery",
        log=adapter_log_path(harness.session),
        launcher=launcher,
        lock=lock,
        deadline=deadline,
    ):
        pass
