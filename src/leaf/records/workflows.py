"""The updates the user has handed over: each owed update's obligation and every
unsettled update's workflow.

One fold (`handed_over`) reads which updates the user has handed over and which have
settled, and emits two readings of them, each the one home of its facts:

- An **obligation record** (`obligations.update_obligation`) for each update an
  operation answers: what is owed and by whom. Its next actor is the agent while it owes
  the update an answer, the user once a harness handed the update back, and nobody once a
  reply answered it. `obligations.response_address` derives the operation, one of:

  - `{"kind": "reply", "parent": <message>, "responds": <event>}` — a thread message, or an
    action in an answered obligation in thread markup. The agent answers it with
    `leaf thread reply <answer.ref>`.
  - `{"kind": "task", "action": <action>}` — an answered page widget's newest unsettled
    action, settled explicitly with `leaf task status <page> <action> done`. The log stays
    the canonical store of user picks, drafts, and moves, so neither markup echo nor
    stamping settles an owed page action.

  Every consumer that holds the agent to something — delivery, `page state`, activity
  counts, the Stop hook, `leaf page close`, the On lists and each thread's `leading`
  record — reads these records rather than deciding again. `activity.turn_obligations` decides how long
  an owed update holds the agent's turn.

- A **workflow** for each unsettled update: its delivery, the evidence of how far it
  has reached the agent. `pickup` is the furthest a harness has carried it, `queued` or
  `opened` into a turn, and `start` the start in force on it; `activity` reads them
  with the claim and serves where it stands (`standing`), which the margin, the Page
  Map and a thread's receipt show. `obligation` names the record it serves, or is
  null for an update that owes nothing. `pickup_refs` maps each claim the update was
  delivered under to the newest `answer.ref` a pickup recorded for it
  (`delivery.record_pickup`); `activity` binds the ref the page's current claim can use
  onto the owed answer. An update no delivery has carried has no ref.

A record exists only for an update an operation names: the newest input the agent owes
an answer in a thread, the newest unsettled owed page action on a widget, an
update a harness handed back, and every input a reply answered. A thread's waiting
inputs are the user's turns there (`events.owed_updates`) and the user's newest owed
action on each unit of a widget a message there sent, such as a message and a pick after
it. They wait side by side in the thread's history (`events.settle`) and owe one reply,
since two would say the same thing twice. That reply is addressed to the newest and
settles them all, so each older input publishes no record, and its workflow names the
newest input's record. Similarly, an answered page widget's unsettled owed actions share
one obligation record addressed to the newest of them, so one `leaf task status <page>
<action> done` settles the widget's batch; removing the widget from a revision settles
it too, while a late `done` after removal is still admitted cleanly. A widget action that answers no obligation, such as an edit to a
user-owned draft or a moved card, owes nothing and publishes none. The log goes on
applying it to later readings of the document. Its receipt shows until the page takes it
in: on the page, until a later version's note or the widget leaves the
page; in thread markup, which no version rewrites, until the agent's next message in
that thread or a resolution after it. A settled page action leaves the inventory: its
widget's own record carries its ending. A turn or an owed
action the user's resolve closed over keeps its record and its workflow, since that
resolve settles nothing the agent owes; a closing that answers for the thread, such as
the agent's own resolve, leaves none (`events.owed_updates`). An update handed back waits
on the user, so closing the thread over it retires it.

Whether an update needs delivering is decided apart from its workflow. Admission
records whether the update changes the user's outstanding obligations, owed answers, work
in hand and explicitly requested widget input (`attention_reading`). Delivery keeps
that decision after the workflow settles.

An action on a widget whose obligation the user is still answering, such as a pick before
its group's Done or an action before a queue is empty, has no workflow yet; the
finishing action carries the receipt. Once the obligation is answered, every action on that
widget is owed, and `obligations` decides when that is.

When a harness gives up on an update, `thread.fail_answer` writes the failure, a reply
in the thread or a failed pickup of a page action, each carrying `failure`. The update's
record then waits on the user, and its workflow keeps the failed response
(`handed_back`), until the user acts again or a `task_status` `done` settles it. A failure
in a thread settles every input waiting there with the update, and each of them keeps a
handed-back workflow naming the update's record.
"""

from operator import itemgetter
from typing import NamedTuple

from leaf.base import standing
from leaf.log.events import (
    event_coordinate,
    exchange,
    is_answer,
    retractions,
    settle,
    turn_message,
    widget_messages,
)
from leaf.log.obligations import collection, update_obligation
from leaf.log.projection import PageReading
from leaf.records.todos import TodoReading
from leaf.source.registry.kernel import verb_writers


