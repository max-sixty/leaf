"""To-dos, the work the agent owes, and the item the agent is working on.

A to-do is work the agent owes, on its On <agent> list: an obligation record whose
source is the agent's own promise (`source.kind` `todo`), which says where it stands as
every record does (`standing`). Nothing is a to-do on the
user: everything On Me is an obligation whose source says how the user answers it,
a widget's own controls or a reply in a thread (`obligations`), so Leaf adds no Done
of its own to any of them. The user chose this over a to-do on the user
(`leaf task create --on user`): the widget or thread
an ask stands on is sovereign over how it is answered, and a step such as trying a
build is asked in a thread, which the user's reply answers, in words or a reaction.

An item on the agent's list is either an update it owes an answer, whose id is the
update's event id (`workflows`), or a to-do it opened. `leaf task status ... running` writes a
`start` event naming one item and the line the page's status shows as Working, and the
item is in hand from then on. An ephemeral reply writes the same start, with its text
as the line, on an owed update it addresses, or on the open to-do an answer opened,
addressed by that answer's update or the to-do's own message (`thread.post_reply`), so
the thread and the Working line show the same words.

A to-do is on a thread, a page widget, an element, or the whole page.
`leaf task create` writes a `todo` event. A reply that promises work it doesn't
deliver carries `todo: {title, state?, waiting_on?, gates?}`, which opens a to-do on
the reply's thread under the reply's id (`todo_reading`), so one write answers the
message and keeps the work on the agent. The to-do stays open until a `task_status`
gives it a terminal state (`done`, `failed` or `dropped`), with a detail saying where
the result is or why there is none. A reply, a resolution, another version, or the end of the
session that opened it leaves it open; that is what a to-do adds over an update, which
its answer settles. An open to-do keeps its thread the agent's (`standing.leading`),
counts under `queues.on_agent` in `page state`, and shows in the page's status.
`../../../skills/leaf/references/conversation-loop.md` tells the agent which work gets a to-do.

Any open to-do can start, change state or end. A new to-do waits for the agent
(`waiting`) unless deferred (`later`, as for a new plan step) or parked on an
external dependency (`on_hold`). Only waiting work without a live start wakes
the agent on idle. Each delivery lists the work on hold (`delivery.batch_data`).

The agent names the dependency in `waiting_on` and can also give the other
to-do's page directory and id in `following`. A page never reads another
to fold its own log. Only the agent decides when that wait is over. A start
promotes deferred or parked work to `waiting` and clears the wait. A status
change clears the start and sets the new state. An ended to-do reads `done` with
its outcome (`standing.ended`).

`gates` on a `todo`, open `task_status`, or `reply` carrying `todo` lists widget
obligation ids (`widget:<id>`) that wait on the to-do (`obligations.apply_todo_gates`).
An answering `reply` that omits it gates the decisions the input it answers held
(`thread.post_reply`). Omitting `gates` on an open `task_status` keeps the to-do's
existing gates intact.

A `task_status` names an open to-do, or — with `state="done"` — an owed page action,
which settles that update (`workflows.handed_over`). A question the agent asked in a
thread, which the user answered elsewhere or which no longer applies, ends when the agent
resolves the thread (`obligations`).

A start lasts until its item ends (`task_status`), changes state (`task_status`), or a
`status` declaration puts down every active start (`item_starts`). For an update, the
reply or `task_status` `done` that answers it ends the start (`workflows.handed_over`). A
start is the agent's word that it has the item in hand: the item reads `running` until
then, across turns, or until the session's generation that wrote it ends
(`activity.start_holds`). A later start on the same item replaces it, renewing its line
and age.

Any agent session can change the status of any open to-do, whoever opened or last started
it: a start shows who is at work, and gives no right over the to-do's lifecycle. The
user decided this. Letting only the session that last started a to-do end it would make
another session start the to-do first, a step that protects nothing.

Admission (`todo_error`) accepts a `todo` on a thread, the page, any element, or a
widget the newest revision declares (`work.widget_seat_error`). It accepts a `start` on
an open to-do or an owed update, and a `task_status` on an open to-do or with
`state="done"` on an owed page action. `TodoReading` reads each record from the admitted
log. `work_state` serves each standing as `activity` reads it. `tasks` writes the
records for `leaf task`.

A plan (`plans`) arranges to-dos and obligations into an outline without owning them, so no
rule here reads it.

Experimental: to-dos and the two lists are new, and their shape is expected to
change a lot. Change them freely; nothing outside this repository depends on them.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from functools import cached_property

from leaf.base.findings import Finding
from leaf.base.sessions import acting_turn
from leaf.base.standing import ended, is_open, on
from leaf.log.events import taken_back, unshown
from leaf.log.thread_context import thread_ids, thread_names
from leaf.source.passages import fitted
from leaf.source.registry.kernel import wait_limit

# What `task create` takes for the page as a whole; any other id names a widget or an
# element of the page.
PAGE_SUBJECT = "page"

_TERMINAL_STATES = frozenset({"done", "failed", "dropped"})


def task_fields(
    state: str | None, text: str | None, gates: Sequence[str] | None
) -> dict:
    """The fields a task status, a new to-do and a reply promising work share.
    New work can omit its default state. A start carries its own working line."""
    fields = {}
    if state is not None:
        fields["state"] = state
    if text is not None:
        if state == "on_hold":
            fields["waiting_on"] = fitted(text, wait_limit())
        else:
            fields["detail"] = text
    if gates:
        fields["gates"] = list(gates)
    return fields


def todo_reading(event: dict, threads: dict[str, str]) -> dict | None:
    """One to-do-opening reading, from a `todo` event or a reply that carries one.

    `threads` is `thread_context.thread_names`, which names the thread a reply's
    to-do stands on. A reply's to-do keeps the reply's identity, as its start does."""
    if event["kind"] == "todo":
        return event
    if event["kind"] == "reply" and "todo" in event:
        spec = event["todo"]
        return {
            **{key: value for key, value in event.items() if key != "todo"},
            "kind": "todo",
            "subject": {"kind": "thread", "id": threads[event["id"]]},
            **spec,
        }
    return None


def start_event(item: str, text: str, identity: dict) -> dict:
    """Build the `start` event taking `item` in hand with `text` as its working line,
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
    """One work-start reading, from an explicit start or addressed progress reply.

    A progress reply retains its message identity and history while atomically
    taking the declared input in hand. Its text is the same visible Working line.
    """
    if event["kind"] == "start":
        return event
    if event["kind"] == "reply" and "start" in event:
        return {**event, "kind": "start", **event["start"]}
    return None


