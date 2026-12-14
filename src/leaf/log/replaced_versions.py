"""What the log records of a page's earlier versions, so that no reading of current
state parses one (root `AGENTS.md`, "The document starts state; the log changes it").

Every revision but a page's first replaces another, and the event that names its
bundle (`revision_publication`), an `activation` or the reply or note that publishes
it, carries `replaced`: what the version it replaces held that the new one doesn't.

- `asked` lists the widgets that asked the user there and don't ask in the new one
  (`SourceReading.asks`).
- `ids` lists the ids it authored that the new one doesn't.
- `bindings` maps each data source it bound and the new one doesn't to the contract
  it bound the source under (`data_contracts.declared_data_bindings`).
- `ranks` maps each standing position move whose container the new version authors
  in another order to the rank it takes there (`projection.translated_ranks`), since
  a rank lies among the authored units of the version it was read on.

A version's own markup says what it holds while it is live, so the live version's
markup and the `replaced` records before it say what every version so far held: the
widgets that once asked the user (`once_asked`), every id a version authored
(`replaced_ids`), and the contract each source was last bound under
(`replaced_bindings`).

A record says what the version held as the Leaf that replaced it read it, as
admission records an event's meaning (`event_contracts.append_admitted`), so a
later Leaf whose vocabulary reads old markup differently reads the same history.
"""

from leaf.log.events import retractions
from leaf.log.projection import PageReading, translated_ranks
from leaf.source.data_contracts import (
    data_document_readings,
    merge_data_document_readings,
)
from leaf.source.reading import SourceReading


def _bindings(reading: SourceReading) -> dict:
    """Source → contract for each data source one version binds, its samples
    included."""
    bindings, _conflicts = merge_data_document_readings(
        data_document_readings(reading.document, "", reading.registry)
    )
    return bindings


def replaced(previous: PageReading, current: SourceReading) -> dict:
    """The `replaced` record of `current`'s publication over `previous`."""
    kept = _bindings(current)
    return {
        "asked": sorted(previous.reading.asks - current.asks),
        "ids": sorted(previous.document.ids - current.document.ids),
        "bindings": {
            source: contract
            for source, contract in sorted(_bindings(previous.reading).items())
            if source not in kept
        },
        "ranks": translated_ranks(previous, current),
    }


def once_asked(events: list, revision: int | None = None) -> set[str]:
    """The widgets that asked the user in a version before `revision`, read from the
    log through `revision`, or through its end where None.

    A widget keeps the obligation it made after its `when` stops matching
    (`$keys.awaits`), through versions that drop or retag it, until a version
    marked `restated` on it asks afresh (`$restated`): from then on only what it
    asked in that version and later counts. The record on the event publishing
    revision k describes the version k replaced, so it counts for a widget unless a
    version at revision k or later restated it."""
    restated = retractions(events, revision)
    return {
        widget
        for event in events
        if "replaced" in event and (revision is None or event["revision"] <= revision)
        for widget in event["replaced"]["asked"]
        if event["revision"] > restated.get(widget, 0)
    }


def replaced_ids(events: list) -> set[str]:
    """Every id a version the page replaced authored and its successor didn't. With
    the live version's ids, every id a version of the page has authored."""
    return {
        identity
        for event in events
        if "replaced" in event
        for identity in event["replaced"]["ids"]
    }


def replaced_bindings(events: list) -> dict:
    """Source → the contract the newest replaced version binding it bound it under,
    which the documents the page holds now may bind afresh
    (`page_data.page_bindings`)."""
    bindings = {}
    for event in events:
        if "replaced" in event:
            bindings.update(event["replaced"]["bindings"])
    return bindings
