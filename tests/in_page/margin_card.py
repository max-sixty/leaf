# Compiled from margin_card.ts by build/typescript.mjs; edit that file.
"""Run the functions of margin_card.ts in a page."""

from typing import Any

from browser_sources import Document, Element, call


def card_scroller(page: Document) -> str | None:
    """Which box scrolls the open margin card's words: its transcript, the page, or the
    class of whatever else does.
    """
    return call(page, "margin_card", "cardScroller")


def record_region_shifts(page: Document) -> None:
    """Start recording the reading regions each shift moves, by id; a shift of the
    page's band, which moves no region, records nothing.
    """
    return call(page, "margin_card", "recordRegionShifts")


def region_shifts(page: Document) -> list[str]:
    """The regions shifts have moved since `recordRegionShifts`."""
    return call(page, "margin_card", "regionShifts")


def fail_draft(box: Element, words: str) -> None:
    """Fail the draft `box` belongs to, as the server refusing its writing place would."""
    return call(box, "margin_card", "failDraft", words)


def room_beside(card: Element) -> dict[str, Any]:
    """The window's room beside `card`, 8px in from its edges, across the card's width."""
    return call(card, "margin_card", "roomBeside")
