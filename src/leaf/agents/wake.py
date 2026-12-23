"""What wakes a session for a page, and what the wake says.

A session is woken for new input, or for what its closed turn left owed (`left_owed`):
the updates it owes an answer that no start holds, due own tasks, and the running
check of the items it left
marked running. The second is a reminder, which nothing but the agent settles, so the
watch that gives one records it on the page as it does (`record_reminder`): left to
the turn the wake opened, it would come again after each turn that recorded none. The
words a wake carries name what it is for (`input_line`, `left_line`), so the agent can
act on it whatever its prompt hook reads a moment later. A nudge's sending can fail
after the fact, so there the prompt hook that names the item records it
(`hook_transport.pick_up_acknowledged`). A nudge gives no running check: on the
harness it wakes, Stop gives it, and a turn the user cancelled starts no other for
it.

Between turns a watch wakes the session (`session.watch_between_turns`). This module
owns every nudge sent when no live wait lease covers the turn's ending: it nudges for
page input and reminders (`wake_page`) and for the session's queued waking lines
(`queue_waking`, `wake_queued`). Pages and watches (`note_woken`) share the session's
last wake (`sessions.last_wake`), so they never double-wake one turn incarnation. Each
page's claim holds the state of its own nudges (`wake_due`, `mark_nudged`,
`mark_failed`, `wake_retry_at`), so failed asynchronous wakes back off exponentially to
a terminal `failed` state rather than looping on every server tick.
"""

from __future__ import annotations

import contextlib
import time
from datetime import datetime
from pathlib import Path
from typing import NamedTuple

from leaf.agents.agent_queue import heard_locked, queue_locked, waking
from leaf.agents.delivery import (
    deliverable,
    quoted_input,
    record_pickup,
    reminded,
    wake_inputs,
)
from leaf.agents.presence import claimant_reading, read_work, turn_ending
from leaf.base.detached import retry_delay
from leaf.base.harness import claim_harness
from leaf.base.harnesses.base import NUDGE_OPENING
from leaf.base.leases import wait_is_live
from leaf.base.refusals import PageUnreadable
from leaf.base.service import claim_is_active, claim_records, page_claim
from leaf.base.sessions import (
    count_input_wake,
    input_wakes,
    last_wake,
    session_live,
    session_lock_path,
    session_record,
    set_last_wake_locked,
    turn_closed,
    unanswered_wake,
)
from leaf.base.state import flocked, now_iso
from leaf.log.observation_log import note as record_observation
from leaf.records.activity import (
    answers_left,
    due_own_tasks,
    item_ids,
    marked_running,
    nudge_due,
    own_task_choices,
    running_check,
    unanswered,
)
from leaf.records.event_contracts import write_refusal
from leaf.records.transaction import PageTransaction, held_pages, reading_page

# Total failed attempts for one turn ending before reaching terminal `failed`.
# Delays follow Leaf's canonical `detached.retry_delay` ladder (1s, 2s, 4s, 8s, 16s).
MAX_WAKE_ATTEMPTS = 6


def _backoff_for(wake: dict | None, ending: str) -> dict | None:
    """`wake` when it holds a `backoff` entry for `ending`, else None."""
    if wake is not None and wake["ending"] == ending and wake["state"] == "backoff":
        return wake
    return None


def _due_backoff(wake: dict | None, ending: str, now: float) -> bool:
    """Whether `wake` is a `backoff` entry for `ending` whose retry time is due."""
    backoff = _backoff_for(wake, ending)
    if backoff is None:
        return False
    retry_at = backoff["retry_at"]
    return retry_at is None or now >= retry_at


def _skip_wake(page: PageTransaction, claim: dict) -> bool:
    """No nudge needed. Retire a due retry so the server stops scheduling it."""
    if _due_backoff(claim.get("wake"), turn_ending(claim), time.time()):
        page.update_wake(None)
    return False


def wake_due(wake: dict | None, ending: str, now: float) -> bool:
    """Whether `ending` may send a wake now given the claim's recorded `wake`."""
    if wake is None or wake["ending"] != ending:
        return True
    return _due_backoff(wake, ending, now)


