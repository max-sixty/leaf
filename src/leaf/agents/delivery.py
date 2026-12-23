"""Capture, reading, and acks of Leaf deliveries, for every harness.

A delivery hands the agent the user's updates from one or more pages.
`freeze_delivery` writes it once as an immutable envelope with one batch per page,
its events in log order. Each event's `answer` is what the agent owed it at capture,
and `leaf thread reply` checks the page again when it writes, so a stale
`answer` settles nothing. Each batch lists each distinct handling clause once, under an id
its events refer to; the ids mean nothing outside that batch.

A batch exists only where the page holds input that needs the agent
(`transaction.unacknowledged`, `unreferenced`). What else the user has changed there, such
as a saved draft or a moved card, wakes nobody and owes nothing, and goes along with that
input as it then stands (`changes_since`), so an agent asked to send a letter has the
letter as the user left it.

The ack (`receive_batch`) checks, under the page transaction, that the receiver
still owns the page and the events are the ones captured, then advances the page's
acknowledgement cursor with an `ack` event (`record_ack`). The pickup it
records (`record_pickup`) says a harness accepted the delivery or a turn opened it,
and answers nothing. The two are separate events because neither implies the other:
a failed or queued pickup acks nothing, an ack whose inputs were already
picked up, or that the harness gave up on, records no opened pickup, and an opened
pickup a Claude Code or Codex hook handed over is not yet an ack. Each presented delivery
carries `ack` stating whether Leaf records the ack itself (`confirmed`), more
parts remain (`pending_parts`, on paged CLI output), or the reader must run
`acknowledge` (`required`): inline hooks, App
Server `leaf_delivery`, and the single or final part of `leaf delivery read` (for
pointer deliveries without `--no-ack`) present `confirmed` with `acknowledge: null`,
while `leaf wait` and `leaf delivery read --no-ack` present
`required` with `acknowledge` naming `leaf delivery ack`. Hooks hand over an inline delivery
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

`freeze_delivery` gives each owed answer an `answer.ref` naming its delivery, batch
and input, and only the envelope holds what a ref points to. The ack copies each
batch's refs into the page log (`record_pickup`'s `refs`), so a reader of the page
alone, such as a refusal naming the update a thread owes, can name the ref. An
update no delivery has carried has no ref. `leaf thread reply` resolves a ref with
`answer_address`, and `thread.post_reply` then checks,
under the page lock, that the claim the batch was captured under still owns the
page and the input is still owed. The agent may pass a ref to a worker, which
writes as the same author. Once another session claims the page, the ref stops
working, even after that session releases or ends; a restart of the owning
session's process keeps it working. An update still owed then reaches the new
owner in its next delivery, with a ref of its own (`deliverable`).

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
import time
from collections.abc import Callable, Generator, Iterable, Iterator
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import TYPE_CHECKING, Literal
from xml.etree import ElementTree

from leaf.base.claims import held_claims
from leaf.base.findings import Finding
from leaf.base.harness import claim_harness
from leaf.base.json_block import json_block, read_json_block
from leaf.base.refusals import Refused
from leaf.base.service import may_receive
from leaf.base.sessions import session_lock_path, session_record, turn_closed
from leaf.base.state import (
    STRING,
    Record,
    described,
    flocked,
    object_schema,
    record_since,
    retire_if_gone,
    state_home,
)
from leaf.log.event_log import jsonl_line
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

_INTEGER = {"type": "integer"}
_STRINGS = {"type": "array", "items": STRING}
# Where a thread stands, as the comment, reply or reanchor that last placed it says.
_ANCHOR = {
    "anyOf": [
        {"$ref": "leaf:event/comment#/properties/anchor"},
        {"$ref": "leaf:event/reply#/properties/anchor"},
        {"$ref": "leaf:event/reanchor#/properties/anchor"},
    ]
}
# Widget actions, unfolded (`thread_context.ACTION_FIELDS`).
_ACTIONS = {
    "type": "array",
    "items": object_schema(
        {
            "id": STRING,
            "seq": _INTEGER,
            "author": STRING,
            "widget": STRING,
            "verb": STRING,
            "detail": {"type": "object"},
        }
    ),
}
_THREAD_DIGEST = object_schema(
    {
        "id": described("The thread's id, which the batch's events name.", STRING),
        "title": described(
            "Null until the thread is named.", {"type": ["string", "null"]}
        ),
        "anchor": described("Where the thread stands on the page.", _ANCHOR),
        "resolved": described(
            "Who resolved the thread, or null while it is open.",
            {"type": ["string", "null"]},
        ),
        "elided": described(
            "How many earlier messages (apart from progress messages) and actions "
            "the digest leaves out of `messages` and `actions`.",
            object_schema({"messages": _INTEGER, "actions": _INTEGER}),
        ),
        "messages": described(
            "Its earlier messages (`thread_context.MESSAGE_FIELDS`) as the panel "
            "draws the thread — with summaries in place of what they fold and only "
            "the newest progress message, less the batch's own events — bounded to the "
            "earliest and latest remaining when long.",
            {
                "type": "array",
                "items": object_schema(
                    {
                        "id": described("The message's event id.", STRING),
                        "seq": described("Its event's place in the log.", _INTEGER),
                        "author": STRING,
                    },
                    {
                        "ts": described("When it was said.", STRING),
                        "agent": described(
                            "The name an agent's message is shown under.", STRING
                        ),
                        "text": STRING,
                        "anchor": described(
                            "Where the message placed the thread. The opening "
                            "comment's names the words or part the thread is about, "
                            "wherever a revision or a reply has moved it since.",
                            _ANCHOR,
                        ),
                        "ephemeral": described(
                            "Marks a one-line progress message, which answers nothing.",
                            {"const": True},
                        ),
                        "emoji": described(
                            "A reaction's emoji, in place of `text`.", STRING
                        ),
                        "drawing": {"$ref": "leaf:event/comment#/properties/drawing"},
                        "suggestion": described(
                            "True where the comment is a suggestion.",
                            {"type": "boolean"},
                        ),
                        "viewing": {"$ref": "leaf:event/comment#/properties/viewing"},
                        "edited": described(
                            "The user's latest rewrite, and the words it replaced.",
                            object_schema(
                                {
                                    "id": STRING,
                                    "seq": _INTEGER,
                                    "ts": STRING,
                                    "was": STRING,
                                }
                            ),
                        ),
                        "withdrawn": described(
                            "The user's undo of a message something still stood on, "
                            "and what the message said; it keeps its place with "
                            "nothing in it.",
                            object_schema({"id": STRING, "ts": STRING, "was": STRING}),
                        ),
                    },
                ),
            },
        ),
        "summaries": described(
            "The thread's disjoint summaries in message order (`events.active_summaries`).",
            {
                "type": "array",
                "items": object_schema(
                    {
                        "id": STRING,
                        "seq": _INTEGER,
                        "from": described(
                            "The first message the summary folds.", STRING
                        ),
                        "through": described("The last message it folds.", STRING),
                        "covers": described(
                            "Every message it folds, in thread order.", _STRINGS
                        ),
                        "text": described(
                            "The summary's Markdown, empty for a fold that only "
                            "hides the messages.",
                            STRING,
                        ),
                    },
                    {
                        "label": described(
                            "The name the agent gave the range, leading the summary.",
                            STRING,
                        ),
                    },
                ),
            },
        ),
        "actions": described(
            "Actions in force on widgets sent in the thread, other than the "
            "batch's own (`thread_context.ACTION_FIELDS`).",
            _ACTIONS,
        ),
    },
    {
        "summary_hint": described(
            "An earlier range worth summarizing, from its first message through "
            "its last, extending an adjacent fold before the newest exchange.",
            object_schema({"from": STRING, "through": STRING}),
        ),
        "about": described(
            "The target section's heading and bounded excerpt, where the thread is "
            "anchored to a whole section.",
            object_schema({}, {"name": STRING, "excerpt": STRING}),
        ),
    },
)
_ANSWER = {
    "anyOf": [
        described(
            "A thread reply under `parent` answering the input `responds`.",
            object_schema(
                {
                    "kind": {"const": "reply"},
                    "parent": STRING,
                    "responds": STRING,
                    "ref": described(
                        "The delivery reference identifying this answer.", STRING
                    ),
                }
            ),
        ),
        described(
            "An explicit `leaf task status <page> <action> done` settlement of page widget action `action`.",
            object_schema(
                {
                    "kind": {"const": "status"},
                    "action": STRING,
                    "ref": described(
                        "The delivery reference identifying this answer.", STRING
                    ),
                }
            ),
        ),
    ]
}
_DELIVERED_EVENT = {
    "$ref": "leaf:event",
    "not": {
        "required": ["meaning"],
        "properties": {"meaning": {"required": ["state"]}},
    },
    **object_schema(
        {
            "subject": described(
                "What the event changes.",
                {
                    "anyOf": [
                        object_schema(
                            {"kind": {"enum": ["thread", "widget"]}, "id": STRING}
                        ),
                        object_schema({"kind": {"const": "page"}}),
                    ]
                },
            ),
            "threads": described("Every thread the event belongs to.", _STRINGS),
        },
        {
            "says": described(
                "The words of each element the event names, by id, as the page "
                "it was made on wrote them, cut short with `…` where they are long. "
                "An element whose words the event sets, such as a draft the user "
                "saved, is left out.",
                {"type": "object", "additionalProperties": STRING},
            ),
            "names": described(
                "The name of each element in `says`, by id, in the event's own "
                "document (its declared name or leading title, else its words), and "
                "the declared name or leading title of each visible element in "
                "`viewing`.",
                {"type": "object", "additionalProperties": STRING},
            ),
            "was": described(
                "On the user's rewrite of their own message, the words it replaced.",
                STRING,
            ),
            "suggestion": described(
                "A comment's own flag; beside an edit's `was`, true where the "
                "rewritten message is a suggestion, so its new text is the exact "
                "replacement it proposes.",
                {"type": "boolean"},
            ),
            "unsent": described(
                "On the user's message or edit about a widget, one their thread is "
                "anchored in or was sent in, the work they had made there without "
                "sending it (`$verbs.unsent`), as it stood when they wrote: what "
                "the widget showed them (`thread_context.unsent_at_messages`). "
                "Absent where none stood.",
                _ACTIONS,
            ),
            "waiting": described(
                "The agent's questions the input may have answered though it "
                "answers them by no rule: on a widget action, those still waiting "
                "on the user's words in a thread about that widget's questions "
                "(`questions.waiting_about`); on the user's message in a thread, "
                "those still waiting on a pick on a widget an agent sent there "
                "(`questions.waiting_in_thread`). Each is the question's `id` "
                "and the `text` that asked it.",
                {
                    "type": "array",
                    "items": object_schema(
                        {"id": STRING, "text": {"type": ["string", "null"]}}
                    ),
                },
            ),
            "discussed": described(
                "On the user's words owed an answer in a thread, the widget "
                "decisions the thread's unanswered turn holds off On Me: those it is "
                "about (`questions.thread_topics`) and those its own widgets ask "
                "(`questions.waiting_in_thread`). Each returns to On Me once the agent "
                "answers unless an open task names it in `gates`. Each is the "
                "question's `id` and the `text` that asked it.",
                {
                    "type": "array",
                    "items": object_schema(
                        {"id": STRING, "text": {"type": ["string", "null"]}}
                    ),
                },
            ),
            "settled": described(
                "On the user's message in a thread, the agent's questions in words it "
                "answered by rule, whatever it says, so they have left On Me "
                "(`questions.settled_by_message`). Each is the question's `id` and "
                "the `text` that asked it.",
                {
                    "type": "array",
                    "items": object_schema({"id": STRING, "text": STRING}),
                },
            ),
            "answer": described(
                "The response the event owed at capture "
                "(`tasks.answer_address`); absent where it owes none.",
                _ANSWER,
            ),
            "handling": described(
                "Ids of the batch's `handling` clauses that apply, in reading order.",
                _STRINGS,
            ),
        },
    ),
}
_BATCH = object_schema(
    {
        "page": described("The page directory.", STRING),
        "claim": described(
            "The session that owned the page at capture.",
            {"type": ["string", "null"]},
        ),
        "through_seq": described(
            "The log position the batch was captured through.",
            _INTEGER,
        ),
        "threads": described(
            "The threads the batch's events land in, each with its earlier messages "
            "other than the batch's own — or only still-owed messages when the batch's "
            "sole event in the thread is `resolve` (`thread_context.batch_threads`). "
            "A `when` clause reads an event's as its `thread`.",
            {"type": "array", "items": _THREAD_DIGEST},
        ),
        "handling": described(
            "Each clause's text once, by an id only this batch's events use.",
            {"type": "object", "additionalProperties": STRING},
        ),
        "events": described(
            "In log order, each the logged record less the browser's `attempt` "
            "and internal `meaning.state`, with what the delivery reads of it "
            "(`batch_data`, `handled`).",
            {"type": "array", "items": _DELIVERED_EVENT},
        ),
    },
    {
        "on_hold": described(
            "The agent's open tasks on the page whose work waits on something it "
            "named (`tasks`, `waiting_on`), each its `id`, the `text` naming the work "
            "and its `waiting_on`, plus the exact `following` reference when given. A "
            "`when` clause reads it on each of the batch's events as `on_hold`. Absent "
            "where none waits.",
            {
                "type": "array",
                "items": object_schema(
                    {"id": STRING, "text": STRING, "waiting_on": STRING},
                    {
                        "following": {
                            "$ref": "leaf:event/task_status#/properties/following"
                        }
                    },
                ),
            },
        ),
    },
)
DELIVERY = Record(
    "delivery",
    described(
        "The immutable envelope `leaf delivery read` prints, in the state home's "
        "`deliveries/<id>.json`: what is new for the agent, one batch per page. Registry "
        "`when` clauses read its events, with an event's thread digest as `thread`, "
        "its batch's `on_hold` as `on_hold` and `command` where its verb declares "
        "`attention` (`registry.contract.event_clauses`).",
        object_schema(
            {
                "id": described(
                    "The delivery id, sixteen hex characters, which the agent's "
                    "pointer names.",
                    STRING,
                ),
                "created_at": described(
                    "When it was first collected, in seconds since the epoch.",
                    {"type": "number"},
                ),
                "acknowledge": described(
                    "Transport-specific confirmation instruction (such as `leaf wait`'s "
                    "`leaf delivery ack <id>` and subsequent `leaf wait`), or null for deliveries "
                    "whose transport records the ack directly or through pointer reads.",
                    {"type": ["string", "null"]},
                ),
                "batches": described(
                    "One per page.", {"type": "array", "items": _BATCH}
                ),
            },
        ),
    ),
    since=82,
)
DELIVERY_ID = re.compile(r"[0-9a-f]{16}")
ANSWER_REF = re.compile(rf"{DELIVERY_ID.pattern}:\d+:.+")


def new_delivery_id() -> str:
    """Mint a delivery id: 64 random bits, so no id needs checking against the
    deliveries before it. A million deliveries on one machine share an id with odds
    of about 3 in 100 million."""
    return secrets.token_hex(8)


def delivery_pointer_xml(delivery_id: str) -> str:
    """The fenced `<leaf-delivery>` pointer block for `delivery_id`."""
    delivery = ElementTree.Element(
        "leaf-delivery", {"id": delivery_id, "operation": "delivery read"}
    )
    pointer = ElementTree.tostring(delivery, encoding="unicode")
    return f"```xml\n{pointer}\n```"


def pointed_delivery(text: str) -> dict | None:
    """The delivery whose pointer block (`delivery_pointer_xml`) `text` holds, or None
    where it holds none this Leaf reads."""
    pointer = re.search(rf'<leaf-delivery id="({DELIVERY_ID.pattern})"', text)
    return stored_delivery(pointer[1]) if pointer else None


def delivery_read_command(delivery_id: str) -> str:
    return f"leaf delivery read {delivery_id}"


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
        f"`{delivery_read_command(delivery['id'])}` and follow any `next` command before "
        "answering."
    )
    return "\n\n".join([opening, delivery_pointer_xml(delivery["id"])])


# The words that open a delivery's context inline.
INLINE_OPENING = (
    "Leaf has new input for your turn. Read this complete delivery before answering."
)


def inline_context(delivery: dict) -> str:
    """The context that hands `delivery` over inline: its opening line
    (`INLINE_OPENING`), a blank line and the delivery's block (`json_block`), which
    `inline_delivery` reads back. Callers pass an already-presented envelope
    (`confirmed_envelope` or `reader_envelope`)."""
    return "\n\n".join([INLINE_OPENING, json_block(delivery)])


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


def validate_delivery_id(delivery_id: str) -> str:
    """Return one delivery id after validating its complete wire form."""
    if not isinstance(delivery_id, str) or DELIVERY_ID.fullmatch(delivery_id) is None:
        raise ValueError(f"invalid delivery id {delivery_id!r}")
    return delivery_id


def delivery_path(delivery_id: str) -> Path:
    """The process-independent address of one immutable delivery."""
    validate_delivery_id(delivery_id)
    return state_home() / "deliveries" / f"{delivery_id}.json"


def retire_gone_deliveries() -> None:
    """Remove envelopes of this shape whose pages are all gone.

    Envelopes are read one id at a time, so the only enumeration of them is here.
    Each page server runs it once as it starts (`hosting.cmd_serve`), away from
    any delivery an agent or a hook waits on: the read grows with every envelope
    the machine has kept."""
    for path in DELIVERY.glob(state_home() / "deliveries"):
        retire_if_gone(DELIVERY, path)


def _registry(page_dir: Path):
    from leaf.source.registry.contract import RegistryError
    from leaf.source.vocabulary import active_registry

    try:
        return active_registry(page_dir)
    except RegistryError:
        return None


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
    """Capture one complete ordered page batch, each answer it owes with a blank `ref`
    that `freeze_delivery` fills in, by the page's work (`presence.read_work`),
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
    from leaf.records.event_facts import EventFacts
    from leaf.source.registry.contract import event_spec
    from leaf.source.vocabulary import active_registry

    events = transaction.events
    if work is None:
        work = read_work(page_dir, events)
    durable = work.durable
    registry = durable.registry or active_registry(page_dir)
    facts = EventFacts(page_dir, durable)(batch)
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
        # The element a whole-element anchor names reaches the agent as the thread's
        # `about` (`action_words.anchor_context`).
        entry.pop("element", None)
        # `meaning.state` holds the verb's recorded state contract (`origin`, `unit`,
        # `record`, `creates`, `decides`, `detail`) for log projection; delivery
        # handling clauses and agents never read it.
        if (meaning := event.get("meaning")) is not None and "state" in meaning:
            declaration = (registry or {}).get(meaning["state"]["origin"], {})
            if (event_spec(declaration, event) or {}).get("attention"):
                commands.add(event["id"])
            entry["meaning"] = {
                key: value for key, value in meaning.items() if key != "state"
            }
        if (answer := answers.get(event["id"])) is not None:
            entry["answer"] = {**answer, "ref": ""}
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
            "claim": transaction.delivery_owner,
            "through_seq": max(event["seq"] for event in batch),
            **({"on_hold": on_hold} if on_hold else {}),
            "threads": digests,
            "events": captured,
        },
        registry,
        commands,
    )


