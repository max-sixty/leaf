"""`leaf delivery read` and `leaf delivery ack`: bounded reading and the canonical ack.

Reading the single or final part of `leaf delivery read` acknowledges it automatically
for pointer deliveries unless `--no-ack` is given (for read-only inspection);
`leaf delivery ack` acknowledges deliveries whose `ack` is `required` (`delivery.py`).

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
    acting_on_delivery,
    delivery_reading,
    earlier_pickup,
    read_delivery,
    receive,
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


def cmd_delivery_read(delivery_id: str, *, part: int = 1, no_ack: bool = False) -> dict:
    """Bounded immutable input, acknowledging the single or final part
    of a pointer delivery unless `no_ack` is set."""
    payload = read_delivery(delivery_id)
    acting_on_delivery(payload)
    reading = delivery_reading(payload, part=part, confirm=not no_ack)
    if reading["ack"] == "confirmed":
        try:
            confirm_delivery(payload)
        except PartlyReceived as error:
            note(
                Finding(
                    "delivery-partly-acknowledged",
                    values={"delivery": payload["id"], "refusal": str(error)},
                )
            )
            return reading
        except Refused as error:
            raise Refused(
                f"{error}; pass `--no-ack` to read without confirming"
            ) from error
        note(Finding("delivery-acknowledged", values={"delivery": payload["id"]}))
    return reading


def cmd_delivery_ack(delivery_id: str) -> dict:
    """Accept the reader's attestation that every part reached its context, and
    return the delivery's id and `ack` as `delivery read` names them. A page the
    delivery names that has gone refuses it in the system's own words. A delivery an
    earlier turn already picked up is noted as a repeat (`delivery.earlier_pickup`)."""
    payload = read_delivery(delivery_id)
    acting_on_delivery(payload)
    confirm_delivery(payload)
    return {"id": payload["id"], "ack": "confirmed"}
