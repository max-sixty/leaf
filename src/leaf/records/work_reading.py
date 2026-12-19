"""`WorkReading`: the questions, tasks, plan and workflows one document and its log hold.

Its readings come from the event log and one revision's document and registry.
`page_work` reads the log beside a revision: admission against the newest revision,
under the registry of the page that sent the event (`event_meaning.AdmissionReadings`),
and the page's work against the active revision (`work_state`). A view pinned to an
older revision calls `viewing` to read the same log under that revision's registry.
It knows nothing about whether a session is live: `activity` adds that once, in
`work_state`, and transports read the result without building the browser's state.
A `WorkReading` is never written to disk.

A process keeps the newest reading of a page's log beside a stored revision
(`page_work`), so one log costs one fold however many of its readers ask, admission
included (`event_contracts.admitted_event`). Every reader of the page in the process
shares a kept reading, so none may change one in place, as none may change an event
(`event_log.read_events`).
"""

from collections.abc import Callable
from functools import cached_property
from pathlib import Path
from typing import NamedTuple

from leaf.base.page_memory import memo
from leaf.base.standing import collection
from leaf.log.events import build_threads, thread_structure
from leaf.log.projection import PageReading, page_reading, thread_markup_reading
from leaf.log.questions import apply_task_gates, thread_question_readings
from leaf.log.thread_context import thread_memberships
from leaf.records.document_reading import read_document
from leaf.records.plans import plan_reading
from leaf.records.tasks import TaskReading
from leaf.source.reading import SourceReading
from leaf.source.revision_artifact import RevisionReading


class WorkReading:
    def __init__(
        self,
        events: list,
        registry: dict,
        read_page: Callable[[], PageReading] | None = None,
    ):
        self.events = events
        self.registry = registry
        self._read_page = read_page

    @cached_property
    def log(self):
        return TaskReading(self.events)

    @cached_property
    def structure(self):
        return thread_structure(self.events)

    @cached_property
    def page(self) -> PageReading | None:
        """The revision's page reading beside the log, folded on first use, so a
        reader of the own tasks or the thread markup alone folds no page."""
        return self._read_page() if self._read_page is not None else None

    @cached_property
    def within(self) -> dict:
        """The active revision's containment, which every fold of the threads takes,
        whichever revision's document this reading reads them beside."""
        return self.page.within if self.page is not None else {}

    def viewing(self, page) -> "WorkReading":
        """This log read beside another revision's document, as a view pinned to that
        revision shows it. That revision captured its thread widgets under its
        own registry, so their decisions, the questions they answer and the attention those
        questions give a thread are classified under it, as the page's own are. The threads
        themselves fold as every reading of them does, under the active revision's
        containment (`events.build_threads`)."""
        if page is self.page:
            return self
        view = WorkReading(self.events, page.registry, lambda: page)
        view.log = self.log
        view.within = self.within
        view.structure = self.structure
        view.threads = self.threads
        return view

    @cached_property
    def threads(self) -> dict:
        return build_threads(self.events, self.within, structure=self.structure)

    @cached_property
    def thread(self):
        return thread_markup_reading(self.events, self.registry, self.structure)

    @cached_property
    def memberships(self):
        """Map each event id to every thread whose history it changes."""
        return thread_memberships(
            self.events,
            self.thread.thread_by_name,
            self.thread.thread_by_widget,
            self.within,
        )

    @cached_property
    def thread_questions(self) -> list[dict]:
        return thread_question_readings(
            self.events,
            self.registry,
            self.threads,
            reading=self.thread,
        )

    @cached_property
    def questions(self) -> dict:
        """What waits on the user: each page widget's, thread widget's and message's
        question, as a `standing.collection`, with the own tasks' gates applied."""
        records = [
            dict(record)
            for record in (
                *(self.document.questions if self.document is not None else ()),
                *self.thread_questions,
            )
        ]
        apply_task_gates(records, self.log.open_own_tasks)
        return collection(records)

    @cached_property
    def document(self):
        return read_document(self.page, self.threads) if self.page is not None else None

    @cached_property
    def _handover(self):
        from leaf.records.workflows import handed_over

        return handed_over(
            self.threads,
            self.thread if self.page is not None else None,
            page=self.page,
            events=self.events,
            task_reading=self.log,
            questions=self.questions,
        )

    @property
    def workflows(self) -> list[dict]:
        """Every unsettled update's delivery, each naming the task it serves."""
        return self._handover.workflows

    @property
    def updates(self) -> dict:
        """The tasks the user's updates open (`workflows.handed_over`), as a
        `standing.collection`. They are read beside `questions`, which they
        depend on: whether a widget's question is answered decides whether an action
        on it is owed."""
        return self._handover.records

    @property
    def newest_inputs(self) -> dict[str, int]:
        """The place of each thread's newest standing input (`workflows.Handover`)."""
        return self._handover.newest

    @property
    def plan_ids(self) -> set[str]:
        """The ids a plan step may name: the questions and the updates' tasks, which
        `plan` resolves, its `tasks` being every task as `activity` stands them."""
        return {item["id"] for item in [*self.questions["all"], *self.updates["all"]]}

    def plan(self, tasks: list[dict]) -> dict | None:
        """The plan in force, its steps reading this reading's questions and the page's
        `tasks`, the updates' and the agent's own, standing as `activity` reads them."""
        return plan_reading(
            self.events, self.structure.withdrawn, [*self.questions["all"], *tasks]
        )


