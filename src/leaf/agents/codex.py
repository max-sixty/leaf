"""Leaf's side of one Codex task: the delivery records every transport shares, and
the start of a delivery's turn on an App Server the caller drives.

A delivery carries a batch of the user's updates to the task. Its content is an
immutable envelope (`delivery.freeze_delivery`, read with `leaf delivery read <id>`).
Its progress is one mutable record per delivery under the state home, whose class
says how far it has got: `Collecting` while `append_batch` adds events, `Offering`
once `offer_delivery` freezes the envelope for an idle transport,
`HookOffer` when the envelope went to a hook's running turn, `StartingOffer` while
a desktop start the app may have run waits for the chat's transcript to settle it,
then `Accepted` (the queue took it), `Opened` (a known turn took it) or `Abandoned`
(a start nothing confirmed, which each page is told of). Every transport shares the
record, writing it under the session's delivery lock: Codex's tool and Stop hooks,
the `codex queue` command the adapter runs (`codex_adapter.py`), the desktop app's
router (`codex_desktop.py`), and the website's App Server turns
(`worker/leaf_website`). A record is offered once, accepted once
(`accept_codex_delivery`), and acked on each page (`finish_codex_batch`).

`append_batch` adds only events no live record holds, offered or not, and events
that arrive after a record freezes go into the next delivery. Page acks are
idempotent, and `recover_codex_acks` repeats a batch's page writes before marking
it done, because the page cursor alone can't show the pickup was written. A record
with no pending acks moves under `history/`, where `leaf delivery read` still
finds its envelope. A batch whose page is gone, or whose events no longer match the
page, is retired without writing (`delivery.receive_batch`).

While Codex's tool hook can reach the running turn, `offer_hook_delivery` reserves
the turn in a `HookOffer` and returns the `PreparedDelivery` for `hook_transport`
to format inline or by pointer against the whole hook output's size budget.
`leaf delivery read` (on a pointer) or `leaf delivery ack` in that turn accepts it
(`confirm_codex_pointer`). A hook never re-offers input or takes one another
transport holds. Stop offers the input into the turn it continues, even a resumed
turn that ran no tool, since a queued turn would open on a pointer Codex shows as
the user's own message. Once Stop or Interrupt closes the turn, or the turn no
longer reads as running, the adapter's `offer_queued_delivery` hands the pending
input, or the unread pointer, to `codex queue`, retrying the same pointer while the
session owns a page. Every delivery asks the agent to reply with `leaf thread reply`.

When a session loses its last page, its `Collecting` or `Offering` record waits until
the same session claims a page again. The adapter finishes an accepted record's
remaining acks before it checks ownership and exits. Each website start retires
every unaccepted record, keeping its envelope, and captures the page's input afresh
(`prepare_codex_delivery`), and a website failure answer that settles a move retires the
unaccepted record holding it (`abandon_codex_delivery`).

A website or desktop delivery enters its turn as a `leaf_delivery` tool output
(`app_server_turn_start_params`), so it adds no user message to the task's transcript.
`start_app_server_delivery` sends `turn/start` with the delivery id as
`clientUserMessageId`, and raises `AppServerDeliveryUncertain` when a failed start may
have left a turn running. The task's transcript records the tool output, so
`transcript_delivery_turn` finds the turn such a start entered.

Codex's hooks import this module between steps and before Stop
(`offer_hook_delivery`), so `thread`, which brings the page model and its validators,
is imported inside the functions that need it.
"""

import json
import os
import time
from dataclasses import asdict, dataclass, field, fields, replace
from pathlib import Path
from typing import TYPE_CHECKING, ClassVar

from leaf.agents.app_server import AppServerRequestRejected
from leaf.agents.codex_state import (
    delivery_dir,
    delivery_lock_path,
)
from leaf.agents.delivery import (
    DELIVERY,
    DeliveryIdConflict,
    DeliveryRefused,
    batch_data,
    batch_refs,
    confirmed_envelope,
    deliverable,
    freeze_delivery,
    inline_context,
    inline_delivery,
    new_delivery_id,
    read_delivery,
    receive,
    receive_batch,
    record_pickup,
    stored_delivery,
    validate_delivery_id,
)
from leaf.base.codex_transcript import reverse_transcript_lines
from leaf.base.harnesses.base import Harness
from leaf.base.leases import serving_locked
from leaf.base.refusals import PageUnreadable, reading_page
from leaf.base.sessions import renew_turn, session_record, start_session_turn, turn_open
from leaf.base.state import (
    Record,
    aware_instant,
    flocked,
    retire_if_gone,
    sessions_home,
)
from leaf.records.transaction import (
    ClaimTransition,
    PageTransaction,
    held_pages,
    requires_agent_attention,
    restore_page_claim,
)