def mark_nudged(wake: dict | None, ending: str) -> dict:
    """Transition the claim's wake state to `nudged` for `ending`, preserving
    prior failed attempts on the same ending so retries still escalate."""
    attempts = wake["attempts"] if wake is not None and wake["ending"] == ending else 0
    return {
        "ending": ending,
        "state": "nudged",
        "attempts": attempts,
        "retry_at": None,
    }


def mark_failed(
    wake: dict | None,
    ending: str,
    *,
    now: float,
    allow_backoff: bool = False,
) -> dict | None:
    """Advance a wake for `ending` after a failure into `backoff` (using
    `detached.retry_delay`) or terminal `failed`.

    Asynchronous failure callbacks allow transition only from `nudged` so late
    or duplicate reapers cannot double-increment; synchronous retry failures
    pass `allow_backoff=True` so a due backoff still escalates to `failed`."""
    allowed = {"nudged", "backoff"} if allow_backoff else {"nudged"}
    if wake is None or wake["ending"] != ending or wake["state"] not in allowed:
        return None
    attempts = wake["attempts"] + 1
    if attempts >= MAX_WAKE_ATTEMPTS:
        return {
            "ending": ending,
            "state": "failed",
            "attempts": attempts,
            "retry_at": None,
        }
    return {
        "ending": ending,
        "state": "backoff",
        "attempts": attempts,
        "retry_at": now + retry_delay(attempts),
    }


def wake_retry_at(claim: dict | None) -> float | None:
    """When an active claim in wake `backoff` for its current turn ending next
    becomes due, or None."""
    if not claim or not claim_is_active(claim):
        return None
    backoff = _backoff_for(claim.get("wake"), turn_ending(claim))
    return backoff["retry_at"] if backoff is not None else None


class Left(NamedTuple):
    """What a closed turn left owed on a page and the agent has not been reminded of
    since it last moved: the updates no start holds (`activity.answers_left`), the
    waiting own tasks nothing has in hand (`activity.due_own_tasks`), and the items it marked
    running that the running check hasn't asked about (`activity.marked_running`)."""

    updates: list[dict]
    own_tasks: list[dict]
    running: list[dict]


def left_owed(page: PageTransaction, work=None) -> Left | None:
    """What the claimant's closed turn left owed that a wake reminds it of, or None
    where there is nothing. Both between-turn watches (`session.watch_between_turns`)
    and unwatched turn-close wakes (`wake_pending_page`) read this one decision.

    Each item is named once since it last moved (`delivery.reminded`), so an agent
    that leaves it is reminded once rather than after every turn, and one it keeps
    running is asked about once however often it restates it. None on a page whose
    log this Leaf may not write (`event_contracts.write_refusal`), where nothing can
    record the reminder."""
    claim = page.active_claim
    if not turn_closed(claim) or write_refusal(page.page_dir):
        return None
    work = work or read_work(page.page_dir, page.events)
    state = work.activity_state()

    def fresh(ids: set[str]) -> bool:
        return not reminded(page.events, ids, claim["id"])

    left = Left(
        [item for item in answers_left(state) if fresh(item_ids(item))],
        [item for item in due_own_tasks(state) if fresh(item_ids(item))],
        [item for item in marked_running(state) if fresh(item["ids"])],
    )
    return left if any(left) else None


def record_reminder(page: PageTransaction, left: Left) -> None:
    """Record that the session was reminded of what `left` names, as the wake that
    names it is given (`delivery.reminded`)."""
    named = (
        {item["input"] for item in left.updates}
        | {item["id"] for item in left.own_tasks}
        | {item["id"] for item in left.running}
    )
    record_pickup(
        page, [event for event in page.events if event["id"] in named], reminder=True
    )


