"""Document-scoped browser projection and undo readings."""

from leaf.log.action_words import ActionWords
from leaf.log.events import UndoReading
from leaf.log.projection import PageReading, StateProjection
from leaf.records.document_reading import DocumentReading
from leaf.serving.served_state.wire import browser_projection
from leaf.source.registry.kernel import kinds_declaring


def browser_document(page: PageReading) -> dict:
    """A revision's document as a view serves it: its widget state's projection,
    under the registry it captured, which a version comparison folds too."""
    return {
        "revision": page.revision,
        "projection": browser_projection(
            page.projection,
            scope="document",
            within=page.within,
            floors=page.floors,
        ),
    }


def browser_undo_candidates(
    events: list,
    document: DocumentReading,
    thread_projection: StateProjection,
    *,
    undo_reading: UndoReading,
    words: ActionWords,
) -> list[dict]:
    """The user's undoable events this document can withdraw, newest first.

    This is the one undo list: ⌘Z takes its first entry and a widget's Undo offers
    the entries naming that widget, so the browser applies no rule of its own. Beyond
    what the append door refuses (`UndoReading`), an entry must paint something on
    this document. An action stands where its widget and verb are in this document's
    projection or the thread
    markup's, and a page action only while that projection holds it in force, which a
    later revision restating what it rests on can end (`events.InForce`). A decision
    carried from an earlier revision is otherwise as undoable as one made on this one.

    ⌘Z withdraws the user's newest undoable event or nothing, so the head carries
    `newest` only when it is that event: the newest of the user's events that
    is neither bookkeeping, an undo, nor already withdrawn. An event the door
    refuses or this document no longer paints, such as a pick a later revision
    restated, ends the walk rather than letting ⌘Z reach past it. Every entry
    stays on the list for the exact control that names it, as a reaction's chip or
    mark does, but a message with words, which no exact control names, is listed only
    while it is the newest undoable event: an older one is deleted by rewriting it to no
    words (events.md, "Undo").

    The head carries `action`, what an action did in its own document's words
    (`ActionWords.action`), so `z` names what it takes in every tab and after a
    reload. Only the head pays for that reading: an exact control names the
    event it shows, and the browser words the other kinds from what it already
    holds (records/undo.js)."""
    candidates = []
    withdrawn = undo_reading.withdrawn
    bookkeeping = kinds_declaring("bookkeeping")
    newest = next(
        (
            event["id"]
            for event in reversed(events)
            if event.get("author") == "user"
            and event["kind"] != "undo"
            and event["kind"] not in bookkeeping
            and event["id"] not in withdrawn
        ),
        None,
    )
    for event in reversed(events):
        if (
            event.get("author") != "user"
            or event["kind"] == "undo"
            or event["id"] in withdrawn
        ):
            continue
        if undo_reading.error({"undoes": event["id"]}):
            continue
        if (
            event["kind"] in kinds_declaring("message")
            and "emoji" not in event
            and event["id"] != newest
        ):
            continue
        item: dict = {"event": event}
        if event["kind"] == "action":
            if event["id"] in document.projection.classified:
                if event["id"] not in document.projection.in_force:
                    continue
                coordinate, _entry = document.projection.classified[event["id"]]
            elif event["id"] in thread_projection.classified:
                coordinate, _entry = thread_projection.classified[event["id"]]
            else:
                continue
            item["coordinate"] = list(coordinate)
        candidates.append(item)
    if candidates and candidates[0]["event"]["id"] == newest:
        head = candidates[0]
        head["newest"] = True
        if head["event"]["kind"] == "action":
            head["action"] = words.action(head["event"])
    return candidates
