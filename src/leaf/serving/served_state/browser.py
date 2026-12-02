"""Assemble browser state from requested documents and the current log."""

from typing import NamedTuple

from leaf.base.standing import answered, is_open, leading
from leaf.log.events import UndoReading, is_reaction_chip, owed_turns
from leaf.log.gesture_words import GestureWords, RevisionReader
from leaf.log.history import history, wants_history
from leaf.log.projection import ThreadMarkupReading, canonical_reports, page_reading
from leaf.log.thread_context import thread_memberships
from leaf.records.activity import turn_runs
from leaf.records.document_reading import DocumentReading
from leaf.records.work_state import WorkState, work_state
from leaf.serving.served_state.context import PageRead
from leaf.serving.served_state.document import browser_document, browser_undo_candidates
from leaf.serving.served_state.queues import queues
from leaf.serving.served_state.thread import browser_thread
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


def _apply_thread_attention(
    records: list[dict],
    threads: list[dict],
    raw_threads: dict[str, dict],
    workflows: list[dict],
):
    """Attach each served thread's `attention`, the browser's one reading of whose turn
    it is and where it stands: the id of the open obligation record that speaks for it
    (`standing.leading`), or None where nobody owes a move there. A resolved thread
    reads None whatever the agent still owes in it: the user took it off their list,
    and the record stands on the agent's. A waiting update whose owed inputs are all
    inline reaction chips (`events.is_reaction_chip`) — with no owed thread-widget
    action sharing the batch — stays quiet while queued so a nod on a reply shows no
    "Queued" chrome and never hides an open to-do on the same thread; once running or
    blocked it speaks as usual. `records` are the obligation records of the view these
    threads are served in, so a pinned revision's threads take the attention its own
    vocabulary reads; the updates' and to-dos' among them stand as `activity` read
    them."""
    open_records: dict[str, list[dict]] = {}
    for record in records:
        if record["thread"] is not None and is_open(record):
            open_records.setdefault(record["thread"], []).append(record)
    widget_updates = {
        entry["obligation"]
        for entry in workflows
        if entry["subject"]["kind"] == "widget" and entry.get("obligation")
    }
    for thread in threads:
        if thread["resolved"]:
            thread["attention"] = None
            continue
        raw = raw_threads[thread["id"]]
        waiting_turns = owed_turns(raw)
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
                and record["id"] not in widget_updates
            )
        ]
        speaks = leading(candidates)
        thread["attention"] = speaks["id"] if speaks else None


def browser_state(
    readings: dict[int, SourceReading],
    events: list,
    active_revision: int,
    present: dict,
    active: dict,
    view_revisions: set[int],
    now: str,
    revisions: RevisionReader | None = None,
    *,
    work: WorkState | None = None,
    revision_ids: set[int] | frozenset[int] | None = None,
) -> tuple[dict, BrowserReading]:
    """The browser's derived reading of one transaction-consistent page snapshot.

    Documents and the append-only log remain the authorities. Each of `readings`
    is one revision's document under the registry it is read in. This object is an
    ephemeral transport projection of the exact log sequence and revisions from
    which it was read; the page server names what it serves (`tail.answer`). `revisions`
    reads a revision a gesture names that is not among `readings`; without it every
    such revision must be there.
    """
    through_seq = events[-1]["seq"] if events else 0

    work = work or work_state(
        events,
        readings[active_revision],
        active_revision,
        present,
        now,
        revisions=revision_ids if revision_ids is not None else readings,
        revision_reader=revisions or readings.__getitem__,
    )
    durable = work.durable
    active_page = durable.page
    assert active_page is not None
    active_registry = active_page.registry
    withdrawn = durable.log.withdrawn
    threads = durable.threads
    undo_reading = UndoReading(
        events, withdrawn=withdrawn, absorbed=active_page.projection.absorbed
    )
    workflows = work.workflows

    words = GestureWords(events, active_registry, revisions or readings.__getitem__)
    views = {}
    documents = {}
    for revision in sorted(view_revisions):
        page = (
            active_page
            if revision == active_revision
            else page_reading(
                readings[revision],
                events,
                revision,
                revisions=revision_ids if revision_ids is not None else readings,
                revision_reader=revisions or readings.__getitem__,
            )
        )
        # The view's own reading of the log: its document, and the thread
        # widgets with the obligations and attention they give, under its registry.
        viewed = durable.viewing(page)
        reading = viewed.document
        thread, thread_reading = browser_thread(
            viewed,
            lambda event: turn_runs(event, work.presence, work.turn),
            words,
        )
        # The view's obligations are its own document's beside its threads', and
        # the page's updates' and to-dos', served once: a list row names a
        # record by its id.
        # Each says whether its source's own answer stands on it, so no reader
        # restates that rule.
        items = [
            {**record, "answered": answered(record)}
            for record in (*viewed.all_obligations["all"], *work.records)
        ]
        _apply_thread_attention(items, thread["threads"], threads, workflows)
        documents[revision] = reading
        projection = reading.projection
        published_at = next(
            (
                event["ts"]
                for event in reversed(events)
                if event["kind"] == "note" and event["revision"] == revision
            ),
            active.get("activated_at") if active_revision == revision else None,
        )
        views[str(revision)] = {
            "basis": {"revision": revision, "through_seq": through_seq},
            "document": browser_document(page),
            "thread": thread,
            "obligations": items,
            "reports": canonical_reports(projection),
            "undo": browser_undo_candidates(
                events,
                reading,
                thread_reading.projection,
                undo_reading=undo_reading,
                words=words,
            ),
            "published_at": published_at,
            "queues": queues(workflows, items, threads, reading.within),
        }
    if wants_history(readings[revision] for revision in view_revisions):
        page_history = {
            "history": history(
                events,
                threads,
                words,
                durable.thread.thread_by_name,
                durable.thread.thread_by_widget,
            )
        }
    else:
        page_history = {}
    wire = {
        "basis": {"through_seq": through_seq},
        **page_history,
        "views": views,
        "plan": durable.plan(work.records),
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
            if event["kind"] == "note"
        },
    }
    return wire, BrowserReading(threads, durable.thread, documents)


def project_browser_state(
    context: PageRead, view_revision: int | None = None
) -> tuple[dict, BrowserReading] | None:
    """Project only the documents one browser reading can consume: the shown and
    active revisions. Historical gesture words use the same context at the requested
    log boundary."""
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
        context.presence,
        active,
        wanted,
        context.now,
        context.revision,
        work=context.work,
        revision_ids=context.revisions,
    )
