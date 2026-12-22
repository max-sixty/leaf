"""Task subjects and admission of own tasks, starts and status changes."""

from pathlib import Path

from leaf.base.files import latest_revision
from leaf.base.findings import Finding
from leaf.base.standing import is_open
from leaf.log.events import thread_structure
from leaf.log.thread_context import id_subject, thread_names, thread_widgets
from leaf.records.tasks import start_reading
from leaf.records.workflows import agent_inputs, page_action_batches
from leaf.source.revision_artifact import read_revision


def page_element(page_dir: Path, name: str) -> dict | None:
    """`{"kind": "element", "id"}` where `name` is the id of an element of the newest
    revision that names no thread or widget, such as a section, which a task may stand
    on; else None."""
    revision = latest_revision(page_dir)
    if revision is None or name not in read_revision(page_dir, revision).document.ids:
        return None
    return {"kind": "element", "id": name}


def page_subject(page_dir: Path, events: list, name: str) -> dict | None:
    """What `name` names (`thread_context.id_subject`), against the page the user is
    looking at: the newest revision's widgets, and the widgets its threads' messages
    hold. Every command that takes an id reads it here, so each resolves it alike."""
    revision = latest_revision(page_dir)
    if revision is None:
        return id_subject(events, set(), {}, {}, name)
    reading = read_revision(page_dir, revision)
    return id_subject(
        events,
        {
            element
            for element, rec in reading.document.by_id.items()
            if rec["tag"] in reading.registry
        },
        thread_widgets(thread_structure(events), thread_names(events)),
        reading.enclosing,
        name,
    )


def _gates_error(gates: list[str] | None, work) -> Finding | None:
    """Every id in `gates` must name a widget question on the page or in a thread."""
    if not gates:
        return None
    widgets = {
        item["id"]
        for item in work.questions["all"]
        if item["source"]["kind"] == "widget"
    }
    for target in gates:
        if target not in widgets:
            return Finding("unknown-gate-target", values={"target": target})
    return None


def task_error(event: dict, readings) -> Finding | None:
    """Check the subject, gates and requested change against the work the page holds."""
    if start := start_reading(event):
        event = start
    elif event["kind"] not in {"task", "task_status"} and not (
        event["kind"] == "reply" and "gates" in (event.get("task") or {})
    ):
        return None

    work = readings.work
    kind = event["kind"]
    if kind == "reply":
        return _gates_error(event["task"]["gates"], work)
    if kind == "task":
        subject = event["subject"]
        if subject["kind"] == "thread" and subject["id"] not in work.threads:
            return Finding("missing-thread", values={"thread": subject["id"]})
        if subject["kind"] == "widget":
            widget = subject["id"]
            page = work.page
            rec = page.document.by_id.get(widget) if page is not None else None
            if rec is None or rec["tag"] not in page.registry:
                return Finding("not-a-widget", values={"widget": widget})
        if subject["kind"] == "element" and (
            work.page is None or subject["id"] not in work.page.document.ids
        ):
            return Finding("not-an-element", values={"element": subject["id"]})
        return _gates_error(event.get("gates"), work)
    identity = event["item"]
    named = {"task": identity}
    own_task = next(
        (each for each in work.log.own_tasks if each["id"] == identity), None
    )
    if own_task is not None and not is_open(own_task):
        return Finding("ended-task", values={**named, "state": own_task["outcome"]})
    if kind == "start":
        if own_task is not None or identity in agent_inputs(work):
            return None
        return Finding("unowed-start", values={"item": identity})
    if own_task is not None:
        return _gates_error(event.get("gates"), work)

    target = event["state"]
    if (settle_id := page_action_batches(work).get(identity)) is not None:
        if target == "done" and settle_id == identity:
            return None
        return Finding("update-status", values={"item": identity, "settle": settle_id})
    if identity in agent_inputs(work):
        return Finding("update-status", values={"item": identity})
    press = next(
        (
            logged
            for logged in work.events
            if logged["id"] == identity
            and logged["kind"] == "action"
            and logged.get("author") == "user"
        ),
        None,
    )
    if press is not None:
        # An agent that applies the user's answer by folding its widget into prose has
        # settled the press by the revision (`workflows`), and then says where the
        # result is, as after any press.
        if (
            target == "done"
            and "answer" in press["meaning"]
            and press["meaning"]["scope"] == "page"
            and work.page is not None
            and press["widget"] not in work.page.document.by_id
        ):
            return None
        return Finding("unowed-update", values={"item": identity})
    item = next(
        (item for item in work.questions["all"] if identity == item["id"]), None
    )
    if item is not None:
        return Finding(
            "question-end",
            values={**named, "message": item["message"]},
        )
    return Finding("unknown-task", values=named)
