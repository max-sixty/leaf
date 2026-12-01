"""Canonical wake and interrupt-recovery policy for unwatched sessions.

Owns every nudge sent when no live wait lease covers a session's turn ending,
and shares the `messaged_ending` deduplication mark (`note_woken`) with
between-turn watches so admission and watches never double-wake one ending.
"""

from __future__ import annotations

import contextlib
from pathlib import Path

from leaf.agents.delivery import deliverable, quoted_input, reminded, wake_inputs
from leaf.agents.presence import claimant_reading, read_work, turn_ending
from leaf.base.harness import claim_harness
from leaf.base.leases import wait_is_live
from leaf.base.sessions import turn_closed
from leaf.log.interaction_log import note as record_observation
from leaf.records.activity import (
    left_owed as owed_updates,
)
from leaf.records.activity import (
    nudge_due,
    stalled_todos,
)
from leaf.records.transaction import PageTransaction, owned_pages


def left_owed_page(page: PageTransaction, work=None) -> tuple[list[dict], list[dict]]:
    """The updates and stalled to-dos the claimant's closed turn left owed and no
    prompt has named since their newest progress (`activity.left_owed`,
    `activity.stalled_todos`, `delivery.reminded`).

    Returned as `(update_events, todo_events)` in log order. Both between-turn
    watches (`session.watch_between_turns`) and unwatched turn-close wakes
    (`wake_pending_page`) read this one decision."""
    if not turn_closed(page.active_claim):
        return [], []
    work = work or read_work(page.page_dir, page.events)
    state = {**work.presence, "activity": work.activity}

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
        for todo in stalled_todos(state, is_reminded)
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
    """Log an asynchronous wake failure in `observations.jsonl` and release
    `messaged_ending` if still stamped for `mark`, so a failed wake (such as a
    revoked CSRF token) does not wedge later nudges for the same turn ending."""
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
        txn.clear_messaged(mark)


def wake_page(page: PageTransaction, *, kind: str = "input") -> bool:
    """Message the claimant of `page` when nothing else will carry its input, at
    most once per ending of its turn, and return whether a nudge was sent.

    Nothing carries it when no wait lease is held and the activity fold reads a
    nudge as due (`activity.nudge_due`): the claimant takes no input because its
    turn was seen to end, closed by Stop or interrupted as its harness's record
    says. Each ending gets one nudge per page (`messaged_ending`), so a user
    ticking several boxes queues one turn rather than several, while a turn
    interrupted again after a new prompt is messaged again.

    Quotes the pending input lazily only when the claimant's harness accepts a
    nudge, so the clerk can wake a session for a queued finding even with no new
    page input. Runs under the page's lock so `note_messaged` is exact."""
    claim, page_dir = page.active_claim, page.page_dir
    if not claim or wait_is_live(page_dir, claim["id"]):
        return False
    present, turn = claimant_reading(page_dir, page.events)
    mark = turn_ending(claim)
    if (
        not nudge_due(present, turn)
        or claim.get("messaged_ending") == mark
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
        return False
    page.note_messaged(mark)
    return True


def wake_pending_page(page_dir: Path, *, only_interrupted: bool = False) -> bool:
    """Nudge `page_dir`'s claimant when deliverable input or left-owed work
    (owed updates or stalled to-dos) can wake it.

    When `only_interrupted` is True, a turn already closed by Stop is left alone
    for harnesses that run a between-turn watch (Claude Code, Pi). Unwatched
    harnesses (Antigravity) rely on server presence polling to notice when
    post-Stop background work turns idle, so they still wake for left-owed work."""
    with PageTransaction(page_dir) as page:
        claim = page.active_claim
        if claim is None:
            return False
        harness = claim_harness(claim)
        if only_interrupted and turn_closed(claim):
            if harness is None or harness.watches_between_turns():
                return False
        work = read_work(page_dir, page.events)
        if wake_inputs(deliverable(page, work), work):
            return wake_page(page, kind="input")
        updates, todos = left_owed_page(page, work)
        if updates:
            return wake_page(page, kind="owed")
        if todos:
            return wake_page(page, kind="stalled")
        return False


def wake_session(session_id: str) -> None:
    """Nudge `session_id` for each page it holds whose input could wake it, as
    admission would with no watch holding the lease."""
    for page_dir in owned_pages(session_id):
        with contextlib.suppress(FileNotFoundError):
            wake_pending_page(page_dir)


def wake_interrupted(page_dir: Path, live: dict) -> None:
    """Recover an interrupted turn whose harness record turned `idle` with no
    watch holding its lease (`server_rows.RowPublisher.refresh`).

    No hook runs on an interrupt, so the page's server calls this whenever its
    live presence facts move. Input that arrived while the interrupted turn ran,
    or hook context that never reached the model (`delivery.deliverable`), is
    nudged once per turn ending."""
    if (live["live_turn"] or {}).get("state") == "idle" and not live["listening"]:
        wake_pending_page(page_dir, only_interrupted=True)


def note_woken(session_id: str) -> None:
    """Mark each page `session_id` holds as messaged for the ending of its turn,
    as a background watch exits to wake the session, so admission does not also
    nudge it in the moment before the woken turn starts."""
    for page_dir in owned_pages(session_id):
        with contextlib.suppress(FileNotFoundError), PageTransaction(page_dir) as page:
            if claim := page.active_claim:
                page.note_messaged(turn_ending(claim))
