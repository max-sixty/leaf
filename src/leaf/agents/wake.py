"""Canonical wake and interrupt-recovery policy for unwatched sessions.

Owns every nudge sent when no live wait lease covers a session's turn ending,
and shares the claim's `wake` state machine (`wake_due`, `mark_nudged`,
`mark_failed`, `wake_retry_at`) with between-turn watches (`note_woken`) so
admission and watches never double-wake one turn incarnation, and failed
asynchronous wakes back off exponentially to a terminal `failed` state rather
than looping on every server tick.
"""

from __future__ import annotations

import contextlib
import time
from pathlib import Path

from leaf.agents.delivery import deliverable, quoted_input, reminded, wake_inputs
from leaf.agents.presence import claimant_reading, read_work, turn_ending
from leaf.base.detached import retry_delay
from leaf.base.harness import claim_harness
from leaf.base.leases import wait_is_live
from leaf.base.refusals import PageUnreadable, reading_page
from leaf.base.service import claim_is_active, claim_records, page_claim
from leaf.base.sessions import turn_closed
from leaf.log.interaction_log import note as record_observation
from leaf.records.activity import (
    due_todos,
    nudge_due,
)
from leaf.records.activity import (
    left_owed as owed_updates,
)
from leaf.records.event_contracts import write_refusal
from leaf.records.transaction import PageTransaction, owned_pages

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


def _clear_backoff(page: PageTransaction, ending: str) -> None:
    """Drop a `backoff` wake on `page`'s claim while it still targets `ending`."""
    page.clear_wake(lambda cur: _backoff_for(cur, ending) is not None)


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


def left_owed_page(page: PageTransaction, work=None) -> tuple[list[dict], list[dict]]:
    """The updates and active to-dos the claimant's closed turn left owed and no
    prompt has named since their newest progress (`activity.left_owed`,
    `activity.due_todos`, `delivery.reminded`).

    Returned as `(update_events, todo_events)` in log order. Both between-turn
    watches (`session.watch_between_turns`) and unwatched turn-close wakes
    (`wake_pending_page`) read this one decision.

    None on a page whose log this Leaf may not write
    (`event_contracts.write_refusal`): a reminder wakes a turn only where its prompt
    can record naming the items (`hook_transport.pick_up_acknowledged`), or each
    turn it woke would wake the next."""
    if not turn_closed(page.active_claim) or write_refusal(page.page_dir):
        return [], []
    work = work or read_work(page.page_dir, page.events)
    state = work.activity_state()

    def is_reminded(item_id: str, since_seq: int) -> bool:
        return reminded(page.events, item_id, since_seq=since_seq)

    by_id = {event["id"]: event for event in page.events}
    updates = [
        by_id[obligation["input"]]
        for obligation in owed_updates(state, is_reminded)
        if obligation["input"] in by_id
    ]
    todos = [
        by_id[todo["id"]]
        for todo in due_todos(state, is_reminded)
        if todo["id"] in by_id
    ]
    return updates, todos


def _unwatched_input(page: PageTransaction) -> str:
    """What the user said or chose in the input a nudge carries, quoted lazily
    only when the claimant's harness has a message to put it in."""
    work = read_work(page.page_dir, page.events)
    inputs = wake_inputs(deliverable(page, work), work)
    return quoted_input(page.page_dir, page.events, inputs)


def _record_wake_failure(
    page_dir: Path, mark: str, harness_name: str, code: int, detail: str
) -> None:
    """Log an asynchronous wake failure in `observations.jsonl` and advance the
    claim's wake state for `mark` into exponential `backoff` (or terminal
    `failed` after `MAX_WAKE_ATTEMPTS`), avoiding both wedged turns and 2-second
    retry storms."""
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
        txn.update_wake(lambda current: mark_failed(current, mark, now=time.time()))


def _sibling_nudged(session_id: str, page_dir: Path, ending: str) -> bool:
    """Whether another claim held by `session_id` already stands `nudged` for
    `ending`."""
    target = page_dir.resolve()
    for sibling in claim_records(session_id):
        if Path(sibling["page"]).resolve() == target:
            continue
        wake = sibling.get("wake")
        if wake is not None and wake["ending"] == ending and wake["state"] == "nudged":
            return True
    return False


