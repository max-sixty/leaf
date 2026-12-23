"""Handing the agent the user's updates, reading them again, and acks, for every harness.

A delivery is a list of log events: `record_delivery` keeps an id and, for each page,
the events it names (`DELIVERY`). What the agent reads is a reading of those events
from the page as it stands (`batch_data`), in log order, with the thread, the `answer`
still owed and the `handling` that fit now. A late reader, or the same session after a
compaction, reads what stands in the place of each (`as_they_stand`), and a reading that
acknowledges covers all it printed. A batch lists each distinct
handling clause once, under an id its events refer to; the ids mean nothing outside
that batch.

A batch exists only where the page holds input that needs the agent
(`transaction.unacknowledged`, `deliverable`). What else the user has changed there, such
as a saved draft or a moved card, wakes nobody and owes nothing, and goes along with that
input as it then stands (`changes_since`), so an agent asked to send a letter has the
letter as the user left it.

The ack (`receive_batch`) checks, under the page transaction, that the receiver
still owns the page and the events are in its log, then advances the page's
acknowledgement cursor with an `ack` event (`record_ack`). The pickup it
records (`record_pickup`) says a harness accepted the delivery or a turn opened it,
and answers nothing. The two are separate events because neither implies the other:
a failed or queued pickup acks nothing, an ack whose inputs were already
picked up, or that the harness gave up on, records no opened pickup, and an opened
pickup a Claude Code or Codex hook handed over is not yet an ack. What the agent reads
carries `ack` (`presented`), stating whether Leaf records the ack itself (`confirmed`),
as inline hooks, App Server `leaf_delivery` and `leaf delivery read` do, or the reader
must run what `acknowledge` says (`required`), as for `leaf wait` and `leaf delivery
read --no-ack`. Hooks hand over an inline delivery
(`inline_context`) or a pointer (`pointer_context`). The Codex queue shows only the
pointer's XML block. `inline_delivery` reads an inline delivery back from a
harness's record of the model's context.

A Pi hook's context is in the session once the hook returns, so the hook records
the ack as it hands the delivery over. Claude Code and Codex read a hook's output only
once the hook exits, and can drop it if the user interrupts first, so their hooks record
only the opened pickup, which the page shows as Delivered at once. The ack follows
once the harness's own record, its transcript, shows the handover in the model's
context (`confirm_entered`, `Harness.delivery_ack == "transcript"`), which every later
hook checks first, and Codex's adapter and the website's host once the turn has ended.
Until then the input is not deliverable while its turn runs; once that turn reads ended,
or a dropped prompt is submitted again as a new turn, what the transcript does not show
is input again (`deliverable`), and that prompt, a waking watch, the server's nudge, the
adapter or the website's host brings it back.

An `answer.ref` (`tasks.answer_ref`) names the page, the input and the session that
holds the page, so any delivery of an update gives its owner the same one. `leaf thread
reply` refuses it once another session claims the page, even after that session
releases or ends; a restart of the owning session's process keeps it working. The agent
may pass a ref to a worker, which writes as the same author. An update still owed when
the page changes hands reaches the new owner in its next delivery (`deliverable`).

Admission messages a session no watch follows for input nothing else will carry
(`wake.wake_page`). That message, and the line a watch
wakes its session with, quote what the user said or chose in the input
(`quoted_input`). Claude Code's auto mode judges each gated tool call from the
session's user turns and tool calls, which hold those lines but not the delivery a
prompt hook adds, so without the quote it found no request of the user's behind an
action they had picked on the page, and denied it. The quote carries the input
whole, put on one line: a cut quote would hide from the classifier a condition or
withdrawal the user's last words make.
"""

import re
import secrets
from collections.abc import Generator, Iterable
from contextlib import contextmanager, nullcontext
from operator import itemgetter
from pathlib import Path
from typing import TYPE_CHECKING, Literal
from xml.etree import ElementTree

from leaf.base.claims import held_claims
from leaf.base.findings import Finding, note
from leaf.base.harness import claim_harness
from leaf.base.json_block import json_block, read_json_block
from leaf.base.refusals import PageUnreadable, Refused
from leaf.base.service import may_receive
from leaf.base.sessions import session_lock_path, session_record, turn_closed
from leaf.base.state import (
    STRING,
    Record,
    described,
    flocked,
    object_schema,
    retire_if_gone,
    state_home,
)
from leaf.log.observation_log import acting_on
from leaf.records.transaction import (
    PageTransaction,
    reading_page,
    requires_agent_attention,
    unacknowledged,
)
from leaf.source.registry.kernel import kinds_declaring

if TYPE_CHECKING:
    from leaf.records.work_state import WorkState

DELIVERY = Record(
    "delivery",
    described(
        "The log events one delivery hands an agent, in the state home's "
        "`deliveries/<id>.json`. `leaf delivery read` reads each from its page's log.",
        object_schema(
            {
                "id": described(
                    "The delivery id, sixteen hex characters, which the agent's "
                    "pointer names.",
                    STRING,
                ),
                "batches": described(
                    "One per page.",
                    {
                        "type": "array",
                        "items": object_schema(
                            {
                                "page": described("The page directory.", STRING),
                                "events": described(
                                    "In log order, each its place in the page's log.",
                                    {
                                        "type": "array",
                                        "items": object_schema(
                                            {"id": STRING, "seq": {"type": "integer"}}
                                        ),
                                    },
                                ),
                            }
                        ),
                    },
                ),
            },
        ),
    ),
    since=83,
)
DELIVERY_ID = re.compile(r"[0-9a-f]{16}")


def delivery_pointer_xml(delivery_id: str) -> str:
    """The fenced `<leaf-delivery>` pointer block for `delivery_id`."""
    delivery = ElementTree.Element(
        "leaf-delivery", {"id": delivery_id, "operation": "delivery read"}
    )
    pointer = ElementTree.tostring(delivery, encoding="unicode")
    return f"```xml\n{pointer}\n```"


def pointed_delivery(text: str) -> dict | None:
    """The delivery whose pointer block (`delivery_pointer_xml`) `text` holds, as
    `DELIVERY` keeps it, or None where it holds none this Leaf reads."""
    pointer = re.search(rf'<leaf-delivery id="({DELIVERY_ID.pattern})"', text)
    return DELIVERY.read(delivery_path(pointer[1])) if pointer else None


