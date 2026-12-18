# Compiled from margin_status.ts by build/typescript.mjs; edit that file.
"""Run the functions of margin_status.ts in a page."""

from typing import Any, Literal

from browser_sources import Document, call


def contribute_tones(page: Document) -> None:
    """One entry for each tone, on `#<tone>-target`, in the state and receipt stage the
    test sets next.
    """
    return call(page, "margin_status", "contributeTones")


def set_tone_state(page: Document, state: Any) -> None:
    return call(page, "margin_status", "setToneState", state)


def set_tone_receipt_stage(
    page: Document,
    stage: Literal["working", "delivered"] | None,
) -> None:
    return call(page, "margin_status", "setToneReceiptStage", stage)


def contribute_carrier(page: Document) -> None:
    """Edit and Cancel on `#bracket`, which fold the Thread control behind More."""
    return call(page, "margin_status", "contributeCarrier")


def carry_running_receipt_on_cancel(page: Document) -> None:
    """Cancel carries the running workflow's receipt, as the server served it."""
    return call(page, "margin_status", "carryRunningReceiptOnCancel")


def withdraw_carrier(page: Document) -> None:
    return call(page, "margin_status", "withdrawCarrier")


def contribute_receipt_probe(page: Document) -> None:
    """Edit on `#bracket` carrying the receipt of the work the agent has taken in, and
    Approve once `offerApproval` adds it.
    """
    return call(page, "margin_status", "contributeReceiptProbe")


def offer_approval(page: Document) -> None:
    return call(page, "margin_status", "offerApproval")


def contribute_shape_status(page: Document) -> None:
    """A status entry on `#outer`, whose package draws it on a registered surface."""
    return call(page, "margin_status", "contributeShapeStatus")