def item_starts(events: list) -> dict[str, dict]:
    """The start in force on each item, by the item's id: the newest naming it, unless
    a status change or ending (`task_status`), or a `status` declaration came after it."""
    starts: dict[str, dict] = {}
    for event in events:
        if start := start_reading(event):
            starts[start["item"]] = start
        elif event["kind"] == "task_status":
            starts.pop(event["item"], None)
        elif event["kind"] == "status":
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


def _end(event: dict, detail: str | None) -> dict:
    """How an event ended a to-do, as a record's `end`: the detail it gave, and which
    event, when and by whom."""
    return {
        "detail": detail,
        "event": {key: event[key] for key in ("id", "seq", "ts", "author")},
    }


@dataclass(frozen=True)
class TodoReading:
    """To-do facts for one admitted log. Consumers share this in-memory reading;
    no derived state survives the transaction or chooses a different event basis."""

    events: list

    @cached_property
    def withdrawn(self) -> set:
        return taken_back(self.events)

    @cached_property
    def starts(self) -> dict:
        return item_starts(self.events)

    @cached_property
    def todos(self) -> list[dict]:
        """Fold the durable records. A start promotes
        the work to waiting even after a declaration puts the start down. Only
        `item_starts` decides which starts survive."""
        todos: dict[str, dict] = {}
        threads = thread_names(self.events)
        for event in self.events:
            if opened := todo_reading(event, threads):
                identity = opened["id"]
                subject = opened["subject"]
                start = self.starts.get(identity)
                todos[identity] = {
                    "id": identity,
                    "source": {"kind": "todo", "id": identity, "subject": subject},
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
            ) in todos:
                todos[identity].update(state="waiting", waiting_on=None)
                todos[identity].pop("following", None)
            elif (
                event["kind"] == "task_status" and (identity := event["item"]) in todos
            ):
                todo = todos[identity]
                target = event["state"]
                todo["waiting_on"] = event.get("waiting_on")
                if "following" in event:
                    todo["following"] = event["following"]
                else:
                    todo.pop("following", None)
                if target in _TERMINAL_STATES:
                    todo.update(ended(target))
                    todo["end"] = _end(event, event.get("detail"))
                else:
                    todo["state"] = target
                    if "gates" in event:
                        todo["gates"] = list(event["gates"])
        return list(todos.values())

    @property
    def owed(self) -> list[dict]:
        return [todo for todo in self.todos if is_open(todo)]


def _gates_error(gates: list[str] | None, items) -> Finding | None:
    """Every id in `gates` must name a widget obligation on the page or in a thread."""
    if not gates:
        return None
    widgets = {item["id"] for item in items() if item["source"]["kind"] == "widget"}
    for target in gates:
        if target not in widgets:
            return Finding("unknown-gate-target", values={"target": target})
    return None


def todo_error(
    event: dict,
    log: TodoReading,
    *,
    seat_error,
    element_error,
    owed: set[str],
    page_batches: dict[str, str],
    items,
) -> Finding | None:
    """Why the append door refuses a to-do, start, or status change, or None.

    A to-do stands on an admitted thread, widget, page element or page, and any `gates`
    on it, on `task_status`, or on a reply opening one must name widget obligations
    (`widget:<id>`). Replies can also open work on their own thread (`todo_reading`). A
    start names an open to-do or an owed update. `task_status` names an open to-do,
    or — with `state == "done"` — a settleable page action
    (`page_batches`); naming a user obligation or any other update is refused with how
    that item settles.
    """
    kind = event["kind"]
    if kind == "reply":
        return _gates_error((event.get("todo") or {}).get("gates"), items)
    if kind == "todo":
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
    named = {"todo": identity}
    todo = next((todo for todo in log.todos if todo["id"] == identity), None)
    if todo is not None and not is_open(todo):
        return Finding("ended-todo", values={**named, "state": todo["outcome"]})
    if kind == "start":
        if todo is not None or identity in owed:
            return None
        return Finding("unowed-start", values={"item": identity})
    target = event["state"]
    if todo is None:
        if (settle_id := page_batches.get(identity)) is not None:
            if target == "done" and settle_id == identity:
                return None
            return Finding(
                "update-status", values={"item": identity, "settle": settle_id}
            )
        if identity in owed:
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
                "obligation-end",
                values={**named, "message": item["message"]},
            )
        return Finding("unknown-todo", values=named)
    return _gates_error(event.get("gates"), items)