if TYPE_CHECKING:
    from leaf.records.work_state import WorkState


class AppServerDeliveryUncertain(RuntimeError):
    """A delivery may have started, but its acknowledgement was lost."""


def app_server_turn_start_params(thread_id: str, payload: dict) -> dict:
    """Build the one App Server request shape for a Leaf delivery turn."""
    return {
        "threadId": thread_id,
        "clientUserMessageId": payload["id"],
        "input": [],
        "toolOutput": {
            "name": "leaf_delivery",
            "output": inline_context(confirmed_envelope(payload)),
        },
        "turnTrigger": "leaf",
    }


def start_app_server_delivery(send, thread_id: str, payload: dict) -> dict:
    """Start one delivery's turn on an idle thread, and return the admitted
    lifecycle publication, whose turn names the provider id.

    `send(method, params)` is the client's request on its own connection, under
    its own request ids. The task thread id is the Leaf session id. Immediately
    before the request, this boundary captures its epoch; the returned identity
    is adopted only against that epoch or its own synchronous provider prompt.

    A definitive refusal (`AppServerRequestRejected`) means no turn exists. A
    request that went out with no answer, or an answer without a turn, raises
    `AppServerDeliveryUncertain`: a turn carrying this delivery may be running,
    and the client decides what that means for the turn it may have made.
    """
    try:
        expected = session_record(thread_id)
        started = send("turn/start", app_server_turn_start_params(thread_id, payload))
    except AppServerRequestRejected:
        raise
    # An interrupt mid-request passes through unwrapped, so it ends the process
    # rather than reading as a start to retry.
    except Exception as error:
        raise AppServerDeliveryUncertain(
            f"the Codex App Server turn was not acknowledged: {error}"
        ) from error
    turn_id = (started.get("turn") or {}).get("id")
    if not turn_id:
        raise AppServerDeliveryUncertain("Codex App Server returned no turn id")
    admitted = start_session_turn(thread_id, turn_id, expected)
    if admitted is None:
        raise AppServerDeliveryUncertain(
            "a newer session epoch superseded the provider start"
        )
    return admitted


def transcript_delivery_turn(path: Path, delivery_id: str, since: float) -> str | None:
    """The turn whose input carried delivery `delivery_id` as a `leaf_delivery` tool
    output in the native Codex transcript at `path`, or None where none did.

    The transcript records each item as it completes, `{"type": "event_msg",
    "payload": {"type": "item_completed", "turn_id", "item"}}`. A tool output's item
    holds App Server's `functionCallOutput` fields (`id`, `name`, `output`) under the
    type `FunctionCallOutput`, with `output` the string the start sent. This reads
    back from the end and stops at the first record stamped before `since`, the time
    the delivery was captured. Codex writes records in timestamp order, so no record
    before that one can hold the delivery. `notes/codex-integration.md`, "Delivery
    without user messages", holds a record the app's bundled Codex wrote and how to
    capture another.
    """
    try:
        stream = path.open("rb")
    except FileNotFoundError:
        return None
    with stream:
        size = os.fstat(stream.fileno()).st_size
        for _, line in reverse_transcript_lines(stream, size):
            record = json.loads(line)
            if not isinstance(record, dict):
                continue
            written = record.get("timestamp")
            instant = aware_instant(written) if isinstance(written, str) else None
            if instant is not None and instant.timestamp() < since:
                return None
            payload = record.get("payload")
            if (
                record.get("type") == "event_msg"
                and isinstance(payload, dict)
                and payload.get("type") == "item_completed"
                and isinstance(item := payload.get("item"), dict)
                and item.get("type") == "FunctionCallOutput"
                and _tool_output_delivery_id(item) == delivery_id
                and isinstance(turn := payload.get("turn_id"), str)
            ):
                return turn
    return None


def _tool_output_delivery_id(item: dict) -> str | None:
    """The id of the Leaf delivery a `leaf_delivery` tool output item carries."""
    if item.get("name") != "leaf_delivery" or not isinstance(item.get("output"), str):
        return None
    inline = inline_delivery(item["output"])
    if inline is None:
        return None
    payload, _ = inline
    if (
        not isinstance(payload, dict)
        or payload.get("format") != DELIVERY.format
        or not isinstance(payload.get("id"), str)
    ):
        return None
    try:
        return validate_delivery_id(payload["id"])
    except ValueError:
        return None


def record_path(session_id: str, delivery_id: str) -> Path:
    validate_delivery_id(delivery_id)
    return delivery_dir(session_id) / f"{delivery_id}.json"


