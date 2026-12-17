"""Shared semantic reading of one document and its current event log.

Browser state and agent inspection use the same retirement and question assembly.
Callers supply the document's reading and events from their page transaction; this
reading stores no derived state. What earlier revisions asked comes from the log
(`replaced_revisions`). The retired passage view is the document reading's own
(`SourceReading.decided_passages`).
"""

from typing import NamedTuple

from leaf.log.projection import PageReading, StateProjection, retirement_outcomes
from leaf.log.questions import page_question_readings
from leaf.source.structure import SourceDocument


class DocumentReading(NamedTuple):
    document: SourceDocument
    projection: StateProjection
    questions: list[dict]
    within: dict


def read_document(page: PageReading, threads: dict) -> DocumentReading:
    """Resolve a document's durable state and the questions it asks its user."""
    document = page.document
    revision = page.revision
    events = page.events
    registry = page.registry
    projection = page.projection
    spk = page.spoken
    passages = page.reading.decided_passages(retirement_outcomes(projection.actions))
    dropped = set(passages.retired) | set(passages.gone)
    questions = page_question_readings(
        page.reading.question_sources,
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
    )
    return DocumentReading(
        document=document,
        projection=projection,
        questions=questions,
        within=page.within,
    )