def attention_reading(readings) -> dict:
    """The obligations, requests and work in hand a gesture can change.

    Delivery progress, receipt-only updates and presentation are absent. Work in hand,
    an update the agent started or a to-do it opened on a thread or widget, also holds the
    widget inputs in force on its subject, even while an obligation is being composed:
    changing a pick under ongoing work changes that work before Done. Admission
    compares this reading on either side of the append and stores the result.
    A verb's explicit attention declaration includes its current input without
    inventing an obligation. Replacing or undoing that input changes this reading
    even when a version's note has settled its delivery workflow. A verb declaring
    `unsent` records what the user is still working on and hasn't sent, so its input
    is never part of work in hand.
    """
    work = readings.work
    page = work.page
    thread = work.thread
    workflows = work.workflows
    in_hand = [
        (item["id"], item["subject"]) for item in workflows if item["start"] is not None
    ] + [
        (todo["id"], todo["source"]["subject"])
        for todo in work.log.owed
        if todo["source"]["subject"]["kind"] != "page"
    ]
    inputs = [
        (source, spec)
        for projection in ([page.projection] if page is not None else [])
        + [thread.projection]
        for source, spec in projection.actions.values()
        if source["author"] == "user" and not spec.get("unsent")
    ]
    return {
        "requests": [source["id"] for source, spec in inputs if spec.get("attention")],
        "on_user": [
            item["id"]
            for item in work.all_obligations["unanswered"]
            if item["next_actor"] is not None
        ],
        # The updates the agent owes an answer, by their records.
        "answers": [
            record["id"]
            for record in work.updates["all"]
            if record["next_actor"] == "agent"
        ],
        "work": [
            {
                "id": identity,
                "inputs": [
                    source["id"]
                    for source, _spec in inputs
                    if subject == {"kind": "widget", "id": source["widget"]}
                    or subject
                    == {
                        "kind": "thread",
                        "id": thread.thread_by_widget.get(source["widget"]),
                    }
                ],
            }
            for identity, subject in in_hand
        ],
    }


def agent_inputs(work) -> set[str]:
    """The inputs whose next move is the agent's, of `work` (a `WorkReading`): every
    unsettled update but those handed back to the user. A start may take one in hand,
    and a message among them may wake a hook."""
    records = {record["id"]: record for record in work.updates["all"]}
    return {
        item["input"]
        for item in work.workflows
        if item["obligation"] is None
        or records[item["obligation"]]["next_actor"] != "user"
    }


def _page_action_clocks(
    events: list, by_id: dict[str, dict]
) -> tuple[dict[tuple[str, str, str], int], dict[str, int]]:
    """For page actions: latest seq each coordinate changed (action or undo of one)
    and latest `task_status` `done` seq settling a page action on each widget."""
    coord_seq: dict[tuple[str, str, str], int] = {}
    settled_widget_seq: dict[str, int] = {}
    for event in events:
        kind = event["kind"]
        if kind == "task_status" and event["state"] == "done":
            action = by_id.get(event["item"])
            if (
                action
                and action["kind"] == "action"
                and action["meaning"]["scope"] == "page"
            ):
                settled_widget_seq[action["widget"]] = event["seq"]
            continue
        action = by_id.get(event["undoes"]) if kind == "undo" else event
        if (
            action
            and action["kind"] == "action"
            and action["author"] == "user"
            and action["meaning"]["scope"] == "page"
        ):
            coord_seq[event_coordinate(action)] = event["seq"]
    return coord_seq, settled_widget_seq


def _page_action_unsettled(
    source: dict,
    coord_seq: dict[tuple[str, str, str], int],
    settled_widget_seq: dict[str, int],
) -> bool:
    """Whether an owed page action has changed since its widget's
    latest `task_status` `done`."""
    return coord_seq[event_coordinate(source)] > settled_widget_seq.get(
        source["widget"], 0
    )


