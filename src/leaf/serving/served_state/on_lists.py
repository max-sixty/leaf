"""The two lists, On Me (`on_user`) and On <agent> (`on_agent`): what is on the user,
what is on the agent, and what each has finished (`done`).

A row names a question (`questions.py`) or a task (`tasks.py`), and its `kind` says
which. A user row is a question a message or a widget asks, or a task a harness handed
back for resending (`workflows.handed_over`); an agent row is a task an update opened or
the agent opened itself. Each source owns
completion: a message's question takes a reply, a widget's its declared answer, an
update's task the answer to it, and only the agent ends its own task.
A browser view serves these lists and `page state` prints them, so their counts and
membership agree. Which list a row stands on is a function of its record (`row_list`),
so the browser keeps each served row, and places it and a row for each task its
unresolved sends open on the list its own record of the row says
(`browser/runtime/state/semantic-application.js`, `localOnLists`).

On Me holds records whose next actor is the user. On <agent> holds the open tasks
updates opened, then the agent's own. A widget's question becomes the agent's
while a thread about it awaits the agent's word or an open own task names it in
`gates`; that thread's newest unanswered turn or that own task already stands on
On <agent> as a task, so On <agent> lists that task alone
(`questions.anchors_with_agent`, `questions.apply_task_gates`,
`questions.thread_question_readings`).

On Me has one row per place the user has a move at, since the walk over it (`m`)
stops once at each place and the panel draws a card per row. The questions the user
answers in words in one thread, its asking messages, are answered by one reply, so they
share the thread's row, the first of them leading.
That row joins the row of an open question on the page the thread is about
(`questions.thread_topics`, the relation that hands such a question to the agent
while the thread awaits its word), since a question and the thread about it are one
place: an answer about a decision rides on the decision's row. Each question still
settles by its own rule, so a decision answered leaves the thread's questions on a row
of their own until the user replies or resolves the thread.

A row names its side (`kind`), its subject, the list it stands on (`owner`), the
thread it stands in, and the questions it carries beside its own (`also`). A row
names its record by `id` and carries no copy of it: the view serves each question in
`questions` and each task in `tasks`, and the record says where it stands (`standing`)
and what opened or asked it (`source`), so a row's reader takes whether the agent has
it in hand, and how a done one ended, from there. The browser's publisher joins each
row to its current record. On <agent> orders the updates' tasks by their strongest
workflow (`work_state.served_workflows`), the order every surface showing one of
several reads.

A row that leaves a list lands in Done, whose `owner` names the list: the records no
longer open, which an update's task is when the agent's reply answered it, a widget's
question when the user answered it, here or elsewhere, or it was withdrawn, and an
own task when the agent ended it. Done is served newest first by when each ended, and a
row without a time goes last. A press on a page widget settles when
`leaf task status <page> <id> done` ends its task, and its widget's question carries
that ending, so the task leaves the inventory and lands in no Done.
"""

from leaf.base.standing import is_open, is_task
from leaf.base.state import aware_instant
from leaf.log.questions import answered_in_words, thread_topics
from leaf.records.goals import waits_on_step


def _subject(record: dict) -> dict:
    """What a record's row stands on: a task's own subject, a question's widget or
    thread, or the page."""
    source = record["source"]
    if is_task(record):
        return source["subject"]
    if source["kind"] == "message":
        return {"kind": "thread", "id": record["thread"]}
    if source["kind"] == "widget":
        return {"kind": "widget", "id": source["id"]}
    return {"kind": "page"}


def _record_row(record: dict, owner: str) -> dict:
    """One record's row on `owner`'s list. It names the record by `id` and its side by
    `kind`: the record is the view's `questions` or `tasks` entry."""
    return {
        "kind": "task" if is_task(record) else "question",
        "id": record["id"],
        "owner": owner,
        "subject": _subject(record),
        "thread": record["thread"],
        "also": [],
    }


def _ended_at(record: dict) -> str | None:
    """When a done record ended: the agent's end's time, or its answer's."""
    return ((record["end"] or record["answer"] or {}).get("event") or {}).get("ts")


def row_list(record: dict) -> str | None:
    """The list a record's row stands on: `done` once it ended, `on_user` while the move
    is the user's, and `on_agent` while it is the agent's on a task. A question whose
    turn is the agent's stands on none, since the task it waits on stands there for
    it, and nor does a goal that only waits on one of its steps
    (`goals.waits_on_step`), since the step does."""
    if not is_open(record):
        return "done"
    if record["next_actor"] == "user":
        return "on_user"
    if (
        record["next_actor"] == "agent"
        and is_task(record)
        and not waits_on_step(record)
    ):
        return "on_agent"
    return None


def _on_user(records: list[dict], threads: dict, within: dict) -> list[dict]:
    """On Me's rows, one per place the user has a move at: questions, then the tasks
    to send again."""
    users = [record for record in records if row_list(record) == "on_user"]
    rows = []
    in_thread: dict[str, dict] = {}
    for record in sorted(users, key=is_task):
        thread = record["thread"]
        if thread is not None and answered_in_words(record):
            if thread in in_thread:
                in_thread[thread]["also"].append(record["id"])
                continue
            in_thread[thread] = _record_row(record, "user")
            rows.append(in_thread[thread])
        else:
            rows.append(_record_row(record, "user"))
    page = [
        record
        for record in records
        if record["thread"] is None and record["source"]["kind"] == "widget"
    ]
    # A question on no thread is a page widget's.
    asks = {
        row["id"]: row
        for row in rows
        if row["kind"] == "question" and row["thread"] is None
    }
    topics = thread_topics({key: threads[key] for key in in_thread}, page, within)
    for identity, row in in_thread.items():
        joined = next(
            (asks[record["id"]] for record in topics[identity] if record["id"] in asks),
            None,
        )
        if joined is not None:
            joined["also"] += [row["id"], *row["also"]]
            rows.remove(row)
    return rows


def on_lists(
    workflows: list[dict], records: list[dict], threads: dict, within: dict
) -> dict:
    """Select records once, each by its list (`row_list`).

    `workflows` are served strongest first, and `records` are the view's questions and
    then its tasks, each in inventory order. `threads` are the page's threads by id and
    `within` the document's containment, which say what a thread is about."""
    on_user = _on_user(records, threads, within)
    agents = [record for record in records if row_list(record) == "on_agent"]
    owing = {
        record["id"]: record
        for record in agents
        if record["source"]["kind"] == "update"
    }
    served = dict.fromkeys(
        workflow["task"] for workflow in workflows if workflow["task"] in owing
    )
    on_agent = [_record_row(owing[identity], "agent") for identity in served]
    on_agent += [
        _record_row(record, "agent")
        for record in agents
        if record["source"]["kind"] == "task"
    ]
    ended = sorted(
        (record for record in records if row_list(record) == "done"),
        key=lambda record: (
            (at := _ended_at(record)) is not None,
            aware_instant(at) if at else None,
        ),
        reverse=True,
    )
    done = [
        _record_row(record, "agent" if is_task(record) else "user") for record in ended
    ]
    return {"on_user": on_user, "on_agent": on_agent, "done": done}
