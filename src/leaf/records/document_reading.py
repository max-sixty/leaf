"""Shared semantic reading of one document and its current event log.

Browser state and agent inspection use the same retirement and question assembly.
Callers supply the document's reading and events from their page transaction; this
reading stores no derived state. What earlier revisions asked comes from the log
(`replaced_revisions`).
"""

from typing import NamedTuple

from leaf.log.projection import PageReading, StateProjection
from leaf.log.questions import page_question_readings
from leaf.source.structure import SourceDocument


class DocumentReading(NamedTuple):
    document: SourceDocument
    projection: StateProjection
    questions: list[dict]
    within: dict


def read_document(page: PageReading, threads: dict) -> DocumentReading:
    """Resolve a document's durable state and the questions it asks its user."""
    return DocumentReading(
        document=page.document,
        projection=page.projection,
        questions=page_question_readings(page, threads),
        within=page.within,
    )
