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
message and keeps the work on the agent. The to-do stays open until a `todo_status`
gives it a terminal state (`done`, `failed` or `dropped`), with a detail saying where
the result is or why there is none, or until a stamped version naming its widget with
`--completes` ends it `done`. A reply, a resolution, another version, or the end of the
session that opened it leaves it open; that is what a to-do adds over an update, which
its answer settles. An open to-do keeps its thread the agent's (`standing.leading`),
counts under `queues.on_agent` in `page state`, and shows in the page's status.
`../../../skills/leaf/references/conversation-loop.md` tells the agent which work gets a to-do.

A to-do is a five-state machine (`TODO_TRANSITIONS`) owned here, separating its durable
state (`waiting`, `later`, `on_hold`, `closed`) from its live execution lease
(`started`):

- `waiting`: ready for work now (`state="waiting"`), with no active start lease;
  default for `leaf task create` and `leaf thread reply --todo`, written by `leaf task
  status … active`, and where `leaf page open` (`status`) puts down an active start
  lease. Wakes once on idle when not running.
- `later`: deferred backlog (`state="later"`), set via `leaf task create --status later`,
  `leaf thread reply --todo … --later`, `leaf task status … later`, or newly created
  `leaf task plan` steps; visible on On `<agent>` and never wakes until promoted to
  `waiting` (`active`) or `started`.
- `on_hold`: explicitly parked on something outside the agent's control
  (`state="on_hold"`), set via `leaf task create --status on-hold --text "…"`,
  `leaf thread reply --todo … --on-hold "…"`, or `leaf task status … on-hold --text "…"`;
  clears any active start lease and suppresses idle wakes while staying listed in each
  delivery's `on_hold` list (`delivery.batch_data`).
- `started`: held by a `start` lease (`leaf task create --status running --text "…"`,
  `leaf thread reply --todo … --running "…"`, `leaf task status … running`, or an
  addressed `--ephemeral` reply), durable state `waiting`; `activity` projects this state
  against live turn presence (`running` while its lease holds, including
  `reason="terminal"`, and `stalled` with `stopped`/`quiet` once it lapses).
- `closed`: terminal (`state="done"`, `outcome` `done`, `failed`, or `dropped`) via
  `todo_status` or `--completes`.

`waiting_on` holds the agent's words rather than an id on the page, since what work
waits on is as often off the page, such as a review or another session's change. Leaf
reads nothing from the words: it shows them and never decides the wait is over. Starting
a `later` or `on_hold` to-do moves it to `started` and clears `waiting_on`;
`todo_status` moves any non-closed to-do to `waiting`, `later`, `on_hold`, `done`,
`failed`, or `dropped`, and clears any active start lease.

`gates` on a `todo`, open `todo_status`, or `reply` carrying `todo` lists widget
obligation ids (`widget:<id>`) that wait on the to-do (`obligations.apply_todo_gates`).
Omitting `gates` on an open `todo_status` keeps the to-do's existing gates intact.

A `todo_status` names only a to-do. A question the agent asked in a thread,
which the user answered elsewhere or which no longer applies, ends when the agent
resolves the thread (`obligations`).

A start lasts until its item ends (`todo_status` / `--completes`), changes state
(`todo_status`), or a `status` declaration puts down every active start (`item_starts`).
For an update, the reply or stamped version that answers it ends the start
(`workflows.handed_over`). A start is a lease on the item, held by the turn that wrote it:
the item reads `running` while that turn runs, and once the turn ends with the item still
in hand, `stalled` (`activity`). Work that outlives the turn is whatever else holds the
lease, another session's start or the claimant's background work (`standing`). A later
start on the same item replaces it, which is how the next turn takes the item up again. A
start on a page declared `closed` reopens the page (`activity.declaration`).

Any agent session can change the status of any open to-do, whoever opened or last started
it: a start shows who is at work, and gives no right over the to-do's lifecycle. The
user decided this. Letting only the session that last started a to-do end it would make
another session start the to-do first, a step that protects nothing.

Admission (`todo_error`) accepts a `todo` on a thread, the page, any element, or a
widget the newest revision declares (`work.widget_seat_error`). It accepts a `start` on
an open to-do or an owed update, and a `todo_status` on any non-closed to-do per
`TODO_TRANSITIONS`. `TodoReading` replays the state machine once for the log,
and `work_state` serves each standing as `activity` reads it. The `leaf task` commands
that write them are `tasks`'.

A plan (`plans`) arranges to-dos and obligations into an outline without owning them, so no
rule here reads it.

