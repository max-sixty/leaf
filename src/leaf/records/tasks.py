"""Tasks, the work the agent owes, and the item the agent is working on.

A task is on the agent's side, on its On <agent> list: a record that says where it
stands as every record does (`standing`), and whose `source` says what opened it. An
update the user handed over opens one (`source.kind` `update`, `update_task`), which the
answer to that update settles; the agent opens its own (`source.kind` `task`), which
only the agent ends. Nothing is a task on the user: everything On Me
is a question whose source says how the user answers it, a widget's own controls or a
reply in a thread (`questions`), or a task the harness handed back for the user to send
again, so Leaf adds no Done of its own to any of them. The user chose this over a task
on the user (`leaf task create --on user`): the widget or thread an ask stands on is
sovereign over how it is answered, and a step such as trying a build is asked in a
thread, which the user's reply answers, in words or a reaction.

An update's task has the update's event id (`workflows`); an own task has the id of
the event that opened it. `leaf task status ... running` writes a `start` event naming one
task and its status line, which the page's status shows, and the task is in hand from
then on. An ephemeral reply writes the same start, with its text as the line, on an
update's task it addresses, or on the open own task an answer opened, addressed by that
answer's update or the own task's message (`thread.post_reply`), so the thread and the
status line show the same words.

An own task is on a thread, a page widget, an element, or the whole page.
`leaf task create` writes a `task` event. A reply that owes work it doesn't deliver
carries `task: {title, state?, waiting_on?, gates?}`, which opens an own task on the
reply's thread under the reply's id (`own_task_reading`), so one write answers the
message and keeps the work on the agent. The own task stays open until a `task_status`
gives it a terminal state (`done`, `failed` or `dropped`), with a detail saying where
the result is or why there is none. A reply, a resolution, another revision, or the end
of the session that opened it leaves it open; that is what an own task adds over an
update's task, which its answer settles. An open own task keeps its thread the agent's
(`standing.leading`), counts under `on_lists.on_agent` in `page state`, and shows in the
page's status.
`../../../skills/leaf/references/conversation-loop.md` tells the agent which work gets
a task of its own.

Any open own task can start, change state or end. A new one waits for the agent
(`waiting`) unless deferred (`later`, as for a new plan step) or parked on an
external dependency (`on_hold`). Only waiting work without a live start wakes
the agent on idle. Each delivery lists the work on hold (`delivery.batch_data`).

The agent names the dependency in `waiting_on` and can also give the other
task's page directory and id in `following`. A page never reads another
to fold its own log. Only the agent decides when that wait is over. A start
promotes deferred or parked work to `waiting` and clears the wait. A status
change clears the start and sets the new state. An ended own task reads `ended` with
its outcome (`standing.ended`).

`gates` on a `task`, open `task_status`, or `reply` carrying `task` lists widget
question ids (`widget:<id>`) that wait on the own task (`questions.apply_task_gates`).
Omitting `gates` on an open `task_status` keeps the own task's existing gates intact.

A `task_status` names an open own task, or — with `state="done"` — a press on a page
widget whose task it settles (`workflows.handed_over`). A question the agent asked in a
thread, which the user answered elsewhere or which no longer applies, ends when the agent
resolves the thread (`questions`).

A start lasts until its task ends (`task_status`), changes state (`task_status`), or a
`handover` puts down every active start (`item_starts`). For an update's task, the
reply or `task_status` `done` that answers it ends the start (`workflows.handed_over`). A
start is the agent's word that it has the task in hand: the task reads `running` until
then, across turns, or until the session's generation that wrote it ends
(`activity.start_holds`). A later start on the same task replaces it, renewing its line
and age.

Any agent session can change the status of any open own task, whoever opened or last
started it: a start shows who is at work, and gives no right over the task's lifecycle.
The user decided this. Letting only the session that last started an own task end it would make another session start it first, a step that protects nothing.

Admission (`task_error`) accepts a `task` on a thread, the page, any element, or a
widget the newest revision declares (`work.widget_seat_error`). It accepts a `start` on
an open own task or an update's open task, and a `task_status` on an open own task or
with `state="done"` on a press on a page widget. `TaskReading` reads each own task from
the admitted log. `work_state` serves each standing as `activity` reads it. `commands.tasks`
writes the records for `leaf task`.

A plan (`plans`) arranges tasks and questions into an outline without owning them, so no
rule here reads it.

Experimental: tasks and the two lists are new, and their shape is expected to
change a lot. Change them freely; nothing outside this repository depends on them.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from functools import cached_property

from leaf.base.findings import Finding
from leaf.base.sessions import acting_turn
from leaf.base.standing import ended, event_reference, is_open, on
from leaf.log.events import unshown, withdrawn_ids
from leaf.log.thread_context import thread_ids, thread_names
from leaf.source.passages import collapse

# What `task create` takes for the page as a whole; any other id names a widget or an
# element of the page.
PAGE_SUBJECT = "page"

_TERMINAL_STATES = frozenset({"done", "failed", "dropped"})


def task_fields(
    state: str | None, text: str | None, gates: Sequence[str] | None
) -> dict:
    """The fields a task status, a new own task and a reply opening one share.
    New work can omit its default state. A start carries its own status line."""
    fields = {}
    if state is not None:
        fields["state"] = state
    if text is not None:
        if state == "on_hold":
            fields["waiting_on"] = collapse(text)
        else:
            fields["detail"] = text
    if gates:
        fields["gates"] = list(gates)
    return fields


def own_task_reading(event: dict, threads: dict[str, str]) -> dict | None:
    """The reading of an event that opens an own task: a `task` event or a reply that
    carries one.

    `threads` is `thread_context.thread_names`, which names the thread a reply's own
    task stands on. A reply's own task keeps the reply's identity, as its start does."""
    if event["kind"] == "task":
        return event
    if event["kind"] == "reply" and "task" in event:
        spec = event["task"]
        return {
            **{key: value for key, value in event.items() if key != "task"},
            "kind": "task",
            "subject": {"kind": "thread", "id": threads[event["id"]]},
            **spec,
        }
    return None


def start_event(item: str, text: str, identity: dict) -> dict:
    """Build the `start` event taking `item` in hand with `text` as its status line,
    carrying the turn the posting session acts in (`sessions.acting_turn`)."""
    turn = acting_turn(identity.get("session"))
    return {
        "kind": "start",
        "author": "agent",
        **identity,
        "item": item,
        "text": text,
        **({"turn": turn} if turn else {}),
    }


def start_reading(event: dict) -> dict | None:
    """One work-start reading, from an explicit start or addressed progress message.

    A progress message retains its message identity and history while atomically
    taking the declared input in hand. Its text is the status line.
    """
    if event["kind"] == "start":
        return event
    if event["kind"] == "reply" and "start" in event:
        return {**event, "kind": "start", **event["start"]}
    return None


def item_starts(events: list) -> dict[str, dict]:
    """The start in force on each item, by the item's id: the newest naming it, unless
    a status change or ending (`task_status`), or a `handover` came after it."""
    starts: dict[str, dict] = {}
    for event in events:
        if start := start_reading(event):
            starts[start["item"]] = start
        elif event["kind"] == "task_status":
            starts.pop(event["item"], None)
        elif event["kind"] == "handover":
            starts.clear()
    return starts


def last_start(events: list) -> str | None:
    """When the agent last took an item in hand, which renews the turn that did."""
    return next(
        (event["ts"] for event in reversed(events) if start_reading(event)), None
    )


def running(start: dict) -> dict:
    """The reading a start gives the item it names: the line, when and by whom, and
    the turn that wrote it (`sessions.acting_turn`)."""
    return {
        "id": start["id"],
        "item": start["item"],
        "text": start["text"],
        "seq": start["seq"],
        "ts": start["ts"],
        "agent": start.get("agent"),
        "session": start.get("session"),
        "turn": start.get("turn"),
    }


def update_task(
    source: str,
    subject: dict,
    thread: str | None,
    message: str | None,
    *,
    next_actor: str | None,
    answer: dict | None = None,
) -> dict:
    """The task an update the user handed over opens: `source` is the input's
    event id, which is the task's id too, and `subject` the thread or widget it stands
    on. Open while someone owes it a move, ended once `answer`, the reply that answered
    it, stands. Its prompt names no words of its own: a row reads its thread's or
    widget's name. `activity` adds how far the agent has got with an open one (`taken_in`,
    `workflow`)."""
    return {
        "id": source,
        "source": {"kind": "update", "id": source, "subject": subject},
        "thread": thread,
        "message": message,
        "prompt": {"text": None, "target": subject["id"]},
        "answer": {"value": None, "event": event_reference(answer)} if answer else None,
        "end": None,
        **(ended("done") if answer else on(next_actor)),
        "taken_in": answer is not None,
        "workflow": None,
    }


def answer_address(record: dict) -> dict:
    """The operation that answers an update's task: a thread reply, or for a press on a
    page widget, `leaf task status … done` (`status`).
    Reply addresses use the logged event's `parent` (message) and `responds` (exact
    input), which differ for edits and widget actions in thread markup.
    """
    source = record["source"]
    if record["thread"] is None:
        return {"kind": "status", "action": source["id"]}
    return {
        "kind": "reply",
        "parent": record["message"]
        if source["subject"]["kind"] == "thread"
        else record["thread"],
        "responds": source["id"],
    }


def _end(event: dict, detail: str | None) -> dict:
    """How an event ended an own task, as a record's `end`: the detail it gave, and which
    event, when and by whom."""
    return {
        "detail": detail,
        "event": {key: event[key] for key in ("id", "seq", "ts", "author")},
    }


@dataclass(frozen=True)
class TaskReading:
    """Task facts for one admitted log: the starts on every task, and the agent's own
    tasks. Consumers share this in-memory reading; no derived state survives the
    transaction or chooses a different event basis."""

    events: list

    @cached_property
    def withdrawn(self) -> set:
        return withdrawn_ids(self.events)

    @cached_property
    def starts(self) -> dict:
        return item_starts(self.events)

    @cached_property
    def own_tasks(self) -> list[dict]:
        """Fold the durable own-task records. A start promotes
        the work to waiting even after a handover puts the start down. Only
        `item_starts` decides which starts survive."""
        own_tasks: dict[str, dict] = {}
        threads = thread_names(self.events)
        for event in self.events:
            if opened := own_task_reading(event, threads):
                identity = opened["id"]
                subject = opened["subject"]
                start = self.starts.get(identity)
                own_tasks[identity] = {
                    "id": identity,
                    "source": {"kind": "task", "id": identity, "subject": subject},
                    "thread": subject["id"] if subject["kind"] == "thread" else None,
                    "message": None,
                    "prompt": {"text": opened["title"], "target": subject.get("id")},
                    "answer": None,
                    "end": None,
                    **on("agent"),
                    "state": opened.get("state", "waiting"),
                    "waiting_on": opened.get("waiting_on"),
                    "gates": list(opened.get("gates", [])),
                    "start": running(start) if start else None,
                    "seq": opened["seq"],
                    "ts": opened["ts"],
                    "agent": opened.get("agent"),
                    "session": opened.get("session"),
                    "revision": opened.get("revision"),
                }
            elif (start := start_reading(event)) and (
                identity := start["item"]
            ) in own_tasks:
                own_tasks[identity].update(state="waiting", waiting_on=None)
                own_tasks[identity].pop("following", None)
            elif (
                event["kind"] == "task_status"
                and (identity := event["item"]) in own_tasks
            ):
                own_task = own_tasks[identity]
                target = event["state"]
                own_task["waiting_on"] = event.get("waiting_on")
                if "following" in event:
                    own_task["following"] = event["following"]
                else:
                    own_task.pop("following", None)
                if target in _TERMINAL_STATES:
                    own_task.update(ended(target))
                    own_task["end"] = _end(event, event.get("detail"))
                else:
                    own_task["state"] = target
                    if "gates" in event:
                        own_task["gates"] = list(event["gates"])
        return list(own_tasks.values())

    @property
    def open_own_tasks(self) -> list[dict]:
        return [task for task in self.own_tasks if is_open(task)]


def _gates_error(gates: list[str] | None, items) -> Finding | None:
    """Every id in `gates` must name a widget question on the page or in a thread."""
    if not gates:
        return None
    widgets = {item["id"] for item in items() if item["source"]["kind"] == "widget"}
    for target in gates:
        if target not in widgets:
            return Finding("unknown-gate-target", values={"target": target})
    return None


def task_error(
    event: dict,
    log: TaskReading,
    *,
    seat_error,
    element_error,
    open_updates: set[str],
    page_batches: dict[str, str],
    items,
) -> Finding | None:
    """Why the append door refuses an own task, start, or status change, or None.

    An own task stands on an admitted thread, widget, page element or page, and any `gates`
    on it, on `task_status`, or on a reply opening one must name widget questions
    (`widget:<id>`). Replies can also open work on their own thread (`own_task_reading`). A
    start names an open own task or an update's open task (`open_updates`). `task_status`
    names an open own task, or — with `state == "done"` — a settleable press on a page
    widget (`page_batches`); naming a question or any other update is refused with how
    that item settles.
    """
    kind = event["kind"]
    if kind == "reply":
        return _gates_error((event.get("task") or {}).get("gates"), items)
    if kind == "task":
        subject = event["subject"]
        if subject["kind"] == "thread":
            if subject["id"] not in thread_ids(log.events) or subject["id"] in unshown(
                log.events, log.withdrawn
            ):
                return Finding("missing-thread", values={"thread": subject["id"]})
        elif subject["kind"] == "widget":
            if error := seat_error(subject["id"]):
                return error
        elif subject["kind"] == "element":
            if error := element_error(subject["id"]):
                return error
        return _gates_error(event.get("gates"), items)
    identity = event["item"]
    named = {"task": identity}
    own_task = next((each for each in log.own_tasks if each["id"] == identity), None)
    if own_task is not None and not is_open(own_task):
        return Finding("ended-task", values={**named, "state": own_task["outcome"]})
    if kind == "start":
        if own_task is not None or identity in open_updates:
            return None
        return Finding("unowed-start", values={"item": identity})
    target = event["state"]
    if own_task is None:
        if (settle_id := page_batches.get(identity)) is not None:
            if target == "done" and settle_id == identity:
                return None
            return Finding(
                "update-status", values={"item": identity, "settle": settle_id}
            )
        if identity in open_updates:
            return Finding("update-status", values={"item": identity})
        if any(
            logged["id"] == identity
            and logged["kind"] == "action"
            and logged.get("author") == "user"
            for logged in log.events
        ):
            return Finding("unowed-update", values={"item": identity})
        item = next((item for item in items() if identity == item["id"]), None)
        if item is not None:
            return Finding(
                "question-end",
                values={**named, "message": item["message"]},
            )
        return Finding("unknown-task", values=named)
    return _gates_error(event.get("gates"), items)