def _removed_page_action_unsettled(
    events: list, withdrawn: set, live_widgets, item: str
) -> bool:
    """Whether `item` names an answered page action whose widget a revision removed
    and that stays unsettled under `_page_action_unsettled` (not withdrawn, restated,
    reopened, superseded by a newer answering action on the widget, or settled)."""
    by_id = {event["id"]: event for event in events}
    action = by_id.get(item)
    if (
        action is None
        or action["kind"] != "action"
        or action["author"] != "user"
        or action["meaning"]["scope"] != "page"
        or "answer" not in action["meaning"]
        or item in withdrawn
        or action["widget"] in live_widgets
    ):
        return False
    widget = action["widget"]
    ret = retractions(events)
    if any(
        ret.get(dep, 0) > action["revision"]
        for dep in (widget, *action["meaning"]["depends"])
    ):
        return False
    for logged in events:
        if logged["seq"] <= action["seq"] or logged["id"] in withdrawn:
            continue
        if (
            logged["kind"] == "action"
            and logged["author"] == "user"
            and logged["widget"] == widget
            and ("answer" in logged["meaning"] or logged.get("answered") is False)
        ):
            return False
        if (
            logged["kind"] == "undo"
            and logged.get("answered") is False
            and (gone := by_id.get(logged["undoes"])) is not None
            and gone.get("widget") == widget
        ):
            return False
    coord_seq, settled_widget_seq = _page_action_clocks(events, by_id)
    return _page_action_unsettled(action, coord_seq, settled_widget_seq)


def page_action_batches(work, *, done_item: str | None = None) -> dict[str, str]:
    """Input id -> batch-head id for each open or handed-back page action batch in
    `work`. When `done_item` names an unsettled answered page action whose widget a
    revision removed, maps `done_item` to itself so a late `done` is still admitted."""
    page_records = {
        record["id"]: record["source"]["id"]
        for record in work.updates["all"]
        if record["thread"] is None
    }
    batches = {
        wf["id"]: page_records[wf["obligation"]]
        for wf in work.workflows
        if wf["obligation"] in page_records
    }
    if (
        done_item is not None
        and done_item not in batches
        and _removed_page_action_unsettled(
            work.events,
            work.log.withdrawn,
            work.page.document.by_id if work.page is not None else {},
            done_item,
        )
    ):
        batches[done_item] = done_item
    return batches


class Handover(NamedTuple):
    """The updates the user has handed over: `records`, the obligation each owed or
    answered update publishes (`obligations.collection`), `workflows`, every
    unsettled update's delivery, each naming the record it serves, and `newest`, the
    place of each thread's newest standing input, answered or not (`events.settle`):
    a write to the thread at a reference goes in only at that place or after it
    (`thread.post_reply`)."""

    records: dict
    workflows: list[dict]
    newest: dict[str, int]