def answer_addresses(payload: dict) -> Iterator[dict]:
    """Read each address exactly as its immutable envelope captured it."""
    for batch in payload["batches"]:
        for event in batch["events"]:
            if (answer := event.get("answer")) is not None:
                yield {
                    **answer,
                    "page": batch["page"],
                    "claim": batch["claim"],
                    "input": {"id": event["id"], "seq": event["seq"]},
                }


def batch_refs(batch: dict) -> dict[str, dict]:
    """The `answer.ref` one frozen envelope batch gives each input it owes an
    answer, by input id, with the claim the batch was captured under, which is the
    only owner `post_reply` lets write at it."""
    return {
        event["id"]: {"ref": event["answer"]["ref"], "claim": batch["claim"]}
        for event in batch["events"]
        if "answer" in event
    }


def reads_reference(reference: str) -> bool:
    """Whether this Leaf reads the delivery that emitted `reference`. It may not
    read one another Leaf wrote (`state.Record`), so the update it owes an answer
    has no usable reference and is delivered again (`unreferenced`)."""
    return stored_delivery(reference.partition(":")[0]) is not None


def answer_address(reference: str) -> dict:
    """Resolve only a complete reference emitted by an immutable delivery.

    Page-local event ids are not addresses. The delivery and batch qualify them;
    consumers use the captured destination rather than interpreting the id again.
    The writer rechecks the captured event against the page log under its lock.
    """
    payload = read_delivery(reference.partition(":")[0])
    for address in answer_addresses(payload):
        if address["ref"] == reference:
            acting_on(Path(address["page"]))
            return address
    raise Refused(f"unknown answer reference {reference!r}")


