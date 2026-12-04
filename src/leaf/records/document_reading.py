"""Shared semantic reading of one document and its current event log.

Browser state and agent inspection use the same retirement and obligation assembly.
Callers supply the document's reading and events from their page transaction; this
reading stores no derived state. What earlier versions asked comes from the log
(`replaced_versions`). The retired passage view is the document reading's own
(`SourceReading.decided_passages`).
"""

from collections.abc import Sequence
from typing import NamedTuple

from leaf.log.obligations import page_obligation_readings
from leaf.log.projection import PageReading, StateProjection, retirement_outcomes
from leaf.source.passages import Passages
from leaf.source.structure import SourceDocument


class DocumentReading(NamedTuple):
    document: SourceDocument
    projection: StateProjection
    spoken: dict
    passages: Passages
    items: dict
    within: dict
    floors: dict


def read_document(
    page: PageReading, threads: dict, owed_todos: Sequence[dict]
) -> DocumentReading:
    """Resolve a document's durable state and its user's outstanding obligations.

    `spoken` retains authored words because retractions and action ownership are
    based on construction. `passages` removes retired slots; exact replacement
    bodies and position details remain in `projection.desired`'s winning events.
    """
    document = page.document
    revision = page.revision
    events = page.events
    registry = page.registry
    projection = page.projection
    spk = page.spoken
    passages = page.reading.decided_passages(retirement_outcomes(projection.actions))
    dropped = set(passages.retired) | set(passages.gone)
    items = page_obligation_readings(
        page.reading.obligation_sources,
        projection,
        document.by_id,
        spk,
        registry,
        dropped,
        threads,
        page.within,
        settled_away=set(passages.gone),
        revision=revision,
        events=events,
        owed_todos=owed_todos,
    )
    return DocumentReading(
        document=document,
        projection=projection,
        spoken=spk,
        passages=passages,
        items=items,
        within=page.within,
        floors=page.floors,
    )
