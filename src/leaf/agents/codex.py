"""Handing a Codex task the input its pages hold: what waits there, the page writes once
Codex has it, and the start of a delivery's turn on an App Server the caller drives.

What waits is read from the pages' logs each time (`delivery.deliverable`), and what was
handed over is their `pickup` and `ack` events, so Codex keeps no account of its own.
Input the agent has read or answered by any route is no longer waiting, whoever looks
next. Codex's hooks hand it into a running turn as every harness's do
(`hook_transport.carry_turn`), and what they handed over is confirmed by the task's
transcript (`delivery.confirm_entered`). Between turns the adapter offers it
(`codex_adapter.py`), and the website's host starts a turn with it
(`worker/leaf_website`).

A website delivery enters its turn as a `leaf_delivery` tool output
(`app_server_turn_start_params`), which adds no user message to the task's transcript.
`start_app_server_delivery` sends `turn/start` with the delivery id as
`clientUserMessageId`.
"""

from dataclasses import dataclass, field
from pathlib import Path

from leaf.agents.delivery import (
    batch_data,
    deliverable,
    inline_context,
    receive_batch,
    record_delivery,
    record_pickup,
    select_pickups,
    wake_inputs,
)
from leaf.agents.presence import read_work
from leaf.base.harnesses.base import Harness
from leaf.base.leases import serving_locked
from leaf.base.refusals import PageUnreadable, Refused
from leaf.base.sessions import session_record, start_session_turn
from leaf.records.transaction import (
    ClaimTransition,
    PageTransaction,
    held_pages,
    reading_page,
    restore_page_claim,
)
from leaf.records.work_state import WorkState


def app_server_turn_start_params(thread_id: str, payload: dict) -> dict:
    """Build the one App Server request shape for a Leaf delivery turn."""
    return {
        "threadId": thread_id,
        "clientUserMessageId": payload["id"],
        "input": [],
        "toolOutput": {
            "name": "leaf_delivery",
            "output": inline_context(payload),
        },
        "turnTrigger": "leaf",
    }


def start_app_server_delivery(send, thread_id: str, payload: dict) -> dict:
    """Start one delivery's turn on an idle thread, and return the admitted
    lifecycle publication, whose turn names the provider id.

    `send(method, params)` is the client's request on its own connection, under
    its own request ids. The task thread id is the Leaf session id. Immediately
    before the request, this boundary captures its epoch; the returned identity
    is adopted only against that epoch or its own synchronous provider prompt.

    A start that names no turn, or that a newer session epoch overtook, raises
    `RuntimeError`. A turn carrying this delivery may be running all the same, and the
    client decides what that means for the turn it may have made.
    """
    try:
        expected = session_record(thread_id)
        started = send("turn/start", app_server_turn_start_params(thread_id, payload))
    # An interrupt mid-request passes through unwrapped, so it ends the process
    # rather than reading as a start to retry.
    except Exception as error:
        raise RuntimeError(
            f"the Codex App Server turn was not acknowledged: {error}"
        ) from error
    turn_id = (started.get("turn") or {}).get("id")
    if not turn_id:
        raise RuntimeError("Codex App Server returned no turn id")
    admitted = start_session_turn(thread_id, turn_id, expected)
    if admitted is None:
        raise RuntimeError("a newer session epoch superseded the provider start")
    return admitted


@dataclass(frozen=True)
class PreparedDelivery:
    """One delivery and its claim transition for rollback."""

    payload: dict
    claim_transition: ClaimTransition | None = field(
        default=None, compare=False, repr=False
    )


def needs_turn(
    page: PageTransaction, batch: list[dict], work: WorkState, session_id: str
) -> bool:
    """Whether some of `batch`, what waits on the page, should start a turn
    (`delivery.wake_inputs`) that Codex's queue holds no message for yet. A queued input
    stays unread until a turn reads it, however long Codex keeps the message or if it
    loses it, and the next turn's hooks hand it over. A second message would only open a
    second turn on it."""
    queued = {
        event_id
        for pickup in select_pickups(page.events, phase="queued")
        if pickup["session"] == session_id
        for event_id in pickup["events"]
    }
    return any(event["id"] not in queued for event in wake_inputs(batch, work))


def waiting_delivery(session_id: str) -> dict | None:
    """Record a delivery of what waits on every page the session holds, or None where
    none of it should start a turn (`needs_turn`)."""
    batches = []
    wakes = False
    for page_dir in held_pages(session_id):
        try:
            with reading_page(page_dir), PageTransaction(page_dir) as page:
                if page.active_claim is None or page.active_claim["id"] != session_id:
                    continue
                work = read_work(page_dir, page.events)
                if batch := deliverable(page, work):
                    batches.append(batch_data(page_dir, page, batch, work=work))
                    wakes = wakes or needs_turn(page, batch, work, session_id)
        except (FileNotFoundError, PageUnreadable):
            # A page this Leaf can't read is the hooks' to name (`hook_transport`).
            continue
    return record_delivery(batches) if wakes else None


def record_taken(payload: dict, session_id: str, turn: str | None) -> list[Path]:
    """Record on each page of `payload` that Codex has its batch, in `turn` or, where
    None, in its queue, and return the pages that took the record. Only a turn has read
    the batch, so only a turn's record acknowledges it. A page that has gone
    or changed hands since takes none. Recording it again writes nothing new, so a
    caller whose writes were cut short repeats the whole."""
    taken = []
    for batch in payload["batches"]:
        page_dir = Path(batch["page"])
        try:
            with (
                PageTransaction(page_dir) as page,
                receive_batch(
                    page, batch, session_id=session_id, confirm=turn is not None
                ) as events,
            ):
                record_pickup(
                    page,
                    events,
                    phase="opened" if turn else "queued",
                    session=session_id,
                    turn=turn,
                )
        except (FileNotFoundError, Refused):
            continue
        taken.append(page_dir)
    return taken


def delivery_owed_updates(payload: dict) -> list[dict]:
    """Every update in one delivery that owed an answer when it was made, whatever answer
    it takes."""
    return [
        {"page": batch["page"], "responds": event["id"]}
        for batch in payload["batches"]
        for event in batch["events"]
        if "answer" in event
    ]


def prepare_codex_delivery(page_dir: Path, harness: Harness) -> PreparedDelivery:
    """Claim PAGE and record the input an embedded task's turn starts with, in log order,
    under the page's serving lock, as every claim is
    (`PageTransaction.publishing_claim`). The host starts a turn only on a thread that
    runs none, so this includes what a hook handed an earlier turn that never read it.
    Input asks for an answer only while one is still owed."""
    transition = None
    try:
        with serving_locked(page_dir), PageTransaction(page_dir) as page:
            transition = page.take_claim(harness)
            batch = deliverable(page)
            if not batch:
                raise RuntimeError("the page has no Leaf input to deliver")
            payload = record_delivery([batch_data(page_dir, page, batch)])
            return PreparedDelivery(payload, transition)
    except BaseException:
        restore_page_claim(page_dir, transition)
        raise