def pointer_context(delivery: dict) -> str:
    """The context that hands `delivery` over by pointer: an opening line saying
    how many updates the pointer holds and from which pages (since a pointer shows
    none of its input and would otherwise read as one more line of context), a
    blank line, and its `<leaf-delivery>` block (`delivery_pointer_xml`)."""
    count = sum(len(batch["events"]) for batch in delivery["batches"])
    pages = ", ".join(batch["page"] for batch in delivery["batches"])
    updates = "1 update" if count == 1 else f"{count} updates"
    opening = (
        f"Leaf has {updates} from the user on {pages} for your turn. Read them with "
        f"`leaf delivery read {delivery['id']}` before answering."
    )
    return "\n\n".join([opening, delivery_pointer_xml(delivery["id"])])


# The words that open a delivery's context inline.
INLINE_OPENING = (
    "Leaf has new input for your turn. Read this complete delivery before answering."
)


def inline_context(delivery: dict) -> str:
    """The context that hands `delivery` over inline: its opening line
    (`INLINE_OPENING`), a blank line and the delivery's block (`json_block`), which
    `inline_delivery` reads back. Leaf records the ack of what it hands over so."""
    return "\n\n".join([INLINE_OPENING, json_block(presented(delivery))])


def inline_delivery(context: str) -> tuple[dict, str] | None:
    """The delivery a context handed over inline (`inline_context`) and the
    lines after its block, or None where it handed none over: a pointer, a reminder,
    or a context cut short. Another plugin's text may come first, where a harness joins
    several hooks' output."""
    _, opening, rest = context.partition(f"{INLINE_OPENING}\n\n")
    if not opening:
        return None
    try:
        return read_json_block(rest)
    except ValueError:
        return None


def delivery_path(delivery_id: str) -> Path:
    """The process-independent address of one delivery."""
    return state_home() / "deliveries" / f"{delivery_id}.json"


def retire_gone_deliveries() -> None:
    """Remove deliveries of this shape whose pages are all gone.

    Deliveries are read one id at a time, so the only enumeration of them is here.
    Each page server runs it once as it starts (`hosting.cmd_serve`), away from
    any delivery an agent or a hook waits on: the read grows with every delivery
    the machine has kept."""
    for path in DELIVERY.glob(state_home() / "deliveries"):
        retire_if_gone(DELIVERY, path)


def _users_reply_in_a_thread(event: dict) -> bool:
    """The user's reply, words or a reaction, which may answer a widget sent up its
    thread."""
    return event["kind"] == "reply" and event.get("author") == "user"


def batch_data(
    page_dir: Path,
    transaction,
    batch: list[dict],
    *,
    work: "WorkState | None" = None,
    whole: bool = False,
) -> dict:
    """What the agent reads of the page's events `batch`, in log order, by the page's
    work (`presence.read_work`),
    `work` where the caller has already read it. Everything a delivery reads of the
    page is read here, in the guard its caller holds around that page
    (`transaction.reading_page`). `whole` carries each thread whole
    (`thread_context.batch_threads`). The batch lists the page's tasks that wait
    on something (`on_hold`) whatever its input, since Leaf reads nothing from a wait's
    words and so can't tell which input ends one."""
    from leaf.agents.presence import read_work
    from leaf.base.leases import lane_up
    from leaf.log.action_words import anchor_context
    from leaf.log.questions import (
        settled_by_message,
        thread_topics,
        waiting_about,
        waiting_in_thread,
    )
    from leaf.log.thread_context import batch_threads
    from leaf.records.event_facts import event_facts
    from leaf.records.tasks import answer_ref
    from leaf.source.registry.contract import event_spec
    from leaf.source.vocabulary import active_registry

    events = transaction.events
    if work is None:
        work = read_work(page_dir, events)
    durable = work.durable
    registry = durable.registry or active_registry(page_dir)
    facts = event_facts(durable, batch)
    answers = work.answer_by_input
    questions = durable.questions["all"]
    settled = settled_by_message(questions)
    about = (
        waiting_about(questions, durable.threads, durable.within)
        if any(event["kind"] == "action" for event in batch)
        else None
    )
    in_thread = waiting_in_thread(questions, durable.threads)
    # The user's words owed an answer in a thread about a page decision hold it off
    # On Me until that answer, which the agent declares as it writes.
    speaking = {
        event["id"]
        for event in batch
        if event.get("author") == "user"
        and (owed := answers.get(event["id"])) is not None
        and owed["kind"] == "reply"
    }
    topics = thread_topics(
        {
            thread: durable.threads[thread]
            for event in speaking
            for thread in facts[event]["threads"]
        },
        [question for question in questions if question["thread"] is None],
        durable.within,
    )

    captured = []
    commands = set()
    for event in batch:
        known = facts[event["id"]]
        entry = {**event, **known}
        # The browser's retry key: the log keeps it to recognise a resent post, and
        # the agent has no use for it.
        entry.pop("attempt", None)
        # What admission recorded for Leaf's readers reaches the agent as the fields
        # `event_facts` reads from it and the thread's `about`.
        entry.pop("facts", None)
        # `meaning.state` holds the verb's recorded state contract (`origin`, `unit`,
        # `record`, `decides`, `detail`) for log projection; delivery handling clauses
        # and agents never read it.
        if (meaning := event.get("meaning")) is not None and "state" in meaning:
            declaration = (registry or {}).get(meaning["state"]["origin"], {})
            if (event_spec(declaration, event) or {}).get("attention"):
                commands.add(event["id"])
            entry["meaning"] = {
                key: value for key, value in meaning.items() if key != "state"
            }
        if (answer := answers.get(event["id"])) is not None:
            ref = answer_ref(page_dir, event["id"], transaction.delivery_owner)
            entry["answer"] = {**answer, "ref": ref}
        asked = [
            question
            for thread in known["threads"]
            for question in in_thread(thread, event["seq"])
        ]
        if (
            waiting := about(event["widget"])
            if about is not None and event["kind"] == "action"
            else asked
            if _users_reply_in_a_thread(event)
            else None
        ):
            entry["waiting"] = waiting
        if _users_reply_in_a_thread(event) and event["id"] in settled:
            entry["settled"] = settled[event["id"]]
        if event["id"] in speaking and (
            discussed := [
                *(
                    {"id": question["id"], "text": question["prompt"]["text"]}
                    for thread in known["threads"]
                    for question in topics[thread]
                    if question["next_actor"] == "agent"
                ),
                *asked,
            ]
        ):
            entry["discussed"] = discussed
        captured.append(entry)
    on_hold = [
        {
            "id": task["id"],
            "text": task["prompt"]["text"],
            "waiting_on": waits,
            **({"following": task["following"]} if "following" in task else {}),
        }
        for task in durable.log.open_own_tasks
        if (waits := task["waiting_on"])
    ]
    digests = batch_threads(
        events,
        captured,
        durable.threads,
        durable.thread,
        whole=whole,
        beside_line=(claim := transaction.claim) is not None and lane_up(claim["id"]),
    )
    for digest in digests:
        if about := anchor_context(durable.threads[digest["id"]]):
            digest["about"] = about
    return handled(
        {
            "page": str(page_dir),
            **({"on_hold": on_hold} if on_hold else {}),
            "threads": digests,
            "events": captured,
        },
        registry,
        commands,
    )


