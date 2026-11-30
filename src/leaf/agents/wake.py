"""Canonical wake and interrupt-recovery policy for unwatched sessions.

Owns every nudge sent when no live wait lease covers a session's turn ending,
and shares the `messaged_ending` deduplication mark (`note_woken`) with
between-turn watches so admission and watches never double-wake one ending.
"""

from __future__ import annotations

import contextlib
from pathlib import Path
from typing import TYPE_CHECKING

from leaf.agents.delivery import deliverable, quoted_input, wake_inputs
from leaf.agents.presence import claimant_reading, read_work, turn_ending
from leaf.base.harness import claim_harness
from leaf.base.leases import wait_is_live
from leaf.base.state import turn_closed
from leaf.records.activity import nudge_due
from leaf.records.transaction import PageTransaction, owned_pages

if TYPE_CHECKING:
    from leaf.base.harnesses.base import WakeChannel
    from leaf.records.work_state import WorkState


def _unwatched_input(page: PageTransaction) -> str:
    """What the user said or chose in the input a nudge carries, quoted lazily
    only when the claimant's harness has a message to put it in."""
    work = read_work(page.page_dir, page.events)
    inputs = wake_inputs(deliverable(page, work), work)
    return quoted_input(page.page_dir, page.events, inputs)


def wake_page(
    page: PageTransaction,
    *,
    inputs: list[dict] | None = None,
    work: WorkState | None = None,
) -> bool:
    """Message the claimant of `page` when nothing else will carry its input, at
    most once per ending of its turn, and return whether a nudge was sent.

    Nothing carries it when no wait lease is held and the activity fold reads a
    nudge as due (`activity.nudge_due`): the claimant takes no input because its
    turn was seen to end, closed by Stop or interrupted as its harness's record
    says. Each ending gets one nudge per page (`messaged_ending`), so a user
    ticking several boxes queues one turn rather than several, while a turn
    interrupted again after a new prompt is messaged again.

    Callers that already folded `work` and `inputs` pass them so the nudge
    reuses them without reading the page again. Admission and the clerk omit
    them: the clerk can wake a session for a queued finding even with no new
    page input, and admission quotes lazily only when the harness accepts a
    nudge. Runs under the page's lock so `note_messaged` is exact."""
    claim, page_dir = page.active_claim, page.page_dir
    if not claim or wait_is_live(page_dir, claim["id"]):
        return False
    present, turn = claimant_reading(
        page_dir, page.events, present=work.presence if work is not None else None
    )
    mark = turn_ending(claim)
    if (
        not nudge_due(present, turn)
        or claim.get("messaged_ending") == mark
        or (harness := claim_harness(claim)) is None
    ):
        return False
    quote = (
        (lambda: quoted_input(page_dir, page.events, inputs))
        if inputs is not None
        else (lambda: _unwatched_input(page))
    )
    if not harness.nudge(page_dir, quote):
        return False
    page.note_messaged(mark)
    return True


def wake_pending_page(page_dir: Path, *, only_interrupted: bool = False) -> bool:
    """Nudge `page_dir`'s claimant when deliverable input can wake it.

    When `only_interrupted` is True, a turn already closed by Stop is left alone:
    Stop starts its own watch (or calls `wake_after_turn` on a push harness), so
    server-polled interrupt recovery only acts on an open turn whose harness
    record turned idle without a Stop hook."""
    with PageTransaction(page_dir) as page:
        claim = page.active_claim
        if claim is None or (only_interrupted and turn_closed(claim)):
            return False
        work = read_work(page_dir, page.events)
        inputs = wake_inputs(deliverable(page, work), work)
        if not inputs:
            return False
        return wake_page(page, inputs=inputs, work=work)


def wake_session(session_id: str) -> None:
    """Nudge `session_id` for each page it holds whose input could wake it, as
    admission would with no watch holding the lease."""
    for page_dir in owned_pages(session_id):
        with contextlib.suppress(FileNotFoundError):
            wake_pending_page(page_dir)


def wake_after_turn(session_id: str, channel: WakeChannel) -> None:
    """Wake `session_id` after Stop closes its turn when its wake channel is
    `"push"` rather than a background watch."""
    if channel == "push":
        wake_session(session_id)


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