def left_line(page: PageTransaction, left: Left) -> str:
    """What a wake says of what the session's turn left owed: each update with what
    answers it and the user's words, and each own task with what the agent can do with
    it."""
    said = []
    if left.updates:
        inputs = {item["input"] for item in left.updates}
        said.append(
            f"your turn left {unanswered(left.updates, page.page_dir)}, and Leaf sees no "
            f"work of yours going on for {'it' if len(inputs) == 1 else 'them'}. What "
            "you say in the terminal doesn't reach the page, so if you want the user's "
            "word first, ask on the page."
        )
        said.append(
            quoted_input(
                page.page_dir,
                page.events,
                [event for event in page.events if event["id"] in inputs],
            )
        )
    if left.own_tasks:
        said.append(f"{own_task_choices(left.own_tasks, page.page_dir)}.")
    if left.running:
        now = datetime.now().astimezone()
        said.append(f"{running_check(left.running, page.page_dir, now)}.")
    return f"{page.page_dir}: {' '.join(filter(None, said))}"


def input_line(page: PageTransaction, inputs: list[dict]) -> str:
    """What a wake says of new input, whose delivery the prompt hook of the turn it
    opens carries: what the user said or chose in it (`delivery.quoted_input`). Where
    no hook carries it (`Harness.input_reaches`), or the last wake's didn't
    (`sessions.unanswered_wake`), the command that does. Where the last turn ended with
    no Stop, as Escape ends one, it says that the user waits for an answer: Claude Code
    tells the turn after an Escape that the user hasn't written since."""
    claim = page.active_claim
    harness = claim_harness(claim)
    reaches = harness is None or harness.input_reaches()
    live = harness.live_turn() if claim and harness and reaches else None
    arrives = "which arrives with this message"
    if not reaches:
        arrives = f"which `leaf wait {page.page_dir}` hands you"
    elif claim and unanswered_wake(claim, live):
        arrives += f"; if it didn't, `leaf wait {page.page_dir}` hands it to you"
    line = f"{page.page_dir} has new input, {arrives}."
    if quoted := quoted_input(page.page_dir, page.events, inputs):
        if live and live["state"] == "idle" and not turn_closed(claim):
            line += (
                " The user is waiting on the page for your answer, whatever you were"
                " stopped doing in the terminal."
            )
        line += f" {quoted}"
    return line


def _unwatched_input(page: PageTransaction) -> list[dict]:
    """The input a nudge wakes the claimant for, as a watch reads it
    (`session.watch_between_turns`), so that both count a wake by the same event."""
    work = read_work(page.page_dir, page.events)
    return wake_inputs(deliverable(page, work), work)


def _record_wake_failure(
    page_dir: Path, mark: str, harness_name: str, code: int, detail: str
) -> None:
    """Log an asynchronous wake failure in `observations.jsonl`, advance the
    claim's wake state for `mark` into exponential `backoff` (or terminal
    `failed` after `MAX_WAKE_ATTEMPTS`), avoiding both wedged turns and 2-second
    retry storms, and leave the session's other pages free to wake it."""
    with contextlib.suppress(OSError):
        record_observation(
            page_dir,
            {
                "source": "server",
                "type": "wake_failed",
                "harness": harness_name,
                "returncode": code,
                "detail": detail,
            },
        )
    with (
        contextlib.suppress(FileNotFoundError, OSError),
        PageTransaction(page_dir) as txn,
    ):
        if (claim := txn.claim) and (
            failed := mark_failed(claim.get("wake"), mark, now=time.time())
        ):
            txn.update_wake(failed)
            with flocked(session_lock_path(claim["id"])):
                if _woken_for(claim["id"], mark):
                    set_last_wake_locked(claim["id"], None)


def _woken_for(session_id: str, ending: str) -> bool:
    """Whether a watch or any page has already woken this session for this turn
    ending."""
    wake = last_wake(session_id)
    return wake is not None and wake["ending"] == ending


def _wake_unanswered(page: PageTransaction) -> bool:
    """Whether the last wake of the page's session opened no turn of Leaf's, as where
    Leaf's hooks fail, and the page's newest input has had no wake of its own. Another
    wake for the same input would go on without end."""
    claim = page.active_claim
    harness = claim_harness(claim)
    return bool(
        claim
        and harness
        and unanswered_wake(claim, harness.live_turn())
        and (inputs := _unwatched_input(page))
        and not input_wakes(claim["id"], str(page.page_dir), inputs[-1]["id"])
    )