def wake_page(page: PageTransaction, *, kind: str = "input") -> bool:
    """Message the claimant of `page` when nothing else will carry its input, at
    most once per ending of its turn across the session's pages (with bounded
    backoff on async failure), and return whether a nudge was sent.

    Nothing carries it when no wait lease is held and the activity fold reads a
    nudge as due (`activity.nudge_due`): the claimant takes no input because its
    turn was seen to end, closed by Stop or interrupted as its harness's record
    says. Each ending gets one nudge across the session (`wake`, checked against
    sibling claims), so a user acting across pages queues one turn rather than
    several, while a turn interrupted again after a new prompt is messaged again.

    Quotes the pending input lazily only when the claimant's harness accepts a
    nudge, so a nudge for owed work goes out with no new page input. Runs under the
    page's lock so `update_wake` is exact."""
    claim, page_dir = page.active_claim, page.page_dir
    if not claim:
        return False
    mark = turn_ending(claim)
    now = time.time()
    in_due_backoff = _due_backoff(claim.get("wake"), mark, now)
    if wait_is_live(page_dir, claim["id"]):
        if in_due_backoff:
            _clear_backoff(page, mark)
        return False
    present, turn = claimant_reading(page_dir, page.events)
    if not nudge_due(present, turn):
        if in_due_backoff:
            _clear_backoff(page, mark)
        return False
    if _sibling_nudged(claim["id"], page_dir, mark):
        if in_due_backoff:
            _clear_backoff(page, mark)
        return False
    if (
        not wake_due(claim.get("wake"), mark, now)
        or (harness := claim_harness(claim)) is None
    ):
        return False
    harness_name = harness.name
    if not harness.nudge(
        page_dir,
        lambda: _unwatched_input(page),
        kind=kind,
        on_failure=lambda code, detail: _record_wake_failure(
            page_dir, mark, harness_name, code, detail
        ),
    ):
        if in_due_backoff:
            page.update_wake(
                lambda cur: mark_failed(cur, mark, now=now, allow_backoff=True)
            )
        return False
    page.update_wake(lambda current: mark_nudged(current, mark))
    return True


def wake_pending_page(page_dir: Path, *, only_interrupted: bool = False) -> bool:
    """Nudge `page_dir`'s claimant when deliverable input or left-owed work
    (owed updates or stalled to-dos) can wake it.

    When `only_interrupted` is True, a turn already closed by Stop is left alone
    for harnesses that run a between-turn watch (Claude Code, Pi). Unwatched
    harnesses (Antigravity) rely on server presence polling to notice when
    post-Stop background work turns idle, so they still wake for left-owed work.
    A due backoff whose pending work has since settled clears itself so server
    refresh scheduling never retains a stale retry deadline."""
    with PageTransaction(page_dir) as page:
        claim = page.active_claim
        if claim is None:
            return False
        mark = turn_ending(claim)
        due_backoff = _due_backoff(claim.get("wake"), mark, time.time())

        def settle_backoff() -> bool:
            if due_backoff:
                _clear_backoff(page, mark)
            return False

        harness = claim_harness(claim)
        if only_interrupted and turn_closed(claim):
            if harness is None or harness.watches_between_turns():
                return settle_backoff()
        work = read_work(page_dir, page.events)
        if wake_inputs(deliverable(page, work), work):
            return wake_page(page, kind="input")
        updates, todos = left_owed_page(page, work)
        if updates:
            return wake_page(page, kind="owed")
        if todos:
            return wake_page(page, kind="due")
        return settle_backoff()


def wake_session(session_id: str) -> None:
    """Nudge `session_id` for each page it holds whose input could wake it, as
    admission would with no watch holding the lease, skipping a page gone or one
    this Leaf can't read (`refusals.PageUnreadable`)."""
    for page_dir in owned_pages(session_id):
        with contextlib.suppress(FileNotFoundError, PageUnreadable), reading_page():
            wake_pending_page(page_dir)


def wake_interrupted(page_dir: Path, live: dict) -> None:
    """Recover an interrupted turn whose harness record turned `idle` with no
    watch holding its lease, or drive a due wake `backoff` retry even when the
    harness publishes no `live_turn` (`server_rows.RowPublisher.refresh`).

    No hook runs on an interrupt, so the page's server calls this whenever its
    live presence facts move or a backoff retry deadline arrives."""
    if live["listening"]:
        return
    if (live["live_turn"] or {}).get("state") == "idle":
        wake_pending_page(page_dir, only_interrupted=True)
        return
    retry_at = wake_retry_at(page_claim(page_dir))
    if retry_at is not None and time.time() >= retry_at:
        wake_pending_page(page_dir, only_interrupted=True)


def note_woken(session_id: str) -> None:
    """Mark each page `session_id` holds as nudged for the ending of its turn,
    as a background watch exits to wake the session, so admission does not also
    nudge it in the moment before the woken turn starts."""
    for page_dir in owned_pages(session_id):
        with contextlib.suppress(FileNotFoundError), PageTransaction(page_dir) as page:
            if claim := page.active_claim:
                mark = turn_ending(claim)
                page.update_wake(lambda current, m=mark: mark_nudged(current, m))
