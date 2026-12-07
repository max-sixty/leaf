"""Compile admitted widget commands into durable semantic facts.

The log keeps direct identities, never a snapshot of their ancestor tree. A
projection tests those identities against the document it reads, so moving a
referenced element still changes containment without changing an old event.
"""

from functools import cached_property

from leaf.log.events import event_document, thread_structure
from leaf.log.obligations import gesture_answers
from leaf.log.projection import AuthoredOrders, drop_neighbours, page_reading
from leaf.source.passages import enclosing_of
from leaf.source.registry.contract import (
    deciding_verb,
    matches_when,
    state_definition,
    withdrawing_outcome,
)


class AdmissionReadings:
    """The page and thread-markup readings one admission folds, each built once.

    The contract gates and the meaning stamped after them read the same log, so
    they share one fold of it rather than each paying for their own: the work
    reading beside the newest revision (`work_reading.page_work`), which holds the
    thread markup, the to-dos and the newest revision's page reading."""

    def __init__(self, view, events: list, registry: dict):
        self.view = view
        self.events = events
        self.registry = registry
        self._pages: dict = {}

    @cached_property
    def work(self):
        from leaf.records.work_reading import WorkReading, page_work

        revisions = self.view.revisions
        if not revisions:
            return WorkReading(self.events, self.registry)
        return page_work(
            self.events,
            self.view.reading(revisions[-1], self.registry),
            revisions[-1],
        )

    @property
    def log(self):
        return self.work.log

    @property
    def thread(self):
        return self.work.thread

    def page(self, revision: int):
        revisions = self.view.revisions
        if revisions and revision == revisions[-1]:
            return self.work.page
        if revision not in self._pages:
            self._pages[revision] = page_reading(
                self.view.reading(revision, self.registry),
                self.events,
                revision,
            )
        return self._pages[revision]


def direct_dependencies(event: dict, spec: dict) -> list[str]:
    """The owner, fold unit, and recorded identities before canonical ordering."""
    detail = event["detail"]
    owner = event["widget"]
    unit = owner if spec["unit"] == "widget" else detail[spec["unit"]]
    dependencies = [owner, unit]
    if (spec.get("record") or {}).get("kind") in {"attribute", "position"}:
        value = detail["value"]
        dependencies.extend(value if isinstance(value, list) else [value])
    return dependencies


def state_meaning(event: dict, record: dict, registry: dict, scope: str, page) -> dict:
    """Resolve one validated verb using its sending document's declaration.

    The event records the fold unit, direct dependencies, created child tag,
    and the semantic definition of the operation. The scope with its revision
    names the sending document. A later registry may change that operation;
    the old event remains history instead of being read as the new operation.

    A page move records `neighbours`, the units right before and after its unit
    once it lands, in the fold of `page`, the `PageReading` of the revision it was
    made on, so a later version is judged against them without reading that
    revision again (`projection.move_absorbed`)."""
    origin = record["tag"]
    entry = registry[origin]
    spec = entry["verbs"][event["action"]]
    dependencies = direct_dependencies(event, spec)
    meaning = {
        "scope": scope,
        "unit": dependencies[1],
        "depends": sorted(set(dependencies)),
        "state": state_definition(
            origin, entry, spec, attrs=record["attrs"], registry=registry
        ),
    }
    # A created child's unit is new, so no document may yet hold it. Stamping its
    # tag lets registry-free readers keep the action resting on it regardless.
    if creates := spec.get("creates"):
        meaning["creates"] = creates["child"]
    if (
        event["kind"] == "action"
        and scope == "page"
        and (spec.get("record") or {}).get("kind") == "position"
    ):
        meaning["neighbours"] = drop_neighbours(
            event,
            spec["record"],
            AuthoredOrders.read(page.reading),
            page.projection,
        )
    return meaning


def answer_meaning(
    record: dict, event: dict, readings: AdmissionReadings
) -> tuple[bool, str | None]:
    """Whether this admitted action answers its widget's obligation, and the thread it closes.

    The widget says whether its obligation is answered on each gesture
    (`obligations.gesture_answers`). The answering action is one that says it is while
    the widget asks or keeps an earlier registration, and either records the answer
    itself (its verb is `awaits.value`) or turns the obligation from open to answered,
    as Done on a multiple choice does. So adding an option to a question already
    answered answers nothing. The widget asks while its authored attributes match its
    `when` (`$keys.awaits`). The thread it closes is the widget's authored
    `resolves`, read from the immutable document that sent it rather than carried in the
    command. A decision whose outcome is the one its verb `withdraws` leaves the page as
    if nothing had been proposed, so it answers the obligation and closes no thread:
    turning a fix down leaves the question it was written for open. A registered source
    may retain answer provenance after its request is withdrawn; only a source currently
    asking can close the thread it declares."""
    entry = readings.registry[record["tag"]]
    awaits = entry.get("awaits")
    if event["kind"] != "action" or not awaits or not event.get("answered"):
        return False, None
    withdrawn = withdrawing_outcome(entry)
    declined = (
        event["action"] == deciding_verb(entry)
        and withdrawn is not None
        and event["detail"]["outcome"] == withdrawn
    )
    reading = (
        readings.page(event["revision"])
        if event_document(event)["kind"] == "page"
        else readings.thread
    )
    asking = matches_when(record["attrs"], awaits.get("when"))
    answers = (
        asking
        or any(
            item["source"]["kind"] == "widget"
            and item["source"]["id"] == event["widget"]
            for item in readings.work.all_obligations["all"]
        )
    ) and (
        event["action"] == awaits["value"]
        or not gesture_answers(
            readings.events,
            reading.projection,
            enclosing_of(reading.spoken),
            event["revision"] if event_document(event)["kind"] == "page" else None,
        ).get(event["widget"], False)
    )
    return answers, (
        record["attrs"].get("resolves") if answers and not declined and asking else None
    )


def admit_widget_event(sender, event: dict, readings: AdmissionReadings) -> dict:
    """Stamp server-owned meaning after command validation, under the append lock.

    `sender` is the authored document of the revision the command names."""
    events, registry = readings.events, readings.registry
    record = sender.by_id.get(event["widget"])
    scope = "page"
    if record is None:
        record = thread_structure(events).by_id[event["widget"]]
        scope = "thread"
    admitted = dict(event)
    page = readings.page(event["revision"]) if scope == "page" else None
    admitted["meaning"] = state_meaning(event, record, registry, scope, page)
    answers, closes = answer_meaning(record, admitted, readings)
    if answers:
        admitted["meaning"]["answer"] = closes
    return admitted
