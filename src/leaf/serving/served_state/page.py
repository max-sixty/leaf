"""The state response for one served page, whole; the page server sends a tab that
holds an earlier reading only what changed since (`tail.py`).

A whole answer carries what a tab needs to draw the current view and reconcile the
gestures it still has outstanding, and a patch rebuilds that same answer. So it holds
the readings Python makes of the log, and of the log's events only those a tab reads
(`tab_events`); on a page open for days the rest is most of the answer. A reader that
folds the log itself, such as the render check or the agent journey, reads it as
logged from `GET /api/events`.

`state.schema.json` beside this module declares its shape and is each field's home: a
field's meaning is its description there. The tests hold real readings to it
(`interact_support.served_state_error`), and the browser build generates the type the
runtime and the Worker read it by.

TODO: review the whole mapping from the server to the page to the harness: what each
reader of a page is sent (the browser's `/api/state`, `/api/news` and `/api/events`;
the harness's deliveries and `leaf page state`) and how those readings correspond.
Nobody has looked at it as a whole in a while."""

from typing import NamedTuple

from leaf.base.files import revision_labels
from leaf.records.read_state import seen_revision
from leaf.serving.served_state.browser import BrowserReading, project_browser_state
from leaf.serving.served_state.context import PageRead
from leaf.source.registry.kernel import verb_writers


class ServedPage(NamedTuple):
    """One served state answer and what it was serialized from in the same snapshot:
    the semantic readings, and the page's stored external data.

    `reading` is None before the page has an active revision, when there is no
    document to read threads, obligations, or widgets against.
    """

    state: dict
    reading: BrowserReading | None
    data: dict


def read_served_page(
    context: PageRead,
    *,
    preview: dict | None = None,
    publication: dict | None = None,
    source_error: str | None = None,
    view_revision: int | None = None,
    include_history: bool = False,
) -> ServedPage:
    """The whole answer."""
    active = context.active
    projected = project_browser_state(
        context, view_revision, include_history=include_history
    )
    browser, reading = projected if projected is not None else (None, None)
    work = context.work
    state = {
        "now": context.now,
        "taken": context.taken,
        "active": active,
        "versions": list(context.versions),
        "revision_labels": {
            str(revision): label
            for revision, label in revision_labels(
                context.events,
                sorted(
                    context.revisions
                    | {
                        event["revision"]
                        for event in context.events
                        if "revision" in event
                    }
                ),
            ).items()
        },
        # What the page's own user last saw; a hosted copy's reader is someone else.
        "seen": (
            context.descriptor(seen)
            if not publication and (seen := seen_revision(context.events)) is not None
            else None
        ),
        "source_error": source_error,
        "data": context.data,
        "files": context.bound_files(),
        **context.presence,
        "activity": {
            **{
                key: value
                for key, value in work.activity.items()
                if key not in {"workflows", "todos", "records", "owed_answers"}
            },
            # The records of the updates the agent owes an answer, by id; their
            # workflows are `workflows`, and the records each view's `obligations`.
            "owed_answers": [item["obligation"] for item in work.owed_answers],
        },
        "workflows": work.workflows,
        "browser": browser,
        "events": tab_events(context.events),
        **({"preview": preview} if preview else {}),
        # Whoever answers a hosted copy is the host's agent, before its first comment
        # too, not the voice that last wrote the page (`presence.page_agent`).
        **(
            {"publication": publication, "agent": publication["agent"]}
            if publication
            else {}
        ),
    }
    return ServedPage(state, reading, context.data)


def tab_events(events: list[dict]) -> list[dict]:
    """The events of `events` a tab reads (`events` in `state.schema.json`). The
    agent's replies carry an `attempt` as a retry key, which no tab's gesture names."""
    counted = verb_writers().keys() | {"undo"}
    return [
        event
        for event in events
        if event["kind"] in counted
        or ("attempt" in event and event["author"] != "agent")
    ]


def served_layer_identity(context: PageRead, view_revision: int | None) -> dict:
    """The identity of the layer the shown revision was read under, or the page's
    before a revision exists, with the fingerprint of the layer this Leaf composes to
    serve it (`layer.served_layer`). The serving route adds it to the
    page's reading (`read_served_page`), because the fingerprint digests every file
    the layer serves, and a reader of the page's state such as `leaf page state` has
    no use for it."""
    active = context.active
    if active is None or view_revision in (None, active["revision"]):
        return context.layer
    shown = context.revision(view_revision).registry
    return context.serve_layer(shown["$layer"])