@dataclass(frozen=True)
class DeliveryRecord:
    """Task-owned capture. A transition replaces the record under its task lock.

    Offering states carry immutable input references. Only accepted outcomes carry
    pending page acks; archiving is the empty-acks outcome. The turn's own
    lifetime is the session record's, independent of the delivery's ack.
    """

    created_at: float
    batches: tuple[dict, ...]
    state: ClassVar[str]


@dataclass(frozen=True)
class Collecting(DeliveryRecord):
    state: ClassVar[str] = "collecting"


@dataclass(frozen=True)
class Offering(DeliveryRecord):
    state: ClassVar[str] = "offering"


@dataclass(frozen=True)
class HookOffer(Offering):
    turn: str
    state: ClassVar[str] = "hook"


@dataclass(frozen=True)
class StartingOffer(Offering):
    state: ClassVar[str] = "starting"


@dataclass(frozen=True)
class AckOutcome(DeliveryRecord):
    pending: tuple[int, ...]


@dataclass(frozen=True)
class Accepted(AckOutcome):
    state: ClassVar[str] = "queued"


@dataclass(frozen=True)
class Opened(Accepted):
    turn: str
    state: ClassVar[str] = "opened"


@dataclass(frozen=True)
class Abandoned(AckOutcome):
    state: ClassVar[str] = "abandoned"


RECORD_VARIANTS = {
    variant.state: variant
    for variant in (
        Collecting,
        Offering,
        HookOffer,
        StartingOffer,
        Accepted,
        Opened,
        Abandoned,
    )
}
_STRING = {"type": "string"}
_ANSWER_FIELDS = {"reply": ("parent", "responds"), "status": ("action",)}
_ANSWER = {
    "type": "object",
    "properties": {"kind": {"enum": list(_ANSWER_FIELDS)}},
    "required": ["kind"],
    "allOf": [
        {
            "if": {"properties": {"kind": {"const": kind}}},
            "then": {
                "properties": dict.fromkeys(names, _STRING),
                "required": list(names),
            },
        }
        for kind, names in _ANSWER_FIELDS.items()
    ],
}
# A collecting record holds the captured events themselves; every other state
# holds references into its immutable payload.
_COLLECTED_BATCH = {
    "properties": {
        "through_seq": {"type": "integer"},
        "threads": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": _STRING, "title": {"type": ["string", "null"]}},
                "required": ["id", "title"],
            },
        },
        "events": {
            "items": {
                "properties": {
                    "kind": _STRING,
                    "threads": {"type": "array", "items": _STRING},
                    "answer": _ANSWER,
                },
                "required": ["kind", "threads"],
            }
        },
    },
    "required": ["through_seq", "threads"],
}
_BATCH = {
    "type": "object",
    "properties": {
        "page": {"description": "The page directory.", **_STRING},
        "session": _STRING,
        "events": {
            "description": "The captured events, by id and `seq`.",
            "type": "array",
            "minItems": 1,
            "items": {
                "type": "object",
                "properties": {"id": _STRING, "seq": {"type": "integer"}},
                "required": ["id", "seq"],
            },
        },
    },
    "required": ["page", "session", "events"],
}


def _when_variant(holds, then: dict) -> dict:
    """Apply `then` to the records of every variant `holds` is true of."""
    states = [state for state, variant in RECORD_VARIANTS.items() if holds(variant)]
    return {"if": {"properties": {"state": {"enum": states}}}, "then": then}


RECORD_SCHEMA = {
    "description": "One delivery a Codex task is handing to its agent "
    "(`DeliveryRecord`), in the state home's `sessions/<digest>.deliveries/<id>.json` "
    "and, once nothing is owed on it, that directory's `history/`. A record at "
    "another format is ignored, and the events its page has not acknowledged are "
    "captured afresh.",
    "type": "object",
    "properties": {
        "state": {
            "description": "How far the handoff has gone (`RECORD_VARIANTS`).",
            "enum": list(RECORD_VARIANTS),
        },
        "created_at": {
            "description": "When it was captured, in seconds since the epoch.",
            "type": "number",
        },
        "batches": {
            "description": "One per page.",
            "type": "array",
            "minItems": 1,
            "items": _BATCH,
        },
    },
    "required": ["state", "created_at", "batches"],
    "allOf": [
        _when_variant(
            lambda variant: variant is Collecting,
            {"properties": {"batches": {"items": _COLLECTED_BATCH}}},
        ),
        _when_variant(
            lambda variant: issubclass(variant, AckOutcome),
            {
                "properties": {
                    "pending": {
                        "description": "The indexes into `batches` whose page "
                        "acks are still to be written.",
                        "type": "array",
                        "items": {"type": "integer", "minimum": 0},
                    }
                },
                "required": ["pending"],
            },
        ),
        _when_variant(
            lambda variant: "turn" in {item.name for item in fields(variant)},
            {
                "properties": {
                    "turn": {
                        "description": "The Codex turn that carries the delivery: "
                        "the one its hook ran in, or the one its App Server "
                        "delivery entered.",
                        "type": "string",
                        "minLength": 1,
                    }
                },
                "required": ["turn"],
            },
        ),
    ],
}
RECORD = Record("codex-delivery", RECORD_SCHEMA, since=77)