Experimental: to-dos and the two lists are new, and their shape is expected to
change a lot. Change them freely; nothing outside this repository depends on them.
"""

from dataclasses import dataclass
from functools import cached_property
from typing import Literal

from leaf.base.findings import Finding
from leaf.base.sessions import acting_turn
from leaf.base.standing import ended, is_open, on
from leaf.log.events import note_settlements, taken_back, unshown
from leaf.log.thread_context import thread_ids, thread_names

# What `task create` takes for the page as a whole; any other id names a widget or an
# element of the page.
PAGE_SUBJECT = "page"

TodoDurableState = Literal["waiting", "later", "on_hold"]
TodoLogState = Literal["waiting", "later", "on_hold", "started", "closed"]
TodoAction = Literal["start", "waiting", "later", "on_hold", "status", "end"]

_OPEN_LOG_STATES: tuple[TodoLogState, ...] = ("waiting", "later", "on_hold", "started")
_TERMINAL_STATES = frozenset({"done", "failed", "dropped"})

# Canonical durable transition table for a to-do's log state. `closed` is terminal;
# `status` (`leaf page open`) puts down only active starts (`started -> waiting`),
# leaving durable states (`waiting`, `later`, `on_hold`) intact.
TODO_TRANSITIONS: dict[tuple[TodoLogState, TodoAction], TodoLogState] = {
    **{(state, "start"): "started" for state in _OPEN_LOG_STATES},
    **{(state, "waiting"): "waiting" for state in _OPEN_LOG_STATES},
    **{(state, "later"): "later" for state in _OPEN_LOG_STATES},
    **{(state, "on_hold"): "on_hold" for state in _OPEN_LOG_STATES},
    ("started", "status"): "waiting",
    **{(state, "end"): "closed" for state in _OPEN_LOG_STATES},
}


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


def start_event(claim: dict | None, item: str, text: str, identity: dict) -> dict:
    """Build the `start` event taking `item` in hand with `text` as its working line,
    carrying the posting session's active turn when it holds `claim`."""
    turn = acting_turn(claim, identity.get("session"))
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
    a status change or ending (`todo_status` or `note --completes`), or a `status`
    declaration came after it."""
    starts: dict[str, dict] = {}
    for event in events:
        if start := start_reading(event):
            starts[start["item"]] = start
        elif event["kind"] == "todo_status":
            starts.pop(event["todo"], None)
        elif event["kind"] == "note":
            for identity in note_settlements(event, "todo"):
                starts.pop(identity, None)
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
    the turn it holds the item for (`turn` is None for a start another session
    wrote)."""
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
    def _reduced(self) -> tuple[list[dict], dict[str, TodoLogState], dict[str, int]]:
        return _reduce_todos(self.events)

    @property
    def todos(self) -> list[dict]:
        return self._reduced[0]

    @property
    def states(self) -> dict[str, TodoLogState]:
        """Each to-do's current durable log state (`TODO_TRANSITIONS`), by to-do id."""
        return self._reduced[1]

    @property
    def progress_seqs(self) -> dict[str, int]:
        """Newest progress seq per to-do (opening, latest `start`, or `todo_status`)."""
        return self._reduced[2]

    @property
    def owed(self) -> list[dict]:
        return [todo for todo in self.todos if is_open(todo)]


def _initial_state(event: dict) -> TodoDurableState:
    return event.get("state", "waiting")