def handed_over(
    threads: dict,
    thread_reading,
    *,
    page: PageReading | None,
    events: list,
    todo_reading: TodoReading,
    items: dict,
) -> Handover:
    """The unsettled user inputs and strongest evidence held for each, and the record
    each owed or answered input publishes.

    A start in force (`todos.item_starts`) holds an update it names, and a start running
    on an open to-do over a widget holds that widget's actions delivered before it, as
    the work the to-do answers. A `status` declaration in the log (`events.md`) ends
    every start before it, so the updates they named are no longer in hand. The
    workflow names the start holding it as `start`,
    which `activity` takes off before serving.

    This is one interaction-scoped projection over the document and log: a harness
    queue's acceptance is its `queued` pickup, entry into an exact agent turn its
    `opened` one, and a `start` naming the update holds it (`todos.item_starts`).
    Replies and `task_status` `done` settle the source update, so the workflow disappears
    instead of becoming a second outcome surface; a failed response instead keeps a
    handed-back workflow, whose record waits on the user. A thread's waiting inputs,
    its turns and its owed widget actions, retain distinct workflows even though the
    thread's single response obligation is addressed to the newest one, whose record
    each of them names.
    """
    deliveries: dict[str, dict[str, dict]] = {}
    # The first pickup that handed each input toward a session, queued or opened, which
    # a start on it must come after (`activity.holding_start`, `handed_seq`). The newest
    # of each phase says which turn took it in (`delivery_*`); a later reminder of it
    # (`record_pickup`) moves that, and leaves a start on it standing.
    first: dict[str, dict] = {}
    # The newest `answer.ref` the pickups recorded for each input (`record_pickup`)
    # under each claim its deliveries were captured under.
    refs: dict[str, dict[str | None, str]] = {}
    for event in events:
        if event["kind"] != "pickup":
            continue
        for event_id in event["events"]:
            deliveries.setdefault(event_id, {})[event["phase"]] = event
            if event["phase"] != "failed":
                first.setdefault(event_id, event)
        for event_id, ref in event.get("refs", {}).items():
            refs.setdefault(event_id, {})[ref["claim"]] = ref["ref"]

    # If the latest start on a widget predates an update's delivery, all the
    # earlier starts do too.
    widget_starts = {}
    for todo in todo_reading.owed:
        subject = todo["source"]["subject"]
        if (start := todo["start"]) and subject["kind"] == "widget":
            widget = subject["id"]
            if (
                widget not in widget_starts
                or start["seq"] > widget_starts[widget]["seq"]
            ):
                widget_starts[widget] = start

    by_id = {event["id"]: event for event in events}
    holding_message = (
        widget_messages(thread_reading.structure) if thread_reading is not None else {}
    )
    records: dict[str, dict] = {}
    workflows = []

    def subject_of(source: dict, thread: str | None) -> dict:
        if source["kind"] in verb_writers():
            return {"kind": "widget", "id": source["widget"]}
        return {"kind": "thread", "id": thread}

    def publish(
        source: dict, thread: str | None, actor: str | None, answer=None
    ) -> str:
        subject = subject_of(source, thread)
        message = (
            turn_message(source)
            if subject["kind"] == "thread"
            else holding_message.get(subject["id"])
            if thread is not None
            else None
        )
        record = update_obligation(
            source["id"], subject, thread, message, next_actor=actor, answer=answer
        )
        records[source["id"]] = record
        return record["id"]

    def workflow(source: dict, thread=None, obligation=None, failure=None) -> dict:
        target = subject_of(source, thread)
        delivery = deliveries.get(source["id"], {})
        opened = delivery.get("opened")
        queued = delivery.get("queued")
        pickup = opened or queued
        start = todo_reading.starts.get(source["id"])
        handed = first.get(source["id"])
        if start is None and target["kind"] == "widget":
            held = widget_starts.get(target["id"])
            delivered = handed["seq"] if handed else source["seq"]
            if held and held["seq"] >= delivered:
                start = held
        if failure:
            start = None
        author = failure or start or {}
        return {
            "id": source["id"],
            "input": source["id"],
            "message": turn_message(source) if target["kind"] == "thread" else None,
            "seq": source["seq"],
            "revision": source.get("revision"),
            "subject": target,
            "coordinate": list(event_coordinate(source))
            if target["kind"] == "widget"
            else ["thread", thread],
            "obligation": obligation,
            "pickup": "opened" if opened else "queued" if queued else None,
            "ts": (failure or pickup or source).get("ts"),
            "delivery_seq": pickup["seq"] if pickup else None,
            "delivery_session": pickup.get("session") if pickup else None,
            "delivery_turn": pickup.get("turn") if pickup else None,
            "handed_seq": handed["seq"] if handed else None,
            "pickup_refs": refs.get(source["id"], {}),
            "detail": start["text"] if start else None,
            "detail_seq": start["seq"] if start else None,
            "agent": author.get("agent"),
            "session": author.get("session"),
            "response": {"id": failure["id"], "attempt": failure.get("attempt")}
            if failure
            else None,
            "handed_back": bool(failure),
            "start": start,
            "started_by": [
                {
                    key: start.get(key)
                    for key in ("item", "session", "turn", "seq", "ts", "text")
                }
            ]
            if start
            else [],
        }

    def batch(sources: list[dict], thread=None, failure=None) -> None:
        """One answer covers the batch, and each input retains its own starts. So a
        start on an earlier input doesn't hold the newer one the answer is addressed
        to: a correction the user sends while the agent works stays owed until the
        agent starts or answers it (`activity.in_hand`)."""
        address = (
            by_id[failure["responds"]]
            if failure and thread is not None
            else sources[-1]
        )
        obligation = publish(address, thread, "user" if failure else "agent")
        workflows.extend(
            workflow(source, thread, obligation, failure) for source in sources
        )

    # One receipt per widget and unit. A tick and the Done press that follows
    # name different verbs on one unit. Only the later one can carry a receipt,
    # even if it has since settled. Two moved cards keep separate receipts.
    obligations = {
        item["source"]["id"]: item
        for item in items["all"]
        if item["source"]["kind"] == "widget"
    }
    actions = {}
    for document in (page, thread_reading):
        if document is None:
            continue
        for coordinate, (source, spec) in document.projection.actions.items():
            if source["author"] != "user" or spec.get("unsent"):
                continue
            key = coordinate[:2]
            if key not in actions or source["seq"] > actions[key][0]["seq"]:
                actions[key] = source, spec, document is page

    # A version takes in earlier page actions that owe nothing, provided
    # it stamps a revision after the one the action was made on.
    stamped = set()
    revision = 0
    for event in reversed(events):
        if event["kind"] == "note":
            revision = max(revision, event["revision"])
        elif event["kind"] == "action" and revision > event["revision"]:
            stamped.add(event["id"])

    coord_seq, settled_widget_seq = _page_action_clocks(events, by_id)
    owed_page: dict[str, list[dict]] = {}
    in_thread: dict[str, list[tuple]] = {}
    for source, spec, on_page in actions.values():
        widget = source["widget"]
        item = obligations.get(widget)
        if item is not None and standing.is_open(item):
            continue
        owed = item is not None and standing.answered(item)
        if not on_page:
            thread = thread_reading.thread_by_widget.get(widget)
            in_thread.setdefault(thread, []).append((source, owed))
            continue
        assert page is not None
        unit = source["meaning"]["unit"]
        byid = page.document.by_id
        if unit not in byid and (
            spec.get("creates") or (not owed and spec.get("record"))
        ):
            continue
        if owed:
            if _page_action_unsettled(source, coord_seq, settled_widget_seq):
                owed_page.setdefault(widget, []).append(source)
        elif widget in byid and source["id"] not in stamped:
            workflows.append(workflow(source))

    for waiting in owed_page.values():
        waiting.sort(key=itemgetter("seq"))
        address = waiting[-1]
        # A failed pickup hands the batch back until the widget is answered
        # again. An undo can restore a pick after that pickup.
        gave_up = deliveries.get(address["id"], {}).get("failed")
        if gave_up and gave_up["seq"] < coord_seq[event_coordinate(address)]:
            gave_up = None
        batch(waiting, failure=gave_up)

    newest: dict[str, int] = {}
    for thread_id, thread in threads.items():
        walked = settle(thread)
        inputs = {
            turn["id"]: turn for turn in exchange(thread) if turn["author"] != "agent"
        }
        # Any agent message other than a failure takes in actions owing
        # nothing. An action owing an answer joins the user's turns instead.
        closing = thread["resolved"]
        closed = closing["seq"] if closing else 0
        agents = [turn for turn in thread["turns"] if turn["author"] == "agent"]
        last_message = max(
            (
                turn["seq"]
                for turn in agents
                if turn["kind"] in ("comment", "reply") and not turn.get("failure")
            ),
            default=0,
        )
        for source, owed in in_thread.get(thread_id, ()):
            if owed:
                inputs[source["id"]] = source
            elif source["seq"] > closed and source["seq"] >= last_message:
                workflows.append(workflow(source))

        if not inputs:
            continue
        newest[thread_id] = max(walked.places[identity] for identity in inputs)
        # A failure stands until the next input, addressed reply or closing.
        # The user's resolve before the failure leaves the request owed.
        superseded = max(
            closed,
            newest[thread_id],
            max((turn["seq"] for turn in agents if turn.get("responds")), default=0),
        )
        for each in walked.settlements:
            response = each.answer
            if (
                response.get("failure")
                and superseded <= response["seq"]
                and response["responds"] in inputs
            ):
                batch(
                    [inputs[t["id"]] for t in each.turns if t["id"] in inputs],
                    thread_id,
                    response,
                )

        # The walk already orders the inputs by when they came into force,
        # including actions restored by undo. The original update carries
        # the delivery evidence. A closing that answers for the thread ends
        # all its turns and actions except actions made or restored since.
        answering = thread["answered_by"]
        waiting = [
            inputs[t["id"]]
            for t in walked.waiting
            if t["id"] in inputs
            and (
                not answering or (t["kind"] == "action" and t["seq"] > answering["seq"])
            )
        ]
        if waiting:
            batch(waiting, thread_id)

    # Every input a reply answered keeps its record, answered by its first answer in
    # the log, in the thread that answer stands in, whether or not the thread is
    # resolved: the agent's list's Done. An input handed back since holds its open
    # record instead. A reply that promises the work rather than delivering it (its
    # `todo`) is no answer to list as done: the to-do it opens is what the request is
    # still owed, and that record lands in Done when the agent ends it.
    thread_of = {
        message["id"]: thread_id
        for thread_id, thread in threads.items()
        for message in thread["msgs"]
    }
    for reply in events:
        if (
            not is_answer(reply)
            or reply.get("no_reply")
            or "todo" in reply
            or reply["id"] not in thread_of
            or reply["responds"] in records
        ):
            continue
        publish(by_id[reply["responds"]], thread_of[reply["id"]], None, answer=reply)

    return Handover(
        collection(
            sorted(
                records.values(),
                key=lambda record: by_id[record["source"]["id"]]["seq"],
            )
        ),
        sorted(workflows, key=lambda item: (item["seq"], item["id"])),
        newest,
    )