def handled(batch: dict, registry: dict | None, commands: set[str]) -> dict:
    """One batch with its handling, the clauses its page's `registry`
    declares.

    A clause's `when` reads the event, the answer it owes, its thread's digest,
    the batch's `on_hold` and, as `command`, whether `commands` holds the event's id:
    those whose verb declares `attention`. So each event is told only its own case and
    the answer it owes."""
    from leaf.source.registry.contract import event_clauses

    # A clause asking the agent to act on a thread (name it, summarize it) rides the
    # event and reads the thread's digest, so the event says only what applies to
    # its own thread: a reader skimming a batch for what is new reads its events and
    # can skip the digest.
    digests = {thread["id"]: thread for thread in batch["threads"]}
    clause_ids: dict[str, str] = {}
    events = []
    for event in batch["events"]:
        digest = next((digests[c] for c in event["threads"] if c in digests), None)
        read = {
            **event,
            **({"on_hold": batch["on_hold"]} if "on_hold" in batch else {}),
            **({"command": True} if event["id"] in commands else {}),
        }
        if digest is not None:
            read["thread"] = digest
        clauses = event_clauses(read, registry)
        refs = [
            clause_ids.setdefault(clause["text"], f"h{len(clause_ids) + 1}")
            for clause in clauses
        ]
        events.append({**event, **({"handling": refs} if refs else {})})
    # The clauses stand before the events that name them, so output cut short keeps them.
    return {
        **{key: value for key, value in batch.items() if key != "events"},
        "handling": {identity: text for text, identity in clause_ids.items()},
        "events": events,
    }