def read_record(path: Path) -> DeliveryRecord | None:
    """Decode one task record, live or archived, or None where this Leaf reads
    none, as for one in a state this Leaf does not know, or an offered record
    whose delivery this Leaf does not read. Only its pages being gone authorizes
    deleting a record (`state.retire_if_gone`)."""
    record = RECORD.read(path)
    if record is None:
        return None
    variant = RECORD_VARIANTS.get(record["state"])
    if variant is None:
        return None
    if variant is not Collecting and stored_delivery(path.stem) is None:
        return None
    values = {item.name: record[item.name] for item in fields(variant)}
    values["batches"] = tuple(values["batches"])
    if issubclass(variant, AckOutcome):
        values["pending"] = tuple(values["pending"])
    return variant(**values)


def archive_record(path: Path, record: DeliveryRecord) -> bool:
    """Move completed delivery records out of the adapter's hot scan.

    `history/` is read one delivery at a time, so this, its one writer, is also
    where a readable archived record whose pages are all gone is removed."""
    if not isinstance(record, AckOutcome) or record.pending:
        return False
    history = path.parent / "history"
    history.mkdir(parents=True, exist_ok=True)
    for archived in RECORD.glob(history):
        retire_if_gone(RECORD, archived)
    RECORD.file(path).replace(RECORD.file(history / path.name))
    return True


def write_record(path: Path, record: DeliveryRecord) -> None:
    """Store one delivery record, retiring it once nothing is owed on it."""
    RECORD.write(path, {"state": record.state, **asdict(record)})
    archive_record(path, record)


def retire_gone_task_records() -> None:
    """Remove every Codex task's delivery record whose pages are all gone, from
    every task on this machine, each task directory that leaves empty, and the
    session's `.delivery.lock` once no other file of that session remains.

    A task reads its own records, so a task that has ended leaves them unread and
    nothing else would find its pages gone. An adapter retiring is the reading that
    does: it enumerates every task's records, each under that task's lock, taken one
    at a time and never inside another task's, so two retiring adapters cannot wait
    on each other. A record whose page still stands stays, archived ones included,
    since a late acknowledgement of its pointer still reads it (`read_task_delivery`)."""
    for directory in sessions_home().glob("*.deliveries"):
        lock = directory.with_suffix(".delivery.lock")
        with flocked(lock):
            history = directory / "history"
            for path in (*RECORD.glob(directory), *RECORD.glob(history)):
                retire_if_gone(RECORD, path)
            for emptied in (history, directory):
                if emptied.is_dir() and not any(emptied.iterdir()):
                    emptied.rmdir()
            if not directory.is_dir() and not any(
                other != lock
                for other in sessions_home().glob(f"{directory.stem}[.@]*")
            ):
                lock.unlink(missing_ok=True)


def delivery_records(session_id: str) -> list[tuple[Path, DeliveryRecord]]:
    """Every current delivery record one task holds, oldest first, removing each
    whose pages are all gone (`state.retire_if_gone`). Every caller holds the
    task's delivery lock."""
    directory = delivery_dir(session_id)
    if not directory.is_dir():
        return []
    records = []
    for path in RECORD.glob(directory):
        if retire_if_gone(RECORD, path):
            continue
        record = read_record(path)
        if record is None:
            continue
        if archive_record(path, record):
            continue
        records.append((path, record))
    return sorted(records, key=lambda item: (item[1].created_at, item[0].name))


def _collecting_record(session_id: str) -> tuple[Path, Collecting] | None:
    """The one record still collecting events for this task, if it has one."""
    current = [
        (path, record)
        for path, record in delivery_records(session_id)
        if isinstance(record, Collecting)
    ]
    if len(current) > 1:
        raise RuntimeError(
            f"Codex task {session_id} has multiple collecting Leaf deliveries"
        )
    return current[0] if current else None


@dataclass(frozen=True)
class PreparedDelivery:
    """One immutable delivery and its claim transition for rollback."""

    payload: dict
    claim_transition: ClaimTransition | None = field(
        default=None, compare=False, repr=False
    )


