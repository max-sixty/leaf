"""What the log records of a page's earlier versions, so that no reading of the page
parses one.

Every revision but a page's first replaces another, and the event that names its
bundle (`revision_publication`), an `activation` or the reply or note that publishes
it, carries `replaced`: what the version it replaces held that the new one doesn't.
`asked` lists the widgets that asked the user there and don't ask in the new one
(`SourceReading.asks`), and `ids` the ids it authored that the new one doesn't. A
version's own markup says what it holds while it is live, so the live version's
markup and the `replaced` records before it say what every version so far held: the
widgets that once asked the user (`once_asked`), and every id a version authored
(`replaced_ids`).

A record says what the version held as the Leaf that replaced it read it, as
admission records an event's meaning (`event_contracts.append_admitted`), so a
later Leaf whose vocabulary reads old markup differently reads the same history.
"""

from leaf.source.reading import SourceReading


def replaced(previous: SourceReading, current: SourceReading) -> dict:
    """The `replaced` record of `current`'s publication over `previous`."""
    return {
        "asked": sorted(previous.asks - current.asks),
        "ids": sorted(previous.document.ids - current.document.ids),
    }


def once_asked(events: list, revision: int | None = None) -> set[str]:
    """The widgets that asked the user in a version before `revision`, read from the
    log through `revision`, or through its end where None.

    A widget keeps the obligation it made after its `when` stops matching
    (`$keys.awaits`), through versions that drop or retag it, until a version
    stamped `restated` on it asks afresh (`$restated`): from then on only what it
    asked in that version and later counts. The record on the event publishing
    revision k describes the version k replaced, so it counts for a widget unless a
    stamp at revision k or later restated it."""
    restated: dict[str, int] = {}
    replacements = []
    for event in events:
        if revision is not None and event.get("revision", 0) > revision:
            continue
        if event["kind"] == "note":
            for identity in event.get("restated", ()):
                restated[identity] = max(restated.get(identity, 0), event["revision"])
        if "replaced" in event:
            replacements.append(event)
    return {
        widget
        for event in replacements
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
