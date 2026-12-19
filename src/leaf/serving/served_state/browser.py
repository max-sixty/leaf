"""Assemble browser state from requested documents and the current log."""

from typing import NamedTuple

from leaf.base.standing import answered, is_open, leading
from leaf.log.action_words import ActionWords, RevisionReader
from leaf.log.events import UndoReading, is_reaction_chip, updates_to_answer
from leaf.log.history import history
from leaf.log.projection import ThreadMarkupReading, page_reading
from leaf.log.thread_context import thread_memberships
from leaf.records.activity import start_holds
from leaf.records.document_reading import DocumentReading
from leaf.records.work_state import WorkState
from leaf.serving.served_state.context import PageRead
from leaf.serving.served_state.document import browser_document, browser_undo_candidates
from leaf.serving.served_state.on_lists import on_lists
from leaf.serving.served_state.thread import browser_thread
from leaf.serving.served_state.wire import browser_projection
from leaf.source.reading import SourceReading


class BrowserReading(NamedTuple):
    """The semantic readings one browser state serializes.

    A Python reader of the same snapshot selects from these rather than folding the
    log again: the page's threads, the thread markup document as the active revision
    reads it, and each projected view's document reading, keyed by revision.
    """

    threads: dict
    thread: ThreadMarkupReading
    documents: dict[int, DocumentReading]


def _view_threads(
    records: list[dict],
    threads: list[dict],
    raw_threads: dict[str, dict],
    workflows: list[dict],
) -> list[dict]:
    """Attach each served thread's `leading`, the browser's one reading of whose turn
    it is and where it stands: the id of the open question or task that speaks for it
    (`standing.leading`), or None where nobody owes a move there. A resolved thread
    reads None whatever the agent still owes in it: the user took it off their list,
    and the record stands on the agent's. A waiting update whose owed inputs are all
    inline reaction chips (`events.is_reaction_chip`) — with no owed thread-widget
    action sharing the batch — stays quiet while queued so a nod on a reply shows no
    "Queued" chrome and never hides an open own task on the same thread; once running or
    stalled it speaks as usual. `records` are the questions and tasks of the view these
    threads are served in, so a pinned revision's threads take the leading record its
    own vocabulary reads; the tasks among them stand as `activity` read them."""
    open_records: dict[str, list[dict]] = {}
    for record in records:
        if record["thread"] is not None and is_open(record):
            open_records.setdefault(record["thread"], []).append(record)
    widget_updates = {
        entry["task"]
        for entry in workflows
        if entry["subject"]["kind"] == "widget" and entry.get("task")
    }

    def speaker(thread):
        if thread["resolved"]:
            return None
        raw = raw_threads[thread["id"]]
        waiting_turns = updates_to_answer(raw)
        quiet_reaction_only = bool(waiting_turns) and all(
            is_reaction_chip(turn, raw) for turn in waiting_turns
        )
        candidates = [
            record
            for record in open_records.get(thread["id"], [])
            if not (
                quiet_reaction_only
                and record["source"]["kind"] == "update"
                and record["state"] == "waiting"
                and record["reason"] is None
                and record["id"] not in widget_updates
            )
        ]
        speaks = leading(candidates)
        return speaks["id"] if speaks else None

    return [{**thread, "leading": speaker(thread)} for thread in threads]