def handled(batch: dict, registry: dict | None, commands: set[str]) -> dict:
    """One captured batch with its handling, the clauses its page's `registry`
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
    return {
        **batch,
        "handling": {identity: text for text, identity in clause_ids.items()},
        "events": events,
    }


def envelope(
    delivery_id: str,
    created_at: float,
    batches: list[dict],
    *,
    acknowledge: str | None = None,
) -> dict:
    """The envelope `freeze_delivery` stores, around `batches` as `handled` left them,
    each kept to the fields a delivered batch declares, with the exact reference of
    each answer it owes."""

    def addressed(index: int, event: dict) -> dict:
        if "answer" not in event:
            return event
        ref = f"{delivery_id}:{index}:{event['id']}"
        return {**event, "answer": {**event["answer"], "ref": ref}}

    return {
        "id": delivery_id,
        "created_at": created_at,
        "acknowledge": acknowledge,
        "batches": [
            {field: batch[field] for field in _BATCH["properties"] if field in batch}
            | {"events": [addressed(index, event) for event in batch["events"]]}
            for index, batch in enumerate(batches)
        ],
    }


def freeze_delivery(
    batches: Iterable[dict],
    *,
    acknowledge: Callable[[str], str] | None = None,
) -> dict:
    """Persist and return one immutable delivery envelope, as its transport hands
    it over.

    `acknowledge` supplies the delivery-specific instruction for reader
    confirmation after the complete envelope reaches context. When the harness
    records the ack directly, omit it and the envelope records `null`."""
    delivery_id = new_delivery_id()
    path = delivery_path(delivery_id)
    payload = envelope(
        delivery_id,
        time.time(),
        list(batches),
        acknowledge=acknowledge(delivery_id) if acknowledge else None,
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    DELIVERY.write(path, payload)
    return DELIVERY.stored(payload)


def stored_delivery(delivery_id: str) -> dict | None:
    """The envelope with this id, or None where this Leaf reads none. An envelope
    names its `format` to whoever reads it."""
    payload = DELIVERY.read(delivery_path(delivery_id))
    return DELIVERY.stored(payload) if payload is not None else None


def read_delivery(delivery_id: str) -> dict:
    """The envelope with this id, refusing an id with none this Leaf reads."""
    try:
        path = delivery_path(delivery_id)
    except ValueError as error:
        raise Refused(str(error)) from error
    payload = stored_delivery(delivery_id)
    if payload is None and (others := DELIVERY.others(path)):
        raise Refused(
            f"delivery {delivery_id!r} was written by another Leaf version as "
            f"leaf-{DELIVERY.kind}/{record_since(others[0].name)}, which this Leaf "
            "doesn't read. The "
            "updates it carried that still owe an answer come again in the page's "
            "next delivery: read and acknowledge that one instead."
        )
    if payload is None:
        raise Refused(f"unknown delivery {delivery_id!r}")
    return payload


def acting_on_delivery(payload: dict) -> None:
    """Note each page the delivery `payload` carries input from as one the running
    command acts on (`observation_log.acting_on`)."""
    for batch in payload["batches"]:
        acting_on(Path(batch["page"]))


# Bound each CLI reading in bytes, including JSON escaping and instructions. A
# single event may exceed this budget, so page the immutable serialized text
# rather than dropping fields or changing the captured batch boundaries.
READ_BYTES = 24000
READ_CHARS = 3500


def pointer_acknowledgement(delivery_id: str) -> str:
    return (
        "After every part of this delivery is in context, acknowledge it "
        f"with `leaf delivery ack {delivery_id}` before handling its "
        "input. If any output is missing, reread that part before confirming."
    )


def _presented_envelope(
    payload: dict,
    *,
    ack: Literal["confirmed", "required"],
    acknowledge: str | None,
) -> dict:
    """`payload` as presented to an agent, placing `ack` beside `acknowledge`."""
    out: dict = {}
    for key, value in payload.items():
        if key == "acknowledge":
            out["ack"] = ack
            out["acknowledge"] = acknowledge
        else:
            out[key] = value
    return out


def confirmed_envelope(payload: dict) -> dict:
    """The complete frozen input where Leaf records the ack itself."""
    return _presented_envelope(payload, ack="confirmed", acknowledge=None)


def reader_envelope(payload: dict) -> dict:
    """The complete frozen input whose reader must acknowledge it."""
    return _presented_envelope(
        payload,
        ack="required",
        acknowledge=payload["acknowledge"] or pointer_acknowledgement(payload["id"]),
    )


def delivery_reading(
    payload: dict,
    *,
    part: int = 1,
    confirm: bool = False,
) -> dict:
    """Render bounded reader input, leaving its captured facts and refs immutable.

    `confirm` says the caller records the ack once this reading prints, as
    `leaf delivery read` does, so the last part shows `confirmed`. A delivery whose
    stored `acknowledge` names its own command, as `leaf wait`'s does, stays
    `required`. A large delivery prints its stored text in parts; each part before
    the last shows `pending_parts` and its `next` command.
    """
    confirm = confirm and payload["acknowledge"] is None
    reader = reader_envelope(payload)
    if len(jsonl_line(reader).encode("utf-8")) + 1 <= READ_BYTES:
        if part != 1:
            raise Refused("this delivery has only one part")
        return confirmed_envelope(payload) if confirm else reader
    serialized = jsonl_line(payload)
    count = (len(serialized) + READ_CHARS - 1) // READ_CHARS
    if not 1 <= part <= count:
        raise Refused(f"delivery part must be between 1 and {count}")
    final = part == count
    suffix = " --no-ack" if payload["acknowledge"] is None and not confirm else ""
    if not final:
        ack = "pending_parts"
        acknowledge = None
    elif confirm:
        ack = "confirmed"
        acknowledge = None
    else:
        ack = "required"
        acknowledge = reader["acknowledge"]
    return {
        "id": payload["id"],
        "part": part,
        "parts": count,
        "text": serialized[(part - 1) * READ_CHARS : part * READ_CHARS],
        "next": (
            f"{delivery_read_command(payload['id'])} --part {part + 1}{suffix}"
            if not final
            else None
        ),
        "ack": ack,
        "acknowledge": acknowledge,
    }


def earlier_pickup(payload: dict, session_id: str, pages: list[Path]):
    """The note saying that an earlier turn of `session_id` already picked up the
    delivery `payload` on any of `pages`, or None where none did.

    `codex queue` takes no message id, so a failure after it returns and before
    Leaf records that it took the input queues the input again, and Codex runs a
    turn for each (`codex_adapter.Offers`). The page log's opened
    pickups name the turns that took the delivery, and the note names them with
    the answers its updates still owe, read from the page rather than the
    agent's memory, so the turn acknowledging it again repeats no work and still
    answers what the earlier turn left owed."""
    from leaf.agents.presence import read_work
    from leaf.records.activity import answer_command

    record = session_record(session_id)
    assert record is not None
    turn = record["turn"]
    turns, answers = set(), []
    for batch in payload["batches"]:
        page_dir = Path(batch["page"])
        if page_dir not in pages:
            continue
        inputs = {
            event["id"] for event in batch["events"] if requires_agent_attention(event)
        }
        with PageTransaction(page_dir) as page:
            earlier = {
                pickup["turn"]
                for pickup in select_pickups(page.events, phase="opened")
                if pickup["session"] == session_id
                and pickup["turn"] != turn
                and inputs.intersection(pickup["events"])
            }
            if not earlier:
                continue
            turns |= earlier
            answers += [
                answer_command(item["answer"], page_dir)
                for item in read_work(page_dir, page.events).answers
                if item["input"] in inputs
            ]
    if not turns:
        return None
    return Finding(
        "delivery-repeated",
        values={
            "delivery": payload["id"],
            "turns": sorted(turns, key=str),
            "answers": answers,
        },
    )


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
    item last moved: an opened pickup of its own without a ref names one of `items`,
    the ids the work is written under (`activity.item_ids`), after the newest of its
    delivery with an `answer.ref`, its status changes and the start that set it
    running.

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
                if items.intersection(event.get("refs", {})):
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
    refs: dict[str, dict] | None = None,
    reminder: bool = False,
) -> dict | None:
    """Durably record one delivery transition for everything the delivery carried,
    or (`reminder=True`) a ref-less `opened` reminder of updates the agent owes and due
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
    same events, while a retry of the same transition appends nothing.

    ``refs`` are the `answer.ref`s the pickup's envelope batch gave the inputs it
    owes, each with the claim the batch was captured under (`batch_refs`), which
    the record keeps for the inputs it names, so the page's workflows can name each
    owed input's ref to the owner who can use it (`activity._answer_bindings`). A
    transition that carries no envelope, such as a prompt or Stop hook re-presenting
    updates the agent owes or due own tasks (`reminder=True`), passes none.
    """
    claim = page.claim
    if session is None and claim:
        session = claim["id"]
    if phase == "opened" and turn is None and claim and claim["id"] == session:
        turn = claim["turn"]
    wanted = [event["id"] for event in events]
    pickups = [event for event in page.events if event["kind"] == "pickup"]
    picked = {
        (event_id, event["phase"], event["session"], event["turn"])
        for event in pickups
        for event_id in event["events"]
    }
    # The newest ref recorded for each input under each claim, the one `workflows`
    # binds.
    referenced = {
        (event_id, ref["claim"]): ref["ref"]
        for event in pickups
        for event_id, ref in event.get("refs", {}).items()
    }
    refs = refs or {}

    def usable(event_id: str) -> bool:
        held = referenced.get((event_id, refs[event_id]["claim"]))
        return held is not None and reads_reference(held)

    # A transition already on record is recorded again only to give an input a ref
    # its claim can use, as when a delivery hands the page's owner debt an older
    # pickup, or an earlier owner's, left without one (`unreferenced`), and the
    # prompt has already re-presented it. Otherwise that debt stays deliverable.
    # A reminder is recorded whatever the turn's earlier pickups name: its caller gave
    # it only for items due one since they last moved (`reminded`).
    fresh = list(
        dict.fromkeys(
            event_id
            for event_id in wanted
            if reminder
            or (event_id, phase, session, turn) not in picked
            or (event_id in refs and not usable(event_id))
        )
    )
    if not fresh:
        return None
    carried = {event_id: refs[event_id] for event_id in fresh if event_id in refs}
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
            **({"refs": carried} if carried else {}),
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
    each update the cursor has passed that still owes an answer the owner holds no
    usable `answer.ref` for (`unreferenced`), by the page's fold, `work`, where the
    caller has already folded the page. With any of these go what wakes nobody by itself:
    the render check's advice (`handover_pass`) and what the user has changed
    (`changes_since`).

    A handover the harness's record never showed in the model's context is input
    again once its turn reads ended: Escape while Claude Code still ran a prompt hook
    dropped the prompt, Leaf's context with it, so the update reached no model.

    The second kind is how a page that changed hands reaches its new owner: an
    update the previous owner received but did not answer advanced the cursor, and
    its ref names the previous claim, which `post_reply` refuses. So every transport
    hands it to the new owner as it hands new input, and the pickup records the
    owner's ref, after which it is no longer deliverable.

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
        owed = unreferenced(page, work.answers)
    if not pending and not owed:
        return []
    from leaf.records.event_contracts import write_refusal

    if write_refusal(page.page_dir):
        return []
    # A handover awaiting its ack told the agent of the log before it too.
    told = max([cursor, *(e["seq"] for e in page.events if e["id"] in held)])
    advice = [
        event
        for event in page.events
        if event["seq"] > told and event["kind"] == "render" and not event["attention"]
    ]
    changes = changes_since(page.events, work, told) if work is not None else []
    batch = {event["id"]: event for event in [*changes, *advice, *owed, *pending]}
    return sorted(batch.values(), key=lambda event: event["seq"])


def changes_since(events: list[dict], work: "WorkState", told: int) -> list[dict]:
    """What the user has changed through the widgets of the page and its messages since
    the agent was told of the log through seq `told`, by the page's work `work`: each
    action that sets something now and didn't then, and the undo of each that did.

    So thirty moves of six cards are six events, a change taken back before the agent
    heard of it is none, and an undo that brings back an earlier change the agent never
    heard of carries that change too. An action a revision retired is none, since the
    agent wrote the revision.

    What the user hasn't sent stays out: an action whose verb declares `unsent`, which a
    message about the widget carries (`unsent_at_messages`), and one on a widget that
    last said its question was open, such as a tick before its group's Done, which goes
    once the question is answered. So does an action in a sample, a demonstration
    (`structure.shown_in`)."""
    from leaf.log.events import InForce
    from leaf.source.structure import shown_in

    durable = work.durable
    by_id = {event["id"]: event for event in events}
    undos = {event["undoes"]: event for event in events if event["kind"] == "undo"}

    def standing(through: int) -> dict[tuple, dict]:
        walk, answered = InForce(durable.within), {}
        for event in events:
            if event["seq"] <= through:
                walk.step(event)
                if "answered" in event:
                    acted = by_id[event.get("undoes", event["id"])]
                    answered[acted["widget"]] = event["answered"]
        return {
            coordinate: action
            for coordinate, action in walk.winners().items()
            if answered.get(action["widget"], True)
        }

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


def quoted_input(page_dir: Path, events: list[dict], inputs: list[dict]) -> str:
    """The user's own words and picks among `inputs`, quoted for the line that wakes
    their session, or "" where they hold none. Each quote is the delivery's own fact
    (`event_facts`): the text of the user's message or rewrite, or what the elements
    an action names say (`says`).

    An action is quoted only where it answers its widget's question
    (`meaning.answer`), as a pick does, and so is its undo: the words of the
    elements another action names, such as a card moved between columns, would
    read as a pick of that card's words."""
    from leaf.log.action_words import ActionWords, rewrite

    by_id = {event["id"]: event for event in events}

    def answers(event: dict) -> bool:
        if event["kind"] == "undo":
            event = by_id.get(event["undoes"], {})
        return "answer" in (event.get("meaning") or {})

    user = [
        event
        for event in inputs
        if event.get("author") == "user" and (event.get("text") or answers(event))
    ]
    if not user:
        return ""
    registry = _registry(page_dir)
    actions = (
        ActionWords.on_disk(page_dir, events, registry)
        if registry is not None
        else None
    )
    # In log order, so a pick, its undo and a second pick read in the order the
    # user made them; consecutive inputs of one verb share a clause.
    clauses: list[tuple[str, list[str]]] = []
    for event in user:
        if text := event.get("text") or rewrite(event):
            verb, words = "wrote", [text]
        elif actions is not None and (says := actions.says(event)):
            verb = "took back" if event["kind"] == "undo" else "chose"
            words = list(says.values())
        else:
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
    """Select what can wake a hook without changing its immutable delivery batch, by
    the page's work, `work`, that `deliverable` read the batch by
    (`presence.read_work`).

    A settled thread input has already had its meaning answered, even when its
    delivery was never received. Unsettled inputs read their existing canonical
    workflow. A completed ack advances the cursor, so handed input is absent
    from this unreceived batch, except an update still owed an answer whose owner
    holds no usable `answer.ref`, as on a page that changed hands, which
    `deliverable` hands over again (`unreferenced`). An opened pickup without the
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
        entered, refs = set(), {}
        for batch in shown:
            if batch["page"] == str(page_dir):
                entered.update(event["id"] for event in batch["events"])
                refs.update(batch_refs(batch))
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
                    refs=refs,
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


def unreferenced(page: PageTransaction, answers: list[dict]) -> list[dict]:
    """The updates the page's cursor has passed that still owe an answer its owner
    holds no usable `answer.ref` for, of the page's fold's `answers`: received
    under another session's claim before the page changed hands, received while they
    owed nothing, or referenced by a delivery this Leaf cannot read
    (`reads_reference`)."""
    by_id = {event["id"]: event for event in page.events}
    cursor = page.cursor
    return [
        by_id[item["input"]]
        for item in answers
        if item["seq"] <= cursor
        and ("ref" not in item["answer"] or not reads_reference(item["answer"]["ref"]))
    ]


class DeliveryRefused(Refused):
    """Captured input no longer belongs to this receiver or page log, or sits on a
    page whose log this Leaf may not write."""


class PartlyReceived(DeliveryRefused):
    """Some of a delivery's pages refused it, and the others (`pages`) recorded that the
    agent has their input, so whoever was to show it still does."""

    def __init__(self, refusal: str, pages: list[Path]):
        super().__init__(refusal)
        self.pages = pages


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
    restart's new generation and its claim, and an old envelope can be confirmed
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
    payload: dict, session_id: str | None, *, unseen: bool = False
) -> list[Path]:
    """Confirm one complete delivery and record its entry into `session_id`'s turn.
    `unseen` says that no hook records that session's turns, so the closed turn its
    record holds isn't the one confirming.

    Each page uses its own transaction. An interrupted multi-page ack can be
    retried against the same immutable bounds; no ack transfers ownership.
    Each ack observes the current session turn under page→session locks;
    concurrent acks never nest transactions across pages. A page that refuses its
    batch, as one another session has taken, keeps none of the others from being
    recorded, and its refusal is raised once they are, as `PartlyReceived` where some
    were.
    """
    pages = []
    refusal: Exception | None = None
    for batch in payload["batches"]:
        try:
            pages.append(receive_one(batch, session_id, unseen=unseen))
        except (FileNotFoundError, DeliveryRefused) as error:
            refusal = refusal or error
    if refusal is not None:
        raise PartlyReceived(str(refusal), pages) if pages else refusal
    return pages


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
            receive_one(
                batch,
                session_id,
                deadline=deadline,
                expected=expected,
                confirm=confirm,
            )
        except (FileNotFoundError, Refused, TimeoutError):
            continue
        recorded.append(batch)
    return recorded


def receive_one(
    batch: dict,
    session_id: str | None,
    *,
    deadline: float | None = None,
    expected: dict | None = None,
    confirm: bool = True,
    unseen: bool = False,
) -> Path:
    """Confirm one consumer-read batch under its current page ownership, into the
    session lifecycle `expected` where the caller names one; `confirm` as
    `receive_batch` takes it, and `unseen` as `receive` does."""
    page_dir = Path(batch["page"])
    with (
        PageTransaction(page_dir, deadline=deadline) as page,
        receive_batch(
            page,
            batch,
            session_id=session_id,
            confirm=confirm,
        ) as events,
    ):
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
        record_pickup(
            page, events, session=session_id, turn=turn, refs=batch_refs(batch)
        )
    return page_dir