def wake_page(page: PageTransaction, left: Left | None = None) -> bool:
    """Message the claimant of `page` when nothing else will carry its input, or what
    its turn `left` owed, and return whether a nudge was sent.

    Nothing carries it when no wait lease is held and the activity fold reads a
    nudge as due (`activity.nudge_due`): the claimant takes no input because its
    turn was seen to end, closed by Stop or interrupted as its harness's record
    says. An ending is nudged for once across the session (`sessions.last_wake`), so
    a user acting across pages queues one turn rather than several, and again only
    where nothing answered that wake, once for each page's newest input
    (`_wake_unanswered`), or, with bounded backoff, where sending failed.

    The caller's page lock keeps the claim's wake state fixed. The session lock
    spans the check, send and mark so two pages cannot both send before either
    records its nudge, and the nudge is dated before it is sent, so the turn it opens
    is newer."""
    claim, page_dir = page.active_claim, page.page_dir
    if not claim:
        return False
    mark = turn_ending(claim)
    if wait_is_live(page_dir, claim["id"]):
        return _skip_wake(page, claim)
    present, turn = claimant_reading(page_dir, page.events)
    if not nudge_due(present, turn):
        return _skip_wake(page, claim)
    if (harness := claim_harness(claim)) is None:
        return False
    with flocked(session_lock_path(claim["id"])):
        current = page.active_claim
        if current is None or turn_ending(current) != mark:
            return False
        at, now, wake = now_iso(), time.time(), claim.get("wake")
        if not _wake_unanswered(page) and (
            _woken_for(claim["id"], mark) or not wake_due(wake, mark, now)
        ):
            return _skip_wake(page, claim)
        harness_name = harness.name
        if not harness.nudge(
            lambda: (
                NUDGE_OPENING
                + (
                    left_line(page, left)
                    if left
                    else input_line(page, _unwatched_input(page))
                )
            ),
            title="Leaf: reminder" if left else "Leaf: new input",
            on_failure=lambda code, detail: _record_wake_failure(
                page_dir, mark, harness_name, code, detail
            ),
        ):
            if _backoff_for(wake, mark):
                page.update_wake(mark_failed(wake, mark, now=now, allow_backoff=True))
            return False
        page.update_wake(mark_nudged(wake, mark))
        set_last_wake_locked(claim["id"], {"at": at, "ending": mark})
    if inputs := _unwatched_input(page):
        count_input_wake(claim["id"], str(page_dir), inputs[-1]["id"])
    return True


def wake_pending_page(page_dir: Path, *, only_interrupted: bool = False) -> bool:
    """Nudge `page_dir`'s claimant when deliverable input or left-owed work
    (`left_owed`) can wake it.

    When `only_interrupted` is True, a turn already closed by Stop is left alone
    for harnesses that run a between-turn watch (Claude Code, Pi), whose watch wakes
    for what it left, unless the last wake went unanswered. A session resumed since its
    last turn has no watch yet, so it is woken as an interrupted one is: for input that
    never reached it, and not for what its last turn took and left, which the user may
    have stopped on purpose and their next prompt hands over. An unwatched harness
    (Antigravity) is nudged for the updates it owes an answer and due own tasks here too,
    as after its Stop (`hooks.py`), but not for the running check, which its Stop gives: a turn closed with none, as a cancel closes one,
    leaves the next prompt to list the item rather than starting a turn for it.
    A due backoff whose pending work has since settled clears itself so server
    refresh scheduling never retains a stale retry deadline."""
    with PageTransaction(page_dir) as page:
        claim = page.active_claim
        if claim is None:
            return False
        harness = claim_harness(claim)
        # Its record names no turn until one opens (`sessions.take_up_session`).
        resumed = claim["turn"] is None
        live = harness.live_turn() if harness else None
        if resumed and live and live["state"] == "busy":
            # The user's first prompt is on its way to the hook that hands the input over.
            return _skip_wake(page, claim)
        if (
            only_interrupted
            and turn_closed(claim)
            and not resumed
            and (harness is None or harness.watches_between_turns())
            and not _wake_unanswered(page)
        ):
            return _skip_wake(page, claim)
        work = read_work(page_dir, page.events)
        if wake_inputs(deliverable(page, work), work):
            return wake_page(page)
        left = None if resumed else left_owed(page, work)
        if left and (left.updates or left.own_tasks):
            return wake_page(page, Left(left.updates, left.own_tasks, []))
        return _skip_wake(page, claim)