def _readdress_record(path: Path) -> Path:
    """Give a collecting record a fresh identity where its id's envelope already
    holds other input."""
    replacement = path.with_name(f"{new_delivery_id()}.json")
    RECORD.file(path).replace(RECORD.file(replacement))
    return replacement


def offer_delivery(
    path: Path,
    record: Collecting | Offering,
    hook_turn: str | None = None,
) -> PreparedDelivery:
    """Freeze the delivery and reserve its offer to the hook turn `hook_turn`, or to
    the idle transport when that is None. Existing frozen input never changes, and
    a desktop start that may have run stays reserved until its chat's transcript
    settles it (`codex_desktop.settle_desktop_start`)."""
    if isinstance(record, StartingOffer):
        raise AppServerDeliveryUncertain("the delivery's desktop start is unsettled")
    if isinstance(record, Offering):
        payload = read_delivery(path.stem)
        offered = record
    else:
        while True:
            try:
                payload = freeze_delivery(
                    record.batches,
                    delivery_id=path.stem,
                    created_at=record.created_at,
                )
                break
            except DeliveryIdConflict:
                path = _readdress_record(path)
        if hook_turn is None:
            from leaf.agents.thread_titles import start_title_inference

            for batch in payload["batches"]:
                untitled = [
                    digest["id"]
                    for digest in batch["threads"]
                    if digest["title"] is None and digest["resolved"] is None
                ]
                if untitled:
                    start_title_inference(Path(batch["page"]), untitled)
        batches = tuple(
            {
                "page": batch["page"],
                "session": batch["session"],
                "events": [
                    {"seq": event["seq"], "id": event["id"]}
                    for event in batch["events"]
                ],
            }
            for batch in record.batches
        )
        offered = Offering(record.created_at, batches)
    offered = (
        HookOffer(offered.created_at, offered.batches, hook_turn)
        if hook_turn is not None
        else Offering(offered.created_at, offered.batches)
    )
    if offered != record:
        write_record(path, offered)
    return PreparedDelivery(payload)


def begin_delivery_start(session_id: str, delivery_id: str) -> bool:
    """Reserve a desktop start once, after its caller found the chat's owner."""
    path = record_path(session_id, delivery_id)
    with flocked(delivery_lock_path(session_id)):
        record = read_record(path)
        if isinstance(record, StartingOffer):
            raise AppServerDeliveryUncertain(
                "the delivery's desktop start is unsettled"
            )
        if not isinstance(record, Offering):
            return False
        write_record(path, StartingOffer(record.created_at, record.batches))
    return True


def release_delivery_start(session_id: str, delivery_id: str) -> None:
    """A definitive refusal makes only its reserved start offerable again."""
    path = record_path(session_id, delivery_id)
    with flocked(delivery_lock_path(session_id)):
        record = read_record(path)
        if isinstance(record, StartingOffer):
            write_record(path, Offering(record.created_at, record.batches))


def append_batch(
    session_id: str,
    page_dir: Path,
    transaction: PageTransaction,
    batch: list[dict],
    *,
    work: "WorkState | None" = None,
) -> tuple[Path, int, dict] | None:
    """Append fresh events to the task's one collecting record, by the page's
    work (`presence.read_work`), `work` where the caller has already read it."""
    current = _collecting_record(session_id)
    if current is None:
        path = record_path(session_id, new_delivery_id())
        path.parent.mkdir(parents=True, exist_ok=True)
        record = Collecting(time.time(), ())
    else:
        path, record = current

    delivered = {
        (entry["page"], event["seq"], event["id"])
        for _, held in delivery_records(session_id)
        for entry in held.batches
        for event in entry["events"]
    }
    fresh = [
        event
        for event in batch
        if (str(page_dir), event["seq"], event["id"]) not in delivered
    ]
    # What rides along with input starts no delivery of its own (`delivery.deliverable`).
    if not any(requires_agent_attention(event) for event in fresh):
        return None

    data = batch_data(page_dir, transaction, fresh, work=work)
    entry = {
        **data,
        "session": session_id,
    }
    record = replace(record, batches=(*record.batches, entry))
    write_record(path, record)
    return path, len(record.batches) - 1, entry