def record_delivery(batches: Iterable[dict]) -> dict:
    """Give what the agent reads of each page (`batch_data`) one delivery's id, and keep
    which events it names (`DELIVERY`)."""
    payload = {"id": secrets.token_hex(8), "batches": list(batches)}
    path = delivery_path(payload["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    named = [
        {
            "page": batch["page"],
            "events": [{key: e[key] for key in ("id", "seq")} for e in batch["events"]],
        }
        for batch in payload["batches"]
    ]
    DELIVERY.write(path, {**payload, "batches": named})
    return payload


def recorded_delivery(delivery_id: str) -> dict:
    """The delivery with this id as `DELIVERY` keeps it, noting each page it names as one
    the running command acts on (`observation_log.acting_on`)."""
    if DELIVERY_ID.fullmatch(delivery_id) is None:
        raise Refused(f"invalid delivery id {delivery_id!r}")
    if (recorded := DELIVERY.read(delivery_path(delivery_id))) is None:
        raise Refused(
            f"unknown delivery {delivery_id!r}; `leaf page state <page>` lists the "
            "answers you owe"
        )
    for batch in recorded["batches"]:
        acting_on(Path(batch["page"]))
    return recorded


def as_they_stand(
    page: PageTransaction, work: "WorkState", named: list[dict]
) -> list[dict]:
    """What to read of the page's events `named`, in log order, now: each that still
    stands, what replaced or withdrew one that doesn't, and the updates since the first
    that the agent owes an answer in the same thread or on the same widget."""
    from leaf.log.events import event_coordinate, turn_message, withdrawn_ids

    def place(event: dict) -> tuple | str:
        if event["kind"] == "action":
            return event_coordinate(event)
        return turn_message(event)

    def about(event: dict) -> set:
        acted = by_id[event.get("undoes", event["id"])]
        threads = work.durable.memberships.get(event["id"], [])
        return {*threads, acted.get("widget")} - {None}

    by_id = {event["id"]: event for event in page.events}
    ids = {event["id"] for event in named}
    withdrawn = withdrawn_ids(page.events)
    actions, unsent = actions_in_force(page.events, work.durable.within)
    standing: dict = {
        at: action
        for at, action in actions.items()
        if action["widget"] not in unsent or action["id"] in ids
    }
    for event in page.events:
        if event["kind"] != "action" and withdrawn.isdisjoint(
            (event["id"], place(event))
        ):
            standing[place(event)] = event
    subjects = set().union(*map(about, named))
    owing = {item["task"] for item in work.answers}
    owed = (by_id[item["input"]] for item in work.workflows if item["task"] in owing)
    places = {place(event) for event in named}
    withdrawals = [e for e in page.events if e.get("undoes") in ids | places]
    places |= {
        place(event)
        for event in owed
        if event["seq"] > named[0]["seq"] and subjects & about(event)
    }
    return [*withdrawals, *(standing[at] for at in places if at in standing)]


def read_batch(page: PageTransaction, named: list[dict]) -> dict:
    """The page's events `named` as an agent reads them now (`as_they_stand`), with the
    ids of those that no longer stand as `replaced`, and with what goes along with any
    input (`goes_along`), since an ack of the reading passes that too."""
    from leaf.agents.presence import read_work

    with reading_page(page.page_dir):
        work = read_work(page.page_dir, page.events)
        read = {
            event["id"]: event
            for event in [
                *goes_along(page, work, page.cursor),
                *as_they_stand(page, work, named),
            ]
        }
        replaced = [event["id"] for event in named if event["id"] not in read]
        events = sorted(read.values(), key=itemgetter("seq"))
        return {
            **({"replaced": replaced} if replaced else {}),
            **batch_data(page.page_dir, page, events, work=work),
        }


def read_delivery(delivery_id: str) -> dict:
    """The delivery with this id as its events now read, less each page it can't read
    them from, which it notes."""
    batches = []
    for batch in recorded_delivery(delivery_id)["batches"]:
        page_dir = Path(batch["page"])
        named = {event["id"] for event in batch["events"]}
        try:
            with PageTransaction(page_dir) as page:
                events = [event for event in page.events if event["id"] in named]
                if not events:
                    raise DeliveryRefused("its log has been replaced")
                batches.append(read_batch(page, events))
        except (FileNotFoundError, Refused) as error:
            note(
                Finding(
                    "delivery-page-unread",
                    values={"page": str(page_dir), "error": str(error)},
                )
            )
    if not batches:
        raise Refused(f"no page of delivery {delivery_id!r} can be read")
    return {"id": delivery_id, "batches": batches}


# What recovers a delivery whose reader's harness cut its output, as Codex cuts the
# middle out of a long one. It stands before the batches, and names no redirection,
# since Codex's sandbox runs `leaf` without a shell (`mcp_tool`).
CUT_SHORT = (
    "If your harness cut this output short, `leaf page state <page>` lists the answers "
    "you owe, and `leaf page state <page> <message>` prints one thread whole."
)


def presented(
    delivery: dict, acknowledge: str | None = None, *, printed: bool = False
) -> dict:
    """`delivery` as an agent reads it: `acknowledge` is what the reader must do to
    confirm it, or None where Leaf records the ack itself. `printed` says a command
    prints it, at any length (`CUT_SHORT`)."""
    return {
        "id": delivery["id"],
        "ack": "required" if acknowledge else "confirmed",
        "acknowledge": acknowledge,
        **({"cut_short": CUT_SHORT} if printed else {}),
        "batches": delivery["batches"],
    }


def earlier_pickup(
    page: PageTransaction, named: list[dict], session_id: str
) -> tuple[set, list[str]]:
    """The earlier turns of `session_id` that already picked up the page's events
    `named`, and what answers each update they still owe.

    `codex queue` takes no message id, so a failure after it returns and before
    Leaf records that it took the input queues the input again, and Codex runs a
    turn for each (`codex_adapter.Offers`). The answers are read from the page rather
    than the agent's memory, so the turn acknowledging it again repeats no work and
    still answers what the earlier turn left owed."""
    from leaf.agents.presence import read_work
    from leaf.records.activity import answer_command

    record = session_record(session_id)
    assert record is not None
    inputs = {event["id"] for event in named if requires_agent_attention(event)}
    turns = {
        pickup["turn"]
        for pickup in select_pickups(page.events, phase="opened")
        if pickup["session"] == session_id
        and pickup["turn"] != record["turn"]
        and inputs.intersection(pickup["events"])
    }
    if not turns:
        return turns, []
    work = read_work(page.page_dir, page.events)
    ids = {event["id"] for event in as_they_stand(page, work, named)}
    return turns, [
        answer_command(item["answer"], page.page_dir)
        for item in work.answers
        if item["input"] in ids
    ]


def select_pickups(
    events: list[dict],
    *,
    phase: Literal["queued", "opened", "failed"] | None,
    input_id: str | None = None,
) -> list[dict]:
    """Select admitted pickups for an explicit transport reading, in log order.

    Keep each complete pickup: its exact input batch, session, turn and timestamp
    belong together. Queued transport acceptance and failed delivery do not prove
    context entry; readers checking pickup must request ``opened``. This reading
    establishes transport evidence only, never work or a successful response.
    ``phase=None`` selects every transport milestone recorded for the input.
    """
    return [
        event
        for event in events
        if event["kind"] == "pickup"
        and (phase is None or event["phase"] == phase)
        and (input_id is None or input_id in event["events"])
    ]


def reminded(events: list[dict], items: set[str], session: str | None) -> bool:
    """Whether `session` has been reminded of a task it owes since the
    item last moved: a `reminder` pickup of its own names one of `items`,
    the ids the work is written under (`activity.item_ids`), after the newest of its
    deliveries, its status changes and the start that set it running.

    A start moves the item only where none was standing on it: one that restates an
    item already running doesn't. So while an item stays running, a session is
    reminded of it at most once (`activity.marked_running`): the agent answers a
    running check by saying what carries the item, and that word stands rather than
    arming another check. The item stops running at a status change, at a
    `handover`, which puts down every start (`tasks.item_starts`), and at a new
    delivery of an update, a new input it answers; a start after any of these moves
    it again."""
    from leaf.records.tasks import start_reading

    named = moved = 0
    running = False
    for event in events:
        if event["kind"] == "pickup":
            if event["phase"] == "opened" and items.intersection(event["events"]):
                if not event.get("reminder"):
                    moved, running = event["seq"], False
                elif event["session"] == session:
                    named = event["seq"]
        elif event["kind"] == "task_status":
            if event["item"] in items:
                moved, running = event["seq"], False
        elif event["kind"] == "handover":
            running = False
        elif start := start_reading(event):
            if start["item"] in items and not running:
                moved, running = event["seq"], True
    return named > moved


def opened_input_ids(events: list[dict]) -> set[str]:
    """The events recorded as entering a harness's context."""
    return {
        input_id
        for pickup in select_pickups(events, phase="opened")
        for input_id in pickup["events"]
    }


def record_pickup(
    page: PageTransaction,
    events: list[dict],
    *,
    phase: str = "opened",
    session: str | None = None,
    turn: str | None = None,
    failure: str | None = None,
    reminder: bool = False,
) -> dict | None:
    """Durably record one delivery transition for everything the delivery carried,
    or (`reminder=True`) an `opened` reminder of updates the agent owes and due
    active own tasks (`reminded`), which whatever gives the agent the reminder records: the wake
    (`wake.record_reminder`), or a prompt or Stop hook (`hook_transport.pick_up_acknowledged`).

    ``queued`` means Codex's durable same-task queue accepted the batch;
    ``opened``, which the page shows as Delivered, means the batch was handed into
    the harness's context for the session: written into the conversation its model
    reads at its next step, whether or not that step has come, or, for a hook whose
    output the harness may still drop, handed over pending the ack that follows once
    the harness's record shows in the model's context (`confirm_entered`). A batch
    the harness holds to add later, as
    a queue or a steer waiting behind a running tool, is not opened until it is
    added. ``failed`` means the harness
    gave up on the updates with the named ``failure`` and no answer is coming.
    Queued and opened are transport evidence, not authored work claims. A
    queued transition may therefore be followed by an opened transition for the
    same events, while a retry of the same transition appends nothing. One the page's
    other owner has recorded since is recorded again, since the newest `opened` pickup
    says who was handed the update (`activity.canonical_activity`).
    """
    claim = page.claim
    if session is None and claim:
        session = claim["id"]
    if phase == "opened" and turn is None and claim and claim["id"] == session:
        turn = claim["turn"]
    wanted = [event["id"] for event in events]
    newest = {
        (event_id, event["phase"]): (event["session"], event["turn"])
        for event in page.events
        if event["kind"] == "pickup"
        for event_id in event["events"]
    }
    # A reminder is recorded whatever the turn's earlier pickups name: its caller gave
    # it only for items due one since they last moved (`reminded`).
    fresh = list(
        dict.fromkeys(
            event_id
            for event_id in wanted
            if reminder or newest.get((event_id, phase)) != (session, turn)
        )
    )
    if not fresh:
        return None
    from leaf.records.event_contracts import append_admitted

    record, _ = append_admitted(
        page,
        {
            "kind": "pickup",
            "author": "page",
            "events": fresh,
            "phase": phase,
            "session": session,
            "turn": turn,
            **({"failure": failure} if failure is not None else {}),
            **({"reminder": True} if reminder else {}),
        },
    )
    return record


def deliverable(
    page: PageTransaction,
    work: "WorkState | None" = None,
    *,
    received: bool = True,
) -> list[dict]:
    """The input a session of this Leaf may hand the page's owner, in log order: what
    the cursor has not passed, less what a hook handed the owner that still awaits the
    ack its harness's record confirms (`awaiting_ack`), and
    each update the cursor has passed that still owes an answer and that the owner has
    not been handed, which its `answer` shows by carrying no `ref`
    (`activity.canonical_activity`), by the page's fold, `work`, where the
    caller has already folded the page. With any of these goes what wakes nobody by
    itself (`goes_along`).

    A handover the harness's record never showed in the model's context is input
    again once its turn reads ended: Escape while Claude Code still ran a prompt hook
    dropped the prompt, Leaf's context with it, so the update reached no model.

    The second kind is how a page that changed hands reaches its new owner: an
    update the previous owner received but did not answer advanced the cursor, and
    its ref names the previous claim, which `post_reply` refuses. So every transport
    hands it to the new owner as it hands new input, and its pickup gives the owner
    the ref, after which it is no longer deliverable.

    None on a page whose log this Leaf may not write
    (`event_contracts.write_refusal`), where `receive_batch` refuses its ack.
    Handed over anyway, it stayed pending, so a watch woke its session on every pass
    and Codex's adapter opened a turn for it each time. Its session's hooks and
    commands renew such a page's layer before they read it (`vendoring.renew_layer`),
    so input waits here only on a page whose renewal was refused, and the hooks name
    why (`hook_transport.remedies`).

    Which updates are owed, and what the user has changed, is the page's fold, whose page
    model costs about 70 ms of CPU to import. A tool hook runs between steps, so it first
    asks whether the cursor has input to pass, with `received=False` and no `work`, which
    reads the log alone, without the page's layer (`hook_transport.new_input`). Whoever
    hands the input over folds the page, since the ack passes the user's changes too."""
    cursor = page.cursor
    pending = unacknowledged(page.events, cursor)
    held = awaiting_ack(page) if pending else ()
    if held:
        pending = [event for event in pending if event["id"] not in held]
    owed = []
    if received:
        if work is None:
            from leaf.agents.presence import read_work

            work = read_work(page.page_dir, page.events)
        passed = {
            item["input"]
            for item in work.answers
            if item["seq"] <= cursor and "ref" not in item["answer"]
        }
        owed = [event for event in page.events if event["id"] in passed]
    if not pending and not owed:
        return []
    from leaf.records.event_contracts import write_refusal

    if write_refusal(page.page_dir):
        return []
    # A handover awaiting its ack told the agent of the log before it too.
    told = max([cursor, *(e["seq"] for e in page.events if e["id"] in held)])
    along = goes_along(page, work, told) if work is not None else []
    batch = {event["id"]: event for event in [*along, *owed, *pending]}
    return sorted(batch.values(), key=itemgetter("seq"))


def goes_along(page: PageTransaction, work: "WorkState", told: int) -> list[dict]:
    """What wakes nobody by itself and goes with input, since the agent was told of the
    log through seq `told`: the render check's advice (`handover_pass`) and what the
    user has changed (`changes_since`)."""
    advice = [
        event
        for event in page.events
        if event["seq"] > told and event["kind"] == "render" and not event["attention"]
    ]
    return [*changes_since(page.events, work, told), *advice]


def actions_in_force(events: list[dict], within: dict) -> tuple[dict, set]:
    """The action in force at each coordinate, as it stands, and the widgets whose
    question the user is still answering, so whose actions they haven't sent."""
    from leaf.log.events import InForce

    by_id = {event["id"]: event for event in events}
    walk, answered = InForce(within), {}
    for event in events:
        walk.step(event)
        if "answered" in event:
            acted = by_id[event.get("undoes", event["id"])]
            answered[acted["widget"]] = event["answered"]
    return walk.winners(), {widget for widget, said in answered.items() if not said}


def changes_since(events: list[dict], work: "WorkState", told: int) -> list[dict]:
    """What the user has changed through the widgets of the page and its messages since
    the agent was told of the log through seq `told`, by the page's work `work`: each
    action that sets something now and didn't then, and the undo of each that did.

    So thirty moves of six cards are six events, a change taken back before the agent
    heard of it is none, and an undo that brings back an earlier change the agent never
    heard of carries that change too. An action a revision retired is none, since the
    agent wrote the revision.

    What the user hasn't sent stays out: an action whose verb declares `unsent`, which a
    message about the widget carries as its `facts.unsent`, and one on a widget that
    last said its question was open, such as a tick before its group's Done, which goes
    once the question is answered. So does an action in a sample, a demonstration
    (`structure.shown_in`)."""
    from leaf.source.structure import shown_in

    durable = work.durable
    undos = {event["undoes"]: event for event in events if event["kind"] == "undo"}

    def standing(through: int) -> dict[tuple, dict]:
        actions, unsent = actions_in_force(
            [event for event in events if event["seq"] <= through], durable.within
        )
        return {at: a for at, a in actions.items() if a["widget"] not in unsent}

    page = durable.page
    documents = [
        *([(page.projection, page.document.by_id)] if page is not None else []),
        (durable.thread.projection, durable.thread.by_id),
    ]
    tells = {
        identity
        for projection, elements in documents
        for identity, (event, spec) in projection.classified.items()
        if event["kind"] == "action"
        and not spec.get("unsent")
        and not shown_in(elements[event["widget"]], durable.registry)
    }
    # A delivery its harness gave up on told the agent of nothing it carried.
    lost = {
        identity
        for pickup in select_pickups(events, phase="failed")
        for identity in pickup["events"]
    } - opened_input_ids(events)
    then = {
        coordinate: action
        for coordinate, action in standing(told).items()
        if action["id"] not in lost
    }
    now = standing(events[-1]["seq"])
    changes = [
        action
        for coordinate, action in now.items()
        if action["id"] != then.get(coordinate, {}).get("id") and action["id"] in tells
    ]
    return changes + [
        undos[action["id"]]
        for action in then.values()
        if action["id"] in undos and action["id"] in tells
    ]


def quoted_input(events: list[dict], inputs: list[dict]) -> str:
    """The user's own words and picks among `inputs`, quoted for the line that wakes
    their session, or "" where they hold none. Each quote is the delivery's own fact
    (`event_facts`): the text of the user's message or rewrite, or what the elements
    an action names say (`says`) and the user's own words beside them (`words`).

    An action is quoted only where it answers its widget's question
    (`meaning.answer`), as a pick does, and so is its undo: the words of the
    elements another action names, such as a card moved between columns, would
    read as a pick of that card's words."""
    from leaf.log.action_words import own_words, rewrite

    by_id = {event["id"]: event for event in events}

    def answer(event: dict) -> dict | None:
        """The action answering a question that `event` is, or takes back."""
        acted = by_id[event["undoes"]] if event["kind"] == "undo" else event
        return acted if "answer" in acted.get("meaning", {}) else None

    user = [
        event
        for event in inputs
        if event.get("author") == "user" and (event.get("text") or answer(event))
    ]
    # In log order, so a pick, its undo and a second pick read in the order the
    # user made them; consecutive inputs of one verb share a clause.
    clauses: list[tuple[str, list[str]]] = []
    for event in user:
        parts: list[tuple[str, list[str]]] = []
        if text := event.get("text"):
            parts = [("wrote", [text])]
        elif rewrite(event) is not None:
            parts = [("wrote", event["facts"].get("words", []))]
        elif (acted := answer(event)) and rewrite(acted) is None:
            picked, wrote = list(acted["facts"]["says"].values()), own_words(acted)
            parts = (
                [("took back", picked + wrote)]
                if event["kind"] == "undo"
                else [("chose", picked), ("wrote", wrote)]
            )
        for verb, words in parts:
            if not words:
                continue
            if not clauses or clauses[-1][0] != verb:
                clauses.append((verb, []))
            clauses[-1][1].extend(f"“{_one_line(said)}”" for said in words)
    quoted = "; ".join(f"the user {verb} {_listed(said)}" for verb, said in clauses)
    return quoted[:1].upper() + quoted[1:]


def _listed(items: list[str]) -> str:
    """`items` as a list in a sentence: "a", "a and b", "a, b and c"."""
    return " and ".join(filter(None, [", ".join(items[:-1]), items[-1]]))


def _one_line(words: str) -> str:
    """`words` on one line, whole."""
    return " ".join(words.split())


def wake_inputs(batch: list[dict], work: "WorkState") -> list[dict]:
    """Select what can wake a hook from its delivery batch, by
    the page's work, `work`, that `deliverable` read the batch by
    (`presence.read_work`).

    A settled thread input has already had its meaning answered, even when its
    delivery was never received. Unsettled inputs read their existing canonical
    workflow. A completed ack advances the cursor, so handed input is absent
    from this unreceived batch, except an update still owed an answer that a page's new
    owner has not been handed, which `deliverable` hands over again. An opened pickup without the
    completed `ack` does not prove delivery. Other admitted attention (including
    reports, errors and widget actions) remains transport input,
    independent of whether it opens a task. Only what admission
    marked for the agent's attention wakes a hook (`requires_agent_attention`):
    advice and the user's other changes ride in the batch beside such input
    (`deliverable`) and wake nobody, even once that input has settled.
    """
    from leaf.records.workflows import agent_inputs

    agents = agent_inputs(work.durable)
    pending = []
    for event in batch:
        if not requires_agent_attention(event):
            continue
        if event["kind"] in kinds_declaring("message") and event["id"] not in agents:
            continue
        pending.append(event)
    return pending


def handed_into_turn(events: list[dict], session: str, turn: str) -> list[str]:
    """The inputs a hook handed into `session`'s turn `turn`, by its opened pickups
    (`record_pickup`). A prompt Escape dropped is submitted again as a turn of its
    own (`ClaudeCodeHarness.hook_payload`), so what was handed into the dropped one
    is no longer awaited."""
    return [
        event_id
        for pickup in select_pickups(events, phase="opened")
        if (pickup["session"], pickup["turn"]) == (session, turn)
        for event_id in pickup["events"]
    ]


def awaiting_ack(page: PageTransaction) -> set[str]:
    """The updates past the page's cursor that a hook handed to its owner, whose ack
    waits for the harness's record of the model's context (`confirm_entered`): every one
    handed into the owner's open turn (`handed_into_turn`), and once that turn reads
    ended, closed by a Stop hook, interrupted as its harness's record says
    (`activity.claimant_turn`) or gone with its process, those that the record shows. An
    interrupt and a session's end run no hook to ack them, and what the record lacks
    reached no model.

    Nothing records the end of a turn that a crash cut off. A harness whose adapter
    reads the transcript between turns (`Harness.adapter`) acks what the record shows
    before it reads the page, so there this is empty once the turn has ended or has been
    silent too long to count as running: the adapter confirms what a turn in a long step
    has read before it offers the rest."""
    claim = page.active_claim
    if claim is None:
        return set()
    seqs = {event["id"]: event["seq"] for event in page.events}
    cursor = page.cursor
    handed = {
        event_id
        for pickup in select_pickups(page.events, phase="opened")
        if pickup["session"] == claim["id"]
        for event_id in pickup["events"]
        if seqs[event_id] > cursor
    }
    if not handed:
        return set()
    harness = claim_harness(claim)
    if not turn_closed(claim):
        from leaf.agents.presence import claimant_reading

        _, turn = claimant_reading(page.page_dir, page.events)
        adapted = harness is not None and harness.adapter
        if turn.running if adapted else turn.ended is None:
            return handed.intersection(
                handed_into_turn(page.events, claim["id"], claim["turn"])
            )
    if harness is None or harness.adapter or harness.delivery_ack != "transcript":
        return set()
    record = {"transcript_path": harness.transcript_path(claim["id"])}
    return handed.intersection(
        event["id"]
        for batch in entered_batches(harness, record)
        if batch["page"] == str(page.page_dir)
        for event in batch["events"]
    )


def entered_batches(harness, payload: dict) -> list[dict]:
    """The batches of the inline handovers that `harness`'s record, named in hook
    `payload`, shows in the model's context (`Harness.entered_context`)."""
    return [
        batch
        for context in harness.entered_context(payload, INLINE_OPENING)
        if (inline := inline_delivery(context)) is not None
        for batch in inline[0]["batches"]
    ]


def confirm_entered(harness, payload: dict) -> None:
    """Record the ack of what this session's harness's record, named in hook `payload`,
    shows in the model's context of the deliveries it handed over inline
    (`entered_batches`), on every page still the session's: the ack of
    the pending input before the first update that record does not show
    (`record_ack`), since the cursor passes every input before the position it
    moves to. On a Claude Code that names no turn, an update handed into a prompt
    Escape dropped still awaits its ack when a later tool boundary's handover
    reaches the model (`ClaudeCodeHarness.hook_payload`), and it stays input. Every
    hook of a harness whose hooks don't commit their context runs this before it
    reads the page, so the prompt a nudge wakes after an interrupt confirms what the
    interrupted turn read before it hands anything over.

    A batch confirms only the page it names, since a copied page repeats the ids of the
    log it was copied from. An input the record shows and no pickup names takes its
    pickup here too: a turn the desktop app started and never confirmed
    (`codex_adapter.Offers`)."""
    shown = entered_batches(harness, payload)
    if not shown:
        return
    # Every page the session's claims name, since a session whose process has died still
    # records what its last turn read (`service.claim_names_session`).
    for claim in held_claims(harness.session):
        page_dir = Path(claim["page"])
        entered = {
            event["id"]
            for batch in shown
            if batch["page"] == str(page_dir)
            for event in batch["events"]
        }
        if not entered:
            continue
        try:
            with (
                reading_page(page_dir),
                PageTransaction(page_dir) as page,
                flocked(session_lock_path(harness.session), deadline=page.deadline),
            ):
                if page.claim_of(harness.session) is None:
                    continue
                handed = {
                    event_id
                    for pickup in select_pickups(page.events, phase="opened")
                    if pickup["session"] == harness.session
                    for event_id in pickup["events"]
                }
                record_pickup(
                    page,
                    [
                        event
                        for event in page.events
                        if event["seq"] > page.cursor
                        and event["id"] in entered - handed
                    ],
                    session=harness.session,
                )
                receive_passed(page, entered)
        except FileNotFoundError:
            continue
        except Refused:
            # A page this Leaf can't write or read takes no ack, and its input
            # stays for a Leaf that can; the hooks say why (`hook_transport`).
            continue


def receive_passed(page: PageTransaction, passed: set[str]) -> None:
    """Record the ack of the page's log through the last event in `passed` before the
    first input past the cursor that isn't, under the caller's page transaction
    (`record_ack`): the cursor passes every input before the position it moves to, so it
    stops short of one nobody has taken."""
    through = page.cursor
    for event in page.events:
        if event["id"] in passed:
            through = max(through, event["seq"])
        elif event["seq"] > page.cursor and requires_agent_attention(event):
            break
    record_ack(page, through)


class DeliveryRefused(Refused):
    """Captured input no longer belongs to this receiver or page log, or sits on a
    page whose log this Leaf may not write."""


class PartlyReceived(DeliveryRefused):
    """Some of a delivery's pages refused it, and the others (`batches`) recorded that
    the agent has their input, so whoever was to show it still does."""

    def __init__(self, refusal: str, batches: list[dict]):
        super().__init__(refusal)
        self.batches = batches


@contextmanager
def receive_batch(
    page: PageTransaction,
    batch: dict,
    *,
    session_id: str | None,
    confirm: bool = True,
) -> Generator[list[dict]]:
    """Commit the ack after the consumer records its durable pickup evidence.

    Every transport confirms here once its durable consumer accepts input.
    The body records pickup and turn entry before this records the ack, so
    interruption leaves input available for retry. Work remains separate. A hook
    whose harness may still drop its output hands the batch over without the
    ack (`confirm`), which follows the harness's record (`confirm_entered`).
    Current ownership authorizes the write, not capture-time ownership: the
    page is still the receiver's (`service.claim_names_session`), even between a
    restart's new generation and its claim, and an old delivery can be confirmed
    after ownership returns to its receiver. A receiver with no session acks
    only while no session holds the page. Nor does one ack on a page
    at another protocol (`event_contracts.write_refusal`): its body could
    record no pickup there, and every transport retires a refused ack rather
    than retrying it, leaving the input for a Leaf that can write the page.
    """
    from leaf.records.event_contracts import write_refusal

    # The page is already locked; keep lifecycle admission valid through pickup
    # and ack. SessionEnd cannot cross between those writes.
    with (
        flocked(session_lock_path(session_id), deadline=page.deadline)
        if session_id
        else nullcontext()
    ):
        if not may_receive(page.page_dir, page.claim, session_id):
            raise DeliveryRefused(
                f"delivery no longer owns its page: {page.page_dir}; another "
                "session or Leaf version holds it, and `leaf server start "
                f"{page.page_dir}` in an agent session takes it over"
            )
        if refusal := write_refusal(page.page_dir):
            raise DeliveryRefused(str(refusal))
        expected = {event["seq"]: event["id"] for event in batch["events"]}
        delivered = {event["seq"]: event for event in page.events}
        if not expected or any(
            seq not in delivered or delivered[seq]["id"] != event_id
            for seq, event_id in expected.items()
        ):
            raise DeliveryRefused(
                f"delivery no longer matches its page log: {page.page_dir}"
            )
        yield [delivered[seq] for seq in expected]
        if confirm:
            record_ack(page, max(expected))


def record_ack(page: PageTransaction, through: int) -> None:
    """Acknowledge the page's input through seq `through`, under the
    caller's page transaction: an `ack` event, which moves the acknowledgement
    cursor (`transaction.acknowledged`) and nothing else. A position the cursor has
    already passed writes nothing, so the cursor only moves forward and a retried
    ack appends nothing."""
    if through <= page.cursor:
        return
    from leaf.records.event_contracts import append_admitted

    append_admitted(page, {"kind": "ack", "author": "page", "through": through})


def receive(
    payload: dict,
    session_id: str | None,
    *,
    unseen: bool = False,
    reads: bool = False,
) -> list[dict]:
    """Confirm one complete delivery, record its entry into `session_id`'s turn and
    return its batches, each as `receive_one` does. `unseen` says that no hook records
    that session's turns, so the closed turn its record holds isn't the one confirming.
    A delivery an earlier turn already picked up is noted as a repeat.

    Each page uses its own transaction. An interrupted multi-page ack can be
    retried against the same events; no ack transfers ownership.
    Each ack observes the current session turn under page→session locks;
    concurrent acks never nest transactions across pages. A page that refuses its
    batch, as one another session has taken, keeps none of the others from being
    recorded, and its refusal is raised once they are, as `PartlyReceived` where some
    were.
    """
    batches: list[dict] = []
    refusals: list[Refused] = []
    turns, answers = set(), []
    for batch in payload["batches"]:
        try:
            with PageTransaction(Path(batch["page"])) as page:
                batches.append(
                    receive_one(page, batch, session_id, unseen=unseen, reads=reads)
                )
                if session_id:
                    named = {event["id"] for event in batch["events"]}
                    earlier, owed = earlier_pickup(
                        page,
                        [event for event in page.events if event["id"] in named],
                        session_id,
                    )
                    turns |= earlier
                    answers += owed
        except FileNotFoundError as error:
            refusals.append(Refused(str(error)))
        except PageUnreadable as error:
            refusals.append(Refused(f"{batch['page']}: {error}"))
        except Refused as error:
            refusals.append(error)
    if turns:
        note(
            Finding(
                "delivery-repeated",
                values={
                    "delivery": payload["id"],
                    "turns": sorted(turns, key=str),
                    "answers": answers,
                },
            )
        )
    if refusals:
        raise PartlyReceived(str(refusals[0]), batches) if batches else refusals[0]
    return batches


def receive_held(
    payload: dict,
    session_id: str,
    expected: dict | None,
    *,
    deadline: float | None = None,
    confirm: bool = True,
) -> list[dict]:
    """Record each batch of a delivery its hook is handing to `session_id`'s open
    turn, the lifecycle `expected` it planned under, as opened in it, and return
    the batches it recorded. `confirm` also records the ack, where the harness
    has the context once the hook returns (`Harness.delivery_ack == "on_return"`).

    A refusal is the batch's own: a page that changed hands or went, a turn that
    ended or was replaced, a log this Leaf may not write
    (`event_contracts.write_refusal`), or locks still held at `deadline`, for a hook
    that must exit by then for its handover to stand. The other batches are still
    recorded, and the hook hands only those over (`hook_transport.carry_turn`)."""
    recorded = []
    for batch in payload["batches"]:
        try:
            with PageTransaction(Path(batch["page"]), deadline=deadline) as page:
                receive_one(page, batch, session_id, expected=expected, confirm=confirm)
        except (FileNotFoundError, Refused, TimeoutError):
            continue
        recorded.append(batch)
    return recorded


def receive_one(
    page: PageTransaction,
    batch: dict,
    session_id: str | None,
    *,
    expected: dict | None = None,
    confirm: bool = True,
    unseen: bool = False,
    reads: bool = False,
) -> dict:
    """Confirm one consumer-read batch under its page's current ownership, into the
    session lifecycle `expected` where the caller names one, and return it; `confirm` as
    `receive_batch` takes it, and `unseen` as `receive` does. `reads` returns the batch as
    its events now read (`read_batch`), and confirms every event that reading holds."""
    with receive_batch(page, batch, session_id=session_id, confirm=confirm) as events:
        if reads:
            batch = read_batch(page, events)
            events = [*events, *batch["events"]]
        turn = None
        if session_id:
            observed = session_record(session_id)
            assert observed is not None
            if turn_closed(observed) and not unseen:
                raise DeliveryRefused("the receiving provider turn has ended")
            if expected is not None and observed != expected:
                raise DeliveryRefused("the receiving turn has been replaced")
            # The ack observes the consumer turn. The explicit acknowledgement
            # boundary can open an unnamed turn; hooks and providers cannot.
            turn = observed["turn"]
        record_pickup(page, events, session=session_id, turn=turn)
    if reads:
        receive_passed(page, {event["id"] for event in events})
    return batch