def browser_state(
    readings: dict[int, SourceReading],
    events: list,
    active_revision: int,
    view_revisions: set[int],
    revisions: RevisionReader,
    work: WorkState,
    *,
    include_history: bool = False,
) -> tuple[dict, BrowserReading]:
    """The browser's derived reading of one transaction-consistent page snapshot.

    Documents and the append-only log remain the authorities. Each of `readings`
    is one revision's document under the registry it is read in. This object is an
    ephemeral transport projection of the exact log sequence and revisions from
    which it was read; the page server names what it serves (`tail.answer`). `revisions`
    reads a revision an action names that is not among `readings`, and `work` is the
    snapshot's work state (`PageRead.work`).
    """
    through_seq = events[-1]["seq"] if events else 0

    durable = work.durable
    active_page = durable.page
    assert active_page is not None
    active_registry = active_page.registry
    withdrawn = durable.structure.withdrawn
    threads = durable.threads
    undo_reading = UndoReading(events, withdrawn=withdrawn)
    workflows = work.workflows

    active_starts = {
        start["seq"]
        for item in work.activity["own_tasks"]
        if item["state"] == "running" and (start := item["start"])
    } | {
        start["seq"]
        for item in work.activity["workflows"]
        if item["state"] == "running"
        for start in item["started_by"]
    }

    def progress_holds(event: dict) -> bool:
        if "start" in event:
            return event["seq"] in active_starts
        return event.get("session") == work.presence.get(
            "claim_session"
        ) and start_holds(event, work.presence)

    words = ActionWords(events, active_registry, revisions)
    rendered = browser_thread(durable, progress_holds)
    tasks = [{**record, "answered": answered(record)} for record in work.tasks]
    views = {}
    documents = {}
    for revision in sorted(view_revisions):
        page = (
            active_page
            if revision == active_revision
            else page_reading(readings[revision], events, revision)
        )
        # The view's own reading of the log: its document, and the thread
        # widgets with the questions and attention they give, under its registry.
        viewed = durable.viewing(page)
        reading = viewed.document
        # The view's questions are its own document's beside its threads', and its
        # tasks the page's, served once: a list row names a record by its id.
        # Each says whether its source's own answer stands on it, so no reader
        # restates that rule.
        questions = [
            {**record, "answered": answered(record)}
            for record in viewed.questions["all"]
        ]
        records = [*questions, *tasks]
        documents[revision] = reading
        views[str(revision)] = {
            "basis": {"revision": revision, "through_seq": through_seq},
            "document": browser_document(page),
            "thread": {
                "projection": browser_projection(
                    viewed.thread.projection, scope="thread", within={}, floors={}
                ),
                "threads": _view_threads(records, rendered, threads, workflows),
            },
            "questions": questions,
            "tasks": tasks,
            "undo": browser_undo_candidates(
                events,
                reading,
                viewed.thread.projection,
                undo_reading=undo_reading,
                words=words,
            ),
            "on_lists": on_lists(workflows, records, threads, reading.within),
        }
    wire = {
        "basis": {"through_seq": through_seq},
        "history": (
            history(
                events,
                threads,
                words,
                durable.thread.thread_by_name,
                durable.thread.thread_by_widget,
            )
            if include_history
            else []
        ),
        "views": views,
        "plan": durable.plan(work.tasks),
        "thread_memberships": {
            identity: threads
            for identity, threads in thread_memberships(
                events,
                durable.thread.thread_by_name,
                durable.thread.thread_by_widget,
                active_page.within,
            ).items()
            if threads
        },
        "version_notes": {
            str(event["version"]): event["text"]
            for event in events
            if event["kind"] == "version"
        },
    }
    return wire, BrowserReading(threads, durable.thread, documents)


def project_browser_state(
    context: PageRead,
    view_revision: int | None = None,
    *,
    include_history: bool = False,
) -> tuple[dict, BrowserReading] | None:
    """Project only the documents one browser reading can consume: the shown and
    active revisions. Historical action words use the same context at the requested
    log boundary. Pass `include_history=True` to populate `history`."""
    active = context.active
    if active is None:
        return None
    active_revision = active["revision"]
    requested_revision = view_revision or active_revision
    if requested_revision not in context.revisions:
        raise ValueError(f"unknown view revision r{requested_revision}")
    wanted = {requested_revision, active_revision}
    return browser_state(
        {revision: context.revision(revision) for revision in sorted(wanted)},
        context.events,
        active_revision,
        wanted,
        context.revision,
        context.work,
        include_history=include_history,
    )