def offer_hook_delivery(
    session_id: str, expected: dict | None, *, received: bool = True
) -> tuple[PreparedDelivery | None, dict | None]:
    """Reserve a frozen delivery for the open hook turn without an ack and return
    it for `hook_transport` to format alongside any reminders or renewals.
    `received` is `delivery.deliverable`'s: the tool hook leaves it false, and folds a
    page only where its log shows new input.

    The agent's `delivery read` (for a pointer) or `delivery ack` confirms complete
    input in its turn. If the hook output arrives after the turn ends, the adapter
    queues the same frozen pointer instead. An offering already owned by another
    transport is left alone.

    The caller's exact lifecycle owns every renewal and reservation. Return the
    supplied lifecycle or this operation's last renewal, even without input,
    so the caller cannot adopt a prompt that arrives during or after the offer.
    """
    lock = delivery_lock_path(session_id)
    if not turn_open(expected):
        return None, expected
    for page_dir in held_pages(session_id):
        try:
            with reading_page(), PageTransaction(page_dir) as page:
                if page.active_claim is None or page.active_claim["id"] != session_id:
                    continue
                with flocked(lock):
                    if session_record(session_id) != expected:
                        return None, expected
                    expected = renew_turn(expected)
                    if received or deliverable(page, received=False):
                        from leaf.agents.presence import read_work

                        work = read_work(page_dir, page.events)
                        if batch := deliverable(page, work, received=received):
                            append_batch(session_id, page_dir, page, batch, work=work)
        except (FileNotFoundError, PageUnreadable):
            # A page this Leaf can't read is the hooks' to name (`hook_transport`).
            continue
    with flocked(lock):
        records = delivery_records(session_id)
        if session_record(session_id) != expected:
            return None, expected
        if any(not isinstance(record, Collecting) for _, record in records):
            return None, expected
        pending = next(
            (
                (path, record)
                for path, record in records
                if isinstance(record, Collecting)
            ),
            None,
        )
        if pending is None:
            return None, expected
        path, record = pending
        return offer_delivery(path, record, expected["turn"]), expected


def finish_codex_batch(
    path: Path, batch_index: int, batch: dict, outcome: Accepted
) -> dict | None:
    """Ack and retire one accepted batch without opening a session turn.

    Page validation, pickup and cursor writes share delivery.receive_batch.
    The durable accepted record survives interruption before its ack mark;
    recovery retries this same operation. A gone or transferred page retires its
    batch without advancing a successor's cursor or proving provider binding.
    No page transaction is taken while holding the delivery lock.
    """
    received = None
    try:
        with (
            PageTransaction(Path(batch["page"])) as page,
            receive_batch(page, batch, session_id=batch["session"]) as events,
        ):
            record_pickup(
                page,
                events,
                phase="opened" if isinstance(outcome, Opened) else "queued",
                session=batch["session"],
                turn=outcome.turn if isinstance(outcome, Opened) else None,
                # The record keeps only the batch's identities; the envelope its
                # name addresses holds the refs.
                refs=batch_refs(read_delivery(path.stem)["batches"][batch_index]),
            )
            received = {
                "page": Path(batch["page"]),
                "events": tuple(event["id"] for event in batch["events"]),
            }
    except (FileNotFoundError, DeliveryRefused):
        pass
    with flocked(delivery_lock_path(batch["session"])):
        _ack_completed(path, batch_index)
    return received


def _ack_completed(path: Path, index: int) -> None:
    """Commit progress after idempotent page effects, with the task lock held."""
    record = read_record(path)
    if isinstance(record, AckOutcome) and index in record.pending:
        write_record(
            path,
            replace(record, pending=tuple(i for i in record.pending if i != index)),
        )


def recover_codex_acks(session_id: str) -> bool:
    """Retry the oldest outstanding page batch from its durable outcome.

    Page effects are idempotent, so a crash after pickup, cursor commit, progress
    commit or archive requires no cursor inference and cannot queue a new delivery.
    """
    with flocked(delivery_lock_path(session_id)):
        pending = min(
            (
                (path, index, record)
                for path, record in delivery_records(session_id)
                if isinstance(record, AckOutcome)
                for index in record.pending
            ),
            key=lambda item: (
                item[2].batches[item[1]]["page"],
                min(event["seq"] for event in item[2].batches[item[1]]["events"]),
            ),
            default=None,
        )
    if pending is None:
        return False
    path, index, record = pending
    batch = record.batches[index]
    if isinstance(record, Abandoned):
        finish_abandoned_batch(path, index, batch)
    else:
        assert isinstance(record, Accepted)
        finish_codex_batch(path, index, batch, record)
    return True


UNCONFIRMED_DELIVERY = "delivery_unconfirmed"
UNCONFIRMED_TEXT = (
    "Leaf could not confirm this delivery and will not retry it automatically. "
    "Send it again if I still need an answer."
)


