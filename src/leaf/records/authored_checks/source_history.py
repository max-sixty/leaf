"""Read revision predecessors and relocate anchors after authored edits.

Revisions may change or remove any historical subject. A thread follows its
surviving element when its passage or part disappears, and detaches when its
element leaves the authored page. A decision that hides an element, as an accepted
suggestion hides the words it replaces, moves no thread, since undoing the decision
shows the element again. The original anchor remains in the append-only log.

A passage disappears where the file's reading of the predecessor finds the quote's
words and the candidate's finds none (`anchor_capture.copies`). The reading only
approximates the drawn page. Words it still finds but the page no longer shows once
stand on their element in the browser all the same (`resolveAnchor`), and words the
page still shows where the reading finds none, as after an edit that splits a word
across two inline elements, move with the rest. The move makes the fallback durable,
so neither a later revision that says the words again nor a copy the reading doesn't
hold, such as a code block's, takes the thread, and it tells the agent
(`relocated-anchor`). A quote the reading never found gets no move,
and follows its words to the one copy a later revision shows.
"""

from functools import cache
from pathlib import Path
from typing import NamedTuple

from leaf.base.files import latest_revision
from leaf.log.events import build_threads
from leaf.log.projection import page_reading
from leaf.source.anchor_capture import copies
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import visual_parts
from leaf.source.revision_artifact import RevisionArtifact, read_revision
from leaf.source.structure import SourceDocument


class Transition(NamedTuple):
    """The live revision a source is checked against, and the number the source would
    take. A page keeps its last check, so this names the live revision rather than
    holding its reading, which `read_revision` keeps and replaces."""

    # 0 where none is live.
    active: int
    candidate: int
    # The candidate's captured artifact is the active revision's: its transition
    # was checked when that revision activated.
    unchanged: bool


# What an unreadable source is read as.
EMPTY_READING = SourceReading(SourceDocument(""), {})
# The transition to a first revision, or of an unreadable source.
FIRST_REVISION = Transition(0, 1, False)


def revision_moves(
    page_dir: Path, events: list, reading: SourceReading, revision: Transition
) -> dict[str, dict | None]:
    """Where a revision leaves each open thread whose authored anchor no longer
    survives, by the thread's id: on its element, or None where that is gone too.

    A surviving element is a precise fallback the document supplies. A dropped
    element detaches instead of guessing a different subject. Data-backed and
    runtime-produced passages stay with their own coordinate resolvers.
    """
    # A logged action may retire a passage within the same authored revision, but
    # another action can restore it. Only an authored revision transition may
    # record a permanent move.
    if revision.unchanged or not revision.active:
        return {}
    previous = page_reading(
        read_revision(page_dir, revision.active), events, revision.active
    )
    current = page_reading(reading, events, revision.candidate)

    # Each reading holds its passages, so a stamp's second look at the same
    # candidate, and the next activation's look at this one as its predecessor,
    # walk neither page again. Only a thread a revision may have moved asks.
    def passages(page):
        return cache(lambda: page.reading.decided_passages(**page.logged_words))

    previous_passages, current_passages = passages(previous), passages(current)
    moves = {}
    for thread in build_threads(events, previous.within).values():
        anchor = thread["anchor"]
        if thread["resolved"] or not anchor:
            continue
        element = anchor.get("element")
        # Thread markup and generated widget identities are not authored element
        # removals. Their own owners retain their coordinate and lifecycle.
        if element and element not in previous.document.ids:
            continue
        surviving = element in current_passages().enclosing
        # A selection captured as detached names no copy to lose.
        quoted = anchor.get("quote") and not (
            anchor.get("source") or anchor.get("datum") or anchor.get("detached")
        )
        if surviving and anchor.get("part"):
            part = anchor["part"]
            missing = part in visual_parts(
                previous.document.by_id.get(element, {}), previous.registry
            ) and part not in visual_parts(
                current.document.by_id.get(element, {}), current.registry
            )
        elif quoted and (surviving or not element):
            missing = bool(
                copies(previous_passages(), anchor["quote"], element)
            ) and not copies(current_passages(), anchor["quote"], element)
        else:
            missing = bool(element) and not surviving
        if missing:
            moves[thread["id"]] = {"element": element} if surviving else None
    return moves


def undrawn(
    page_dir: Path, events: list, reading: SourceReading, revision: Transition
) -> list[str]:
    """The comments whose drawing a revision takes off the page, resolved ones
    included, since the user can reopen a thread."""
    if revision.unchanged or not revision.active:
        return []
    before = read_revision(page_dir, revision.active).document
    ended = {comment for event in events for comment in event.get("undrawn", ())}
    return [
        event["id"]
        for event in events
        if "drawing" in event
        and event["id"] not in ended
        and "undrawn" not in event.get("facts", {})
        and before.rewritten_in(reading.document, event["anchor"].get("element"))
    ]


def transition(page_dir: Path, artifact: RevisionArtifact | None) -> Transition:
    """What putting live a source captured as `artifact`, or None where no capture could
    be taken, would replace."""
    active = latest_revision(page_dir)
    if active is None:
        return FIRST_REVISION
    unchanged = (
        artifact is not None
        and artifact.digest == read_revision(page_dir, active).digest
    )
    return Transition(active, active if unchanged else active + 1, unchanged)
