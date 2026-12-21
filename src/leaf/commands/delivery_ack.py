"""`leaf delivery read` and `leaf delivery ack`: bounded reading and the canonical ack
through the transport that offered the delivery.

Reading the single or final part of `leaf delivery read` acknowledges it automatically
for pointer deliveries unless `--no-ack` is given (for read-only inspection);
`leaf delivery ack` acknowledges deliveries whose `ack` is `required` (`delivery.py`).

Confirmation proves the consumer is running even if its prompt hook failed, so it reads
the turn from the harness's own record where that names one no hook has yet
(`Harness.reconcile_turn`), as Codex's transcript does, and opens the session's turn
(`sessions.open_session_turn`) before it records anything. Where the
session's input travels through a delivery record its hooks offer from
(`Harness.delivery_ack == "record"`), a pointer is confirmed on that record, which
keeps the exact turn a hook offered it to (`codex.confirm_codex_pointer`); every other
delivery takes its page acks directly (`delivery.receive`). Explicit confirmation is
strict: a transferred page or an ended turn refuses rather than accepting a partial
ack. Hooks (`delivery.receive_held`) and Codex's provider acks
(`delivery.receive_batch`) observe an already-open turn instead.
"""

from pathlib import Path

from leaf.agents.delivery import (
    acting_on_delivery,
    delivery_reading,
    earlier_pickup,
    read_delivery,
    receive,
)
from leaf.base.findings import Finding, note
from leaf.base.harness import session_harness
from leaf.base.refusals import Refused
from leaf.base.sessions import open_session_turn, session_record


def receive_delivery(payload: dict) -> list[Path]:
    """Confirm a reader's complete input and record its entry into that turn."""
    harness = session_harness()
    if harness:
        harness.reconcile_turn({}, session_record(harness.session))
        open_session_turn(harness.session)
        if payload["acknowledge"] is None and harness.delivery_ack == "record":
            # The Codex transport registers its App Server's exit handler as it
            # loads, so only a session whose input it carries loads it.
            from leaf.agents.codex import confirm_codex_pointer

            return confirm_codex_pointer(harness.session, payload)
    return receive(payload, harness.session if harness else None)


def confirm_delivery(payload: dict) -> list[Path]:
    """Acknowledge `payload`, converting missing pages to `Refused`, and
    noting if an earlier turn of this session already picked it up."""
    try:
        received = receive_delivery(payload)
    except FileNotFoundError as error:
        raise Refused(str(error)) from error
    harness = session_harness()
    if harness and (repeat := earlier_pickup(payload, harness.session)):
        note(repeat)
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