def abandon_uncertain_delivery(session_id: str, payload: dict) -> None:
    """Retire an offer whose start nothing confirmed, telling each page so.

    The abandoned record is durable before page failure answers, so recovery
    finishes an interrupted abandonment. Archiving retains correlation for late
    provider evidence, and complete page acks prevent recapturing the attempt.
    """
    path = record_path(session_id, payload["id"])
    with flocked(delivery_lock_path(session_id)):
        record = read_record(path)
        if isinstance(record, Offering):
            record = Abandoned(
                record.created_at, record.batches, tuple(range(len(record.batches)))
            )
            write_record(path, record)
        if not isinstance(record, Abandoned):
            return
    for index in record.pending:
        finish_abandoned_batch(path, index, record.batches[index])


def finish_abandoned_batch(path: Path, batch_index: int, batch: dict) -> None:
    """Write honest failure answers and retire this batch under current ownership."""
    from leaf.agents.thread import fail_answer

    page_dir = Path(batch["page"])
    session_id = batch["session"]
    try:
        # The durable abandoned record is this consumer's outcome. Validate its
        # exact captured page input before writing any failure to that page.
        with (
            PageTransaction(page_dir) as page,
            receive_batch(page, batch, session_id=session_id) as events,
        ):
            captured = list(events)
        for event in captured:
            fail_answer(
                page_dir,
                event["id"],
                UNCONFIRMED_DELIVERY,
                UNCONFIRMED_TEXT,
                attempt=f"unconfirmed-{path.stem}-{event['id']}",
                identity={"session": session_id},
                claimed_session=session_id,
            )
        # The failed pickup names every input the ack passes, as every ack's
        # pickup does, so input the cursor passed that no pickup names is input a
        # holder kept from the main thread (`delivery.deliverable`). On an input the
        # failure answer settled it changes nothing: only an action still owed reads
        # a failed pickup (`workflows`).
        with (
            PageTransaction(page_dir) as page,
            receive_batch(page, batch, session_id=session_id) as events,
        ):
            record_pickup(
                page,
                list(events),
                phase="failed",
                session=session_id,
                failure=UNCONFIRMED_DELIVERY,
            )
    except (FileNotFoundError, DeliveryRefused):
        pass
    with flocked(delivery_lock_path(session_id)):
        _ack_completed(path, batch_index)


def delivery_owed_updates(payload: dict) -> list[dict]:
    """Every update in one delivery that was owed an answer when it was captured,
    whatever answer it takes."""
    return [
        {"page": batch["page"], "responds": event["id"]}
        for batch in payload["batches"]
        for event in batch["events"]
        if "answer" in event
    ]


def read_task_delivery(session_id: str, delivery_id: str) -> DeliveryRecord | None:
    """Read one task-owned delivery variant, live or archived, under its lock."""
    path = record_path(session_id, delivery_id)
    with flocked(delivery_lock_path(session_id)):
        record = read_record(path)
        if record is None:
            record = read_record(path.parent / "history" / path.name)
    return record


def prepare_codex_delivery(page_dir: Path, harness: Harness) -> PreparedDelivery:
    """Claim PAGE and capture the input an embedded task's turn starts with.

    Each start captures the page's deliverable input afresh, in log order, and
    retires every record that no turn accepted, such as an offer a hook made into an
    earlier turn. What such a record asked may no longer hold: the agent can answer
    an update a hook offered without acknowledging the offer, and the host starts
    App Server again when it dies, which leaves the claim's owner gone.
    Retiring a record moves no cursor, so the fresh capture finds its events again,
    unread or read and still owed, each asked for an answer only while the page
    still owes one. The website starts a turn
    only on a thread that runs none, so no turn is left to accept a retired record.

    A held record observes ownership; it never reacquires the page. Where the page
    has passed to another session, the records go and the start refuses, and the
    page's next owner captures the same input afresh. The claim is taken under the
    page's serving lock, as every claim is (`PageTransaction.publishing_claim`).
    """
    session_id = harness.session
    transition = None
    try:
        with serving_locked(page_dir), PageTransaction(page_dir) as page:
            lock = delivery_lock_path(session_id)
            with flocked(lock):
                held = [
                    path
                    for path, record in delivery_records(session_id)
                    if isinstance(record, (Collecting, Offering))
                ]
                for path in held:
                    RECORD.remove(path)
                if held and page.claim_of(session_id) is None:
                    # Its page never received it.
                    raise DeliveryRefused(
                        "the pending delivery no longer owns its page"
                    )
            transition = page.take_claim(harness)
            batch = deliverable(page)
            with flocked(lock):
                if not batch:
                    raise RuntimeError("the page has no Leaf input to deliver")
                captured = append_batch(
                    session_id,
                    page_dir,
                    page,
                    batch,
                )
                if captured is None:
                    raise RuntimeError("the page input is already in a Codex delivery")
                path, _, _ = captured
                record = read_record(path)
                assert isinstance(record, (Collecting, Offering))
                offered = offer_delivery(path, record)
                return replace(offered, claim_transition=transition)
    except BaseException:
        restore_page_claim(page_dir, transition)
        raise