def _wake_queued_locked(session_id: str) -> bool:
    record = session_record(session_id)
    if not session_live(record) or not turn_closed(record):
        return False
    if wait_is_live(None, session_id):
        return False
    told = waking(session_id)
    if not told:
        return False
    claims = [claim for claim in claim_records(session_id) if claim_is_active(claim)]
    ending = turn_ending(record)
    if _woken_for(session_id, ending):
        return False
    harness = next(
        (h for claim in claims if (h := claim_harness(claim)) is not None),
        None,
    )
    if harness is None or not harness.input_wakes():
        return False
    if not harness.nudge(
        lambda: NUDGE_OPENING + "\n".join(told),
        title="Leaf: notice",
    ):
        return False
    heard_locked(session_id, told)
    return True


def wake_queued(session_id: str) -> bool:
    """Nudge `session_id` with its queued waking lines (`agent_queue.waking`) when no
    live watch holds its session lease and its turn has closed.

    Reads only the session record and claim files (`claim_records`), never a page's
    log or layer, so it still wakes a session whose every held page is unreadable.
    Skips when the session was already woken for this turn ending (the incoming
    turn's prompt hook carries the lines) or when `Harness.input_wakes` is false."""
    with flocked(session_lock_path(session_id)):
        return _wake_queued_locked(session_id)


def queue_waking(session_id: str, lines: list[str]) -> bool:
    """Queue `lines` as waking (`agent_queue.waking`) and nudge `session_id` now if it
    is idle and unwatched (`wake_queued`)."""
    with flocked(session_lock_path(session_id)):
        queue_locked(session_id, lines, wake=True)
        return _wake_queued_locked(session_id)


def wake_session(session_id: str) -> None:
    """Nudge `session_id` for each page it holds whose input could wake it, and for
    any waking lines queued for the session (`wake_queued`), as admission would with
    no watch holding the lease, skipping a page gone or one this Leaf can't read
    (`refusals.PageUnreadable`)."""
    for page_dir in held_pages(session_id):
        with (
            contextlib.suppress(FileNotFoundError, PageUnreadable),
            reading_page(page_dir),
        ):
            wake_pending_page(page_dir)
    wake_queued(session_id)


def wake_interrupted(page_dir: Path, live: dict) -> None:
    """Recover an interrupted turn whose harness record turned `idle` with no
    watch holding its lease, or drive a due wake `backoff` retry even when the harness
    publishes no `live_turn` (`page_listing_publisher.PageListingPublisher.refresh`).

    No hook runs on an interrupt, so the page's server calls this whenever its
    live presence facts move or a backoff retry deadline arrives."""
    if live["listening"]:
        return
    claim, turn = page_claim(page_dir), live["live_turn"] or {}
    if turn.get("state") == "idle":
        wake_pending_page(page_dir, only_interrupted=True)
        return
    retry_at = wake_retry_at(claim)
    if retry_at is not None and time.time() >= retry_at:
        wake_pending_page(page_dir, only_interrupted=True)


def note_woken(session_id: str) -> None:
    """Record that `session_id` was woken for the ending of its turn, as a watch or a
    `leaf wait` exits to wake it, so its pages' servers do not also nudge it in the
    moment before the woken turn starts."""
    with flocked(session_lock_path(session_id)):
        if record := session_record(session_id):
            wake = {"at": now_iso(), "ending": turn_ending(record)}
            set_last_wake_locked(session_id, wake)
