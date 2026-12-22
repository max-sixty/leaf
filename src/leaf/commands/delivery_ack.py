"""`leaf delivery read` and `leaf delivery ack`: reading a delivery and the canonical ack.

`leaf delivery read` acknowledges what it prints unless `--no-ack` is given (for
read-only inspection); `leaf delivery ack` acknowledges a delivery whose `ack` is
`required` (`delivery.py`).

Confirmation proves the consumer is running even if its prompt hook failed, so it reads
the turn from the harness's own record where that names one no hook has yet
(`Harness.reconcile_turn`), as Codex's transcript does, and opens the session's turn
(`sessions.open_session_turn`) before it records anything. Explicit confirmation is
strict: a transferred page refuses, and so does an ended turn, except where nothing
records the session's turns (`Harness.hooks_silent`), whatever the delivery's other pages
recorded (`delivery.receive`). A reading some pages recorded is still printed, with a
note of the refusal. Hooks (`delivery.receive_held`) and Codex's provider acks
(`codex.record_taken`) observe an already-open turn instead.
"""

from pathlib import Path

from leaf.agents.delivery import (
    PartlyReceived,
    earlier_pickup,
    presented,
    read_delivery,
    receive,
    recorded_delivery,
)
from leaf.base.findings import Finding, note
from leaf.base.harness import session_harness
from leaf.base.refusals import Refused
from leaf.base.sessions import open_session_turn


def receive_delivery(payload: dict) -> list[Path]:
    """Confirm a reader's complete input and record its entry into that turn."""
    harness = session_harness()
    if harness:
        harness.reconcile_turn({}, None)
        open_session_turn(harness.session)
        return receive(payload, harness.session, unseen=harness.hooks_silent())
    return receive(payload, None)


def confirm_delivery(payload: dict) -> list[Path]:
    """Acknowledge `payload`, converting missing pages to `Refused`, and
    noting if an earlier turn of this session already picked it up."""
    refusal = None
    try:
        received = receive_delivery(payload)
    except FileNotFoundError as error:
        raise Refused(str(error)) from error
    except PartlyReceived as error:
        received, refusal = error.pages, error
    harness = session_harness()
    if harness and (repeat := earlier_pickup(payload, harness.session, received)):
        note(repeat)
    if refusal:
        raise refusal
    return received


def cmd_delivery_read(delivery_id: str, *, no_ack: bool = False) -> dict:
    """The delivery as its pages now read, acknowledged unless `no_ack` is set. It
    leaves out a page that refuses the ack, as one another session has taken, since
    nothing on it is this reader's to answer."""
    payload = read_delivery(delivery_id)
    if no_ack:
        return presented(
            payload,
            f"Acknowledge this delivery with `leaf delivery ack {delivery_id}` before "
            "handling its input.",
        )
    try:
        received = confirm_delivery(payload)
    except PartlyReceived as error:
        received = error.pages
        note(
            Finding(
                "delivery-partly-acknowledged",
                values={"delivery": delivery_id, "refusal": str(error)},
            )
        )
    except Refused as error:
        raise Refused(f"{error}; pass `--no-ack` to read without confirming") from error
    else:
        note(Finding("delivery-acknowledged", values={"delivery": delivery_id}))
    batches = [b for b in payload["batches"] if Path(b["page"]) in received]
    return presented({**payload, "batches": batches})


def cmd_delivery_ack(delivery_id: str) -> dict:
    """Accept the reader's attestation that the delivery reached its context, and
    return the delivery's id and `ack` as `delivery read` names them. A page the
    delivery names that has gone refuses it in the system's own words. A delivery an
    earlier turn already picked up is noted as a repeat (`delivery.earlier_pickup`)."""
    confirm_delivery(recorded_delivery(delivery_id))
    return {"id": delivery_id, "ack": "confirmed"}