def accept_codex_delivery(
    session_id: str,
    delivery_id: str,
    turn: str | None,
    *,
    hook_observation: dict | None = None,
) -> list[dict]:
    """Accept one exact delivery before completing its recoverable page acks.

    A turn id proves entry into that provider turn; None proves durable queue
    acceptance. A hook pointer's confirmation also supplies the observation that must
    still stand under the delivery lock. All transports commit accepted state first,
    then ack each batch through finish_codex_batch, which recovery also uses.

    A retry finishes only outstanding acks, preserving its original acceptance
    evidence. Acceptance opens no turn: an App Server client observes that
    separately.
    Return successfully completed page/event addresses for binding verification.
    """
    path = record_path(session_id, delivery_id)
    with flocked(delivery_lock_path(session_id)):
        record = read_record(path)
        if not isinstance(record, (Offering, Accepted)):
            return []
        if hook_observation is not None and (
            session_record(session_id) != hook_observation
            or not turn_open(hook_observation, turn)
            or not isinstance(record, (HookOffer, Opened))
            or record.turn != turn
        ):
            return []
        if isinstance(record, Offering):
            pending = tuple(range(len(record.batches)))
            record = (
                Opened(record.created_at, record.batches, pending, turn)
                if turn is not None
                else Accepted(record.created_at, record.batches, pending)
            )
            write_record(path, record)
    accepted = []
    for index in record.pending:
        received = finish_codex_batch(path, index, record.batches[index], record)
        if received is not None:
            accepted.append(received)
    return accepted


def confirm_codex_pointer(session_id: str, payload: dict) -> list[Path]:
    """Ack the owning task's complete delivery in its exact turn.

    A hook reservation remains bound to its offered turn. Already queued input
    and recovery reminders have no such reservation; their explicit reader
    confirmation records the current receiver's turn under the page lock. So
    does a queue offer whose acceptance went unrecorded, as when the adapter
    failed after `codex queue` returned: the pointer in this turn proves the
    queue took it, and accepting it here keeps the adapter from queueing it
    again.
    """
    observation = session_record(session_id)
    if not turn_open(observation):
        raise DeliveryRefused("the receiving provider turn has ended")
    record = read_task_delivery(session_id, payload["id"])
    if type(record) is Offering:
        accept_codex_delivery(session_id, payload["id"], None)
        return receive(payload, session_id)
    if record is None or isinstance(record, Accepted):
        return receive(payload, session_id)
    received = accept_codex_delivery(
        session_id, payload["id"], observation["turn"], hook_observation=observation
    )
    if len(received) != len(payload["batches"]):
        raise DeliveryRefused("delivery no longer owns its page or receiving turn")
    return [batch["page"] for batch in received]


def open_app_server_delivery(
    page_dir: Path,
    session_id: str,
    delivery_id: str,
    event_ids: tuple[str, ...],
    turn: str,
) -> None:
    """Record a provider-observed App Server delivery as opened in its turn,
    accepting it when its record is still offering."""
    record = read_task_delivery(session_id, delivery_id)
    accepted = accept_codex_delivery(session_id, delivery_id, turn)
    if isinstance(record, Offering):
        if [
            delivery["events"] for delivery in accepted if delivery["page"] == page_dir
        ] != [event_ids]:
            raise RuntimeError(
                "the recovered App Server turn accepted an unexpected page batch"
            )
        return
    with PageTransaction(page_dir) as page:
        if page.claim_of(session_id) is None:
            raise RuntimeError("the App Server delivery no longer owns its page")
        by_id = {event["id"]: event for event in page.events}
        if any(event_id not in by_id for event_id in event_ids):
            raise RuntimeError("the App Server delivery no longer matches its page")
        record_pickup(
            page,
            [by_id[event_id] for event_id in event_ids],
            phase="opened",
            session=session_id,
            turn=turn,
        )


def abandon_codex_delivery(session_id: str, event_id: str) -> None:
    """Retire the unaccepted record, collecting or offered, that holds a move
    the page has settled since."""
    lock = delivery_lock_path(session_id)
    with flocked(lock):
        matching = [
            path
            for path, record in delivery_records(session_id)
            if isinstance(record, (Collecting, Offering))
            and any(
                event["id"] == event_id
                for batch in record.batches
                for event in batch["events"]
            )
        ]
        if len(matching) > 1:
            raise RuntimeError("the Codex task has duplicate unaccepted deliveries")
        if matching:
            RECORD.remove(matching[0])