def page_work(
    events: list,
    source: SourceReading,
    revision: int,
) -> WorkReading:
    """The work `events` hold beside revision `revision`, whose document `source`
    reads, under `source`'s registry.

    Where `source` is a stored revision's own reading (`RevisionReading`), the page's
    memory keeps the newest of these (`_Newest`). A reading of any other document,
    such as a candidate, or of a revision under another vocabulary, is folded for its
    caller alone. The reading takes its own copy of `events`, since a caller may go
    on to append to its list, as a command admitting several events does."""
    events = list(events)

    def fold() -> WorkReading:
        return WorkReading(
            events,
            source.registry,
            lambda: page_reading(source, events, revision),
        )

    if not isinstance(source, RevisionReading):
        return fold()
    return memo(source.page_dir, _Newest).reading(source, events, fold)


class _Kept(NamedTuple):
    marker: Path
    stamp: tuple
    registry: dict
    length: int
    prior: dict | None
    newest: dict | None
    reading: WorkReading


class _Newest:
    """The newest work reading a process made of one page's log beside a stored
    revision, kept beside that revision, the vocabulary it is read in, and the place
    in the log the reading read to.

    The revision is named by its marker and stamp rather than by its reading, which
    the page's memory may drop and read again (`revision_artifact._Readings`). A log
    only grows, and every reader of it in the process shares its events
    (`event_log.read_events`), so the event before the newest names the rest of the
    log by identity. The newest event is compared by content: admission folds the
    log with the record it expects to append (`event_contracts.admitted_event`), and
    the readers after the append read the record appended back from the file. The
    slot is replaced whole, so a thread never pairs one log with another's
    reading."""

    _held: _Kept | None = None

    def reading(
        self, source: RevisionReading, events: list, fold: Callable[[], WorkReading]
    ) -> WorkReading:
        prior = events[-2] if len(events) > 1 else None
        newest = events[-1] if events else None
        held = self._held
        if (
            held is not None
            and (held.marker, held.stamp, held.length)
            == (source.marker, source.stamp, len(events))
            and held.registry is source.registry
            and held.prior is prior
            and held.newest == newest
        ):
            return held.reading
        reading = fold()
        self._held = _Kept(
            source.marker,
            source.stamp,
            source.registry,
            len(events),
            prior,
            newest,
            reading,
        )
        return reading