def _reduce_todos(
    events: list,
) -> tuple[list[dict], dict[str, TodoLogState], dict[str, int]]:
    """Replay every to-do through `TODO_TRANSITIONS` in one chronological pass.

    Returns `(todos, states, progress_seqs)`:
    - `todos`: the obligation records with durable `state` (`waiting | later | on_hold |
      done`), `waiting_on` set iff `state == "on_hold"`, and `start` set iff
      `states[id] == "started"`.
    - `states`: durable log state per to-do id (`waiting`, `later`, `on_hold`,
      `started`, `closed`).
    - `progress_seqs`: newest progress seq per to-do (creation, `start`, or `todo_status`).
    """
    todos: dict[str, dict] = {}
    states: dict[str, TodoLogState] = {}
    progress_seqs: dict[str, int] = {}
    threads = thread_names(events)
    for event in events:
        kind = event["kind"]
        if opened := todo_reading(event, threads):
            subject = opened["subject"]
            waiting_on = opened.get("waiting_on")
            durable_state = _initial_state(opened)
            identity = opened["id"]
            todos[identity] = {
                "id": identity,
                "source": {"kind": "todo", "id": identity, "subject": subject},
                "thread": subject["id"] if subject["kind"] == "thread" else None,
                "message": None,
                "prompt": {"text": opened["title"], "target": subject.get("id")},
                "answer": None,
                "end": None,
                **on("agent"),
                "state": durable_state,
                "waiting_on": waiting_on if durable_state == "on_hold" else None,
                "gates": list(opened.get("gates") or []),
                "start": None,
                "seq": opened["seq"],
                "ts": opened["ts"],
                "agent": opened.get("agent"),
                "session": opened.get("session"),
                "revision": opened.get("revision"),
            }
            states[identity] = durable_state
            progress_seqs[identity] = opened["seq"]
        elif (start := start_reading(event)) and (identity := start["item"]) in todos:
            if next_state := TODO_TRANSITIONS.get((states[identity], "start")):
                states[identity] = next_state
                todos[identity]["state"] = "waiting"
                todos[identity]["waiting_on"] = None
                todos[identity]["start"] = running(start)
                progress_seqs[identity] = max(progress_seqs[identity], start["seq"])
        elif kind == "todo_status" and (identity := event["todo"]) in todos:
            target = event["state"]
            if target in _TERMINAL_STATES:
                if next_state := TODO_TRANSITIONS.get((states[identity], "end")):
                    states[identity] = next_state
                    todo = todos[identity]
                    todo.update(ended(target))
                    todo["end"] = _end(event, event.get("detail"))
                    todo["start"] = None
                    todo["waiting_on"] = None
            elif next_state := TODO_TRANSITIONS.get((states[identity], target)):
                states[identity] = next_state
                todo = todos[identity]
                todo["state"] = target
                todo["waiting_on"] = (
                    event["waiting_on"] if target == "on_hold" else None
                )
                if "gates" in event:
                    todo["gates"] = list(event["gates"])
                todo["start"] = None
                progress_seqs[identity] = max(progress_seqs[identity], event["seq"])
        elif kind == "status":
            for identity, state in list(states.items()):
                if next_state := TODO_TRANSITIONS.get((state, "status")):
                    states[identity] = next_state
                    todos[identity]["start"] = None
        elif kind == "note":
            for identity in note_settlements(event, "todo"):
                if identity in todos and (
                    next_state := TODO_TRANSITIONS.get((states[identity], "end"))
                ):
                    states[identity] = next_state
                    todo = todos[identity]
                    todo.update(ended("done"))
                    todo["end"] = _end(event, f"v{event['version']}")
                    todo["start"] = None
                    todo["waiting_on"] = None
    return list(todos.values()), states, progress_seqs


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
    items,
) -> Finding | None:
    """Why the append door refuses a to-do, start, or status change, or None.

    A to-do stands on an admitted thread, widget, page element or page, and any `gates`
    on it, on `todo_status`, or on a reply opening one must name widget obligations
    (`widget:<id>`). Replies can also open work on their own thread (`todo_reading`). A
    start names an open to-do or an owed update. `todo_status` names a non-closed to-do
    (`TODO_TRANSITIONS`), and naming a user obligation or owed update is refused with
    how that item settles.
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
    if kind == "start":
        item = event["item"]
        if item in owed or (
            (state := log.states.get(item)) is not None
            and (state, "start") in TODO_TRANSITIONS
        ):
            return None
        if (
            ended_todo := next((todo for todo in log.todos if todo["id"] == item), None)
        ) is not None and ended_todo.get("outcome"):
            return Finding(
                "ended-todo", values={"todo": item, "state": ended_todo["outcome"]}
            )
        return Finding("unowed-start", values={"item": item})
    if kind != "todo_status":
        return None
    identity = event["todo"]
    named = {"todo": identity}
    target = event["state"]
    action: TodoAction = "end" if target in _TERMINAL_STATES else target
    todo = next((todo for todo in log.todos if todo["id"] == identity), None)
    if todo is None:
        raw_update = identity.removeprefix("update:")
        if identity in owed or raw_update in owed:
            return Finding("update-status", values={"item": raw_update})
        item = next((item for item in items() if identity == item["id"]), None)
        if item is not None:
            return Finding(
                "obligation-end",
                values={**named, "message": item["message"]},
            )
        return Finding("unknown-todo", values=named)
    state = log.states[identity]
    if (state, action) not in TODO_TRANSITIONS:
        return Finding("ended-todo", values={**named, "state": todo["outcome"]})
    return _gates_error(event.get("gates"), items)
