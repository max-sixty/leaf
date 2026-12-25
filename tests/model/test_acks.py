"""Receiving a delivery: the immutable delivery an ack confirms, the cursor it
advances, the wait that follows an acknowledgement, and the pointer a reader
confirms only once it has read it."""

import json
import os
import shlex
import shutil
import subprocess

import pytest
from conftest import LEAF_COMMAND
from interact_support import (
    STATED_TIMEOUT,
    _interaction_prompt_evidence,
    acknowledged_through,
    answer_refs,
    append_carried_log_record,
    claim_page,
    delivery_through,
    freeze_events,
    heard_next,
    held_selection,
    leaf,
    owed_answers,
    page_state,
    printed,
    record_claim,
    said,
    serving,
    spawn_probe,
    wait_for,
    yaml_document,
)

from leaf.agents import codex as codex_model
from leaf.agents import delivery as delivery_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.harnesses import base as harness_base_model
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.records import tasks as tasks_model
from leaf.records import transaction as transaction_model


def test_an_ack_uses_an_immutable_delivery_and_advances_monotonically(page_dir):
    claim_page(page_dir)
    first = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "first"}
    )
    older = freeze_events(page_dir, [first])
    second = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "second"}
    )
    newer = freeze_events(page_dir, [first, second])
    missing = leaf("delivery", "ack", "0000000000000000")
    assert missing.exit_code == 1
    assert "unknown delivery" in missing.output
    assert acknowledged_through(page_dir) == 0
    for payload in (newer, newer, older):
        [batch] = delivery_ack_model.receive_delivery(payload)
        assert batch["page"] == str(page_dir)
        assert acknowledged_through(page_dir) == 2
    pickups = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert len(pickups) == 1
    assert pickups[0]["events"] == [first["id"], second["id"]]
    # A retried or older ack writes nothing the log already confirms.
    assert [
        event["through"]
        for event in events_model.read_events(page_dir)
        if event["kind"] == "ack"
    ] == [2]


def test_interrupted_pickup_leaves_the_delivery_unreceived(page_dir, monkeypatch):
    claim_page(page_dir)
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Answer"}
    )
    payload = freeze_events(page_dir, [comment])

    def failed_pickup(*args, **kwargs):
        raise OSError("pickup write interrupted")

    with monkeypatch.context() as patch:
        patch.setattr(delivery_model, "record_pickup", failed_pickup)
        with pytest.raises(OSError, match="pickup write interrupted"):
            delivery_ack_model.receive_delivery(payload)
    assert acknowledged_through(page_dir) == 0
    assert page_state(page_dir)["user_unacknowledged"] == 1
    delivery_ack_model.receive_delivery(payload)
    assert acknowledged_through(page_dir) == 1
    [pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert pickup["events"] == [comment["id"]]
    assert pickup["phase"] == "opened"
    [owed_move] = owed_answers(page_dir)
    assert (owed_move["state"], owed_move["taken_in"]) == ("waiting", True)


def test_an_ack_refuses_a_delivery_from_a_replaced_log(page_dir):
    claim_page(page_dir)
    original = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Original"}
    )
    payload = freeze_events(page_dir, [original])
    events_model.start_log(page_dir)
    replacement = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Replacement"}
    )
    [replacement] = events_model.read_events(page_dir)
    assert replacement["seq"] == payload["batches"][0]["events"][-1]["seq"]
    with pytest.raises(delivery_model.DeliveryRefused):
        delivery_ack_model.receive_delivery(payload)
    assert acknowledged_through(page_dir) == 0
    assert events_model.read_events(page_dir) == [replacement]


def test_receiving_a_delivery_keeps_each_pages_response_question(page_dir, tmp_path):
    other = tmp_path / "other"
    shutil.copytree(page_dir, other)
    batches = []
    for page in (page_dir, other):
        claim_page(page)
        append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "Please answer"}
        )
        with transaction_model.PageTransaction(page) as transaction:
            batches.append(
                delivery_model.batch_data(page, transaction, transaction.events)
            )
    payload = delivery_model.record_delivery(batches)
    later = append_carried_log_record(
        other, {"kind": "comment", "author": "user", "text": "Later"}
    )
    received = delivery_ack_model.receive_delivery(payload)
    assert [batch["page"] for batch in received] == [str(page_dir), str(other)]
    for page in (page_dir, other):
        assert acknowledged_through(page) == 1
        answers = owed_answers(page)
        assert (answers[0]["state"], answers[0]["taken_in"]) == (
            "waiting",
            True,
        )
    assert page_state(other)["user_unacknowledged"] == 1
    assert (
        transaction_model.unacknowledged(events_model.read_events(other), 1)[0]["id"]
        == later["id"]
    )


def test_an_ack_checks_the_owner_after_acquiring_the_page_lock(
    page_dir, spawn, monkeypatch
):
    claim_page(page_dir)
    event = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Answer"}
    )
    payload = freeze_events(page_dir, [event])
    with transaction_model.PageTransaction(page_dir):
        # The command must wait behind the same lock that protects ownership changes.
        receiving = spawn_probe(
            spawn,
            page_dir,
            """
from leaf.agents import delivery
from leaf.commands import delivery_ack
from leaf.records import transaction
original_enter = transaction.PageTransaction.__enter__
def entered(transaction):
    print("locking", flush=True)
    return original_enter(transaction)
transaction.PageTransaction.__enter__ = entered
delivery_ack.receive_delivery(delivery.read_delivery(os.environ["DELIVERY"]))
""",
            DELIVERY=payload["id"],
        )
        assert receiving.stdout.readline().strip() == "locking"
        record_claim(page_dir, id="successor", pid=os.getpid())
    out, err = receiving.communicate(timeout=STATED_TIMEOUT)
    assert receiving.returncode == 1, out + err
    assert "delivery no longer owns its page" in err
    assert acknowledged_through(page_dir) == 0
    assert not any(
        item["kind"] == "pickup" for item in events_model.read_events(page_dir)
    )
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "successor")
    delivery_ack_model.receive_delivery(payload)
    assert acknowledged_through(page_dir) == 1


def test_the_wait_after_an_ack_delivers_only_later_input(page_dir, spawn, codex_loop):
    serving(page_dir, 1)
    codex_loop(page_dir)
    first = append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c1", "author": "user", "text": "one"}
    )
    delivery_ack_model.cmd_delivery_ack(delivery_through(page_dir, first["seq"]))
    waiting = spawn(
        [*LEAF_COMMAND, "wait"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=os.environ,
    )
    harness = harness_model.session_harness()
    assert harness is not None
    lease_path = leases_model.waiter_lease_path(page_dir, harness.session)
    assert lease_path is not None
    wait_for(
        lambda: (
            leases_model.lock_is_held(lease_path)
            and page_state(page_dir)["handover"].get("ts") is not None,
            waiting.poll(),
        ),
        lambda reading: reading[0] or reading[1] is not None,
        failure="the wait neither took its lease and declared open nor exited",
    )

    assert acknowledged_through(page_dir) == first["seq"]
    assert lease_path is not None
    assert leases_model.lock_is_held(lease_path), "the wait exited without input"
    handover_before_delivery = page_state(page_dir)["handover"]
    second = append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c2", "author": "user", "text": "two"}
    )
    out, err = waiting.communicate(timeout=STATED_TIMEOUT)

    assert waiting.returncode == 0, f"{out}{err}"
    _, header, [event] = printed(out)
    assert header["page"] == str(page_dir)
    assert (event["id"], event["seq"], event["text"]) == ("c2", second["seq"], "two")
    assert acknowledged_through(page_dir) == first["seq"]
    assert page_state(page_dir)["handover"] == handover_before_delivery


def test_ack_success_outlives_a_refused_rearm(page_dir, snapshot):
    """A persistent watcher ends the wait after an acknowledgement as it ends any
    `leaf wait`, on 2. The acknowledgement still landed: the cursor names the
    event the batch reached."""
    claim_page(page_dir)
    append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c1", "author": "user", "text": "hi"}
    )
    identity = harness_model.session_harness()
    assert identity is not None
    lease_path_2 = leases_model.waiter_lease_path(page_dir, identity.session)
    assert lease_path_2 is not None
    assert identity is not None
    lease = leases_model.take_wait_lease(lease_path_2)
    assert lease
    with lease:
        acknowledged = leaf("delivery", "ack", delivery_through(page_dir, 1))
        assert acknowledged.exit_code == 0, acknowledged.output
        result = leaf("wait")

    assert result.exit_code == 2, result.output
    assert "another `leaf wait` is already active" in result.output
    assert acknowledged_through(page_dir) == 1

    snapshot.check(
        yaml_document(
            "Full CLI output after acknowledgment succeeds but its next wait cannot start.",
            _interaction_prompt_evidence(
                page_dir,
                {
                    "exit": result.exit_code,
                    "stdout": said(result.stdout),
                },
            ),
        )
    )


def test_ack_does_not_reclaim_a_page_from_its_successor(page_dir, snapshot):
    append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c1", "author": "user", "text": "hi"}
    )
    record_claim(page_dir, id="successor", pid=os.getpid())

    result = leaf("delivery", "ack", delivery_through(page_dir, 1))

    assert result.exit_code == 1, result.output
    assert "delivery no longer owns its page" in result.output
    assert acknowledged_through(page_dir) == 0
    claim_record_3 = service_model.page_claim(page_dir)
    assert claim_record_3 is not None
    assert claim_record_3["id"] == "successor"

    snapshot.check(
        yaml_document(
            "Full CLI output when an ack is refused after page ownership transfers.",
            _interaction_prompt_evidence(
                page_dir,
                {
                    "exit": result.exit_code,
                    "stdout": said(result.stdout),
                },
            ),
        )
    )


def test_ack_rearm_reports_when_its_only_page_transfers_after_selection(
    page_dir, spawn, monkeypatch, snapshot
):
    """A successor's page is not idle when it leaves the session-wide watch.

    Hold its read after the rearm selected its sole page, then transfer it. The
    empty watch must report the ownership change rather than describing
    the successor's live page as an ended leaf.
    """
    serving(page_dir, 1)
    claim_page(page_dir)
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "first", "author": "user", "text": "one"},
    )
    delivery_ack_model.cmd_delivery_ack(delivery_through(page_dir, first["seq"]))
    selected = page_dir.parent / "selected"
    waiting = spawn(
        held_selection(selected, page_dir, "wait"),
        env=os.environ,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    wait_for(selected.exists, bool, failure="the rearm never selected its batch page")
    identity = harness_model.session_harness()
    assert identity is not None
    lease_path = leases_model.waiter_lease_path(page_dir, identity.session)
    assert acknowledged_through(page_dir) == first["seq"]
    assert lease_path is not None
    assert leases_model.lock_is_held(lease_path)
    assert waiting.poll() is None

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "successor")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)

    out, err = waiting.communicate(input="continue\n", timeout=STATED_TIMEOUT)
    assert waiting.returncode == 2, out + err
    assert f"stopped watching {page_dir}: this session no longer owns it" in out
    assert "the page closed" not in out
    claim_record_5 = service_model.page_claim(page_dir)
    assert claim_record_5 is not None
    assert claim_record_5["id"] == "successor"

    snapshot.check(
        yaml_document(
            "A wait started after an acknowledgment loses its page to another session.",
            _interaction_prompt_evidence(
                page_dir,
                {
                    "exit": waiting.returncode,
                    "stdout": said(out),
                },
            ),
        )
    )


def test_an_explicit_acknowledgement_cannot_reopen_a_known_provider_turn(
    claimed, capsys
):
    """The explicit consumer route preserves provider lifecycle authority."""
    sessions_model.prompt_turn("s1", "provider-turn")
    sessions_model.close_session_turn("s1", "provider-turn")
    ended = sessions_model.session_record("s1")
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Later input"}
    )
    serving(claimed, 1)
    assert session_model.cmd_wait(claimed) == 0
    payload, _, _ = printed(capsys.readouterr().out)
    with pytest.raises(delivery_model.DeliveryRefused, match="turn has ended"):
        delivery_ack_model.cmd_delivery_ack(payload["id"])
    assert sessions_model.session_record("s1") == ended
    assert page_state(claimed)["user_unacknowledged"] == 1


def test_reading_a_pointer_auto_confirms_unless_no_ack_is_given(claimed):
    """`leaf delivery read` acknowledges what it prints and emits a
    `delivery-acknowledged` note; `--no-ack` leaves the ack required and unconfirmed
    until `leaf delivery ack` confirms it."""
    event = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    with transaction_model.PageTransaction(claimed) as page:
        payload = delivery_model.record_delivery(
            [delivery_model.batch_data(claimed, page, [event])]
        )
    inspected = leaf("delivery", "read", payload["id"], "--no-ack")
    assert inspected.exit_code == 0, inspected.output
    inspect_body = json.loads(inspected.stdout)
    assert inspect_body["ack"] == "required"
    assert f"leaf delivery ack {payload['id']}" in inspect_body["acknowledge"]
    assert "findings" not in inspect_body
    assert heard_next() == []
    assert acknowledged_through(claimed) < event["seq"]
    assert not delivery_model.select_pickups(
        events_model.read_events(claimed), phase="opened"
    )

    confirmed = leaf("delivery", "read", payload["id"])
    assert confirmed.exit_code == 0, confirmed.output
    read_body = json.loads(confirmed.stdout)
    assert read_body["ack"] == "confirmed"
    assert read_body["acknowledge"] is None
    assert "findings" not in read_body
    assert heard_next() == [
        f"Leaf's note on `leaf delivery read` ({payload['id']}): delivery "
        f"{payload['id']} acknowledged; no need to run `leaf delivery ack`"
    ]
    assert acknowledged_through(claimed) == event["seq"]
    assert (
        len(
            delivery_model.select_pickups(
                events_model.read_events(claimed), phase="opened"
            )
        )
        == 1
    )

    # Explicit `delivery ack` is idempotent; its result is the confirmation.
    acked = leaf("delivery", "ack", payload["id"])
    assert acked.exit_code == 0, acked.output
    assert json.loads(acked.stdout) == {"id": payload["id"], "ack": "confirmed"}
    assert heard_next() == []
    assert (
        len(
            delivery_model.select_pickups(
                events_model.read_events(claimed), phase="opened"
            )
        )
        == 1
    )


def test_a_long_delivery_reads_whole(claimed):
    """One command prints a delivery whole, at any size, and acknowledges it."""
    text = "A\\B\n🪴" * 9000
    event = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": text}
    )
    payload = freeze_events(claimed, [event])
    read = leaf("delivery", "read", payload["id"])
    assert read.exit_code == 0, read.output
    [batch] = json.loads(read.stdout)["batches"]
    assert batch == payload["batches"][0]
    assert batch["events"][0]["text"] == text
    assert acknowledged_through(claimed) == event["seq"]


def two_page_delivery(claimed, other) -> tuple[dict, list[dict]]:
    shutil.copytree(claimed, other)
    claim_page(other)
    batches, asked = [], []
    for page_dir in (claimed, other):
        asked.append(
            append_carried_log_record(
                page_dir, {"kind": "comment", "author": "user", "text": "Answer"}
            )
        )
        with transaction_model.PageTransaction(page_dir) as page:
            batches.append(delivery_model.batch_data(page_dir, page, [asked[-1]]))
    return delivery_model.record_delivery(batches), asked


def test_a_page_a_read_cant_show_is_named_and_stays_unacknowledged(claimed, tmp_path):
    """A read acknowledges only the input it prints, so a page whose log this Leaf can't
    fold keeps its comment for a later delivery."""
    other = tmp_path / "other"
    payload, asked = two_page_delivery(claimed, other)
    with (other / "events.jsonl").open("a") as log:
        log.write(
            json.dumps(
                {
                    "kind": "handover",
                    "author": "agent",
                    "id": "0badc0de",
                    "seq": asked[1]["seq"] + 1,
                    "attention": False,
                }
            )
            + "\n"
        )
    read = leaf("delivery", "read", payload["id"])
    assert read.exit_code == 0, read.output
    assert json.loads(read.stdout)["batches"] == payload["batches"][:1]
    assert any(str(other) in line for line in heard_next())
    assert acknowledged_through(claimed) == asked[0]["seq"]
    assert acknowledged_through(other) == 0


def test_a_new_owner_can_answer_from_a_delivery_made_for_the_last(claimed, monkeypatch):
    """A reference read from a delivery is the page's present owner's, whoever the
    delivery was first handed to."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Answer"}
    )
    payload = freeze_events(claimed, [asked])
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    claim_page(claimed)
    read = leaf("delivery", "read", payload["id"])
    assert read.exit_code == 0, read.output
    [ref] = answer_refs(json.loads(read.stdout))
    assert ref != answer_refs(payload)[0]
    replied = leaf("thread", "reply", ref, "--no-reply")
    assert replied.exit_code == 0, replied.output


def test_a_reference_on_a_page_path_with_spaces_is_one_shell_word(tmp_path):
    page_dir = tmp_path / "leaf page: v2"
    page_dir.mkdir()
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Answer"}
    )
    ref = tasks_model.answer_ref(page_dir, asked["id"], None)
    assert shlex.split(ref) == [ref]
    refused = leaf("thread", "reply", ref, "--no-reply")
    assert f"no {page_dir / 'index.html'}" in json.loads(refused.stdout)["error"]


def test_a_reference_that_names_nothing_says_where_the_right_one_is(claimed):
    """An agent that copied a reference wrongly, or holds one its harness cut, is told
    the command that lists the references it can answer at."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Answer"}
    )
    ref = tasks_model.answer_ref(claimed, asked["id"], None)
    for wrong in (
        ref[:-3],
        ref.rsplit("/", 1)[0],
        f"/gone{ref}",
        ref.replace(asked["id"], "00000000"),
    ):
        refused = leaf("thread", "reply", wrong, "--no-reply")
        assert refused.exit_code == 1, refused.output
        assert "`leaf page state <page>`" in refused.output


def test_a_reading_says_how_to_get_what_a_harness_cut(claimed):
    """Codex cuts the middle out of a command's long output, so what recovers the rest
    stands before the batches, and works where the command is run without a shell."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "x" * 50_000}
    )
    payload = freeze_events(claimed, [asked])
    for flags in ([], ["--no-ack"]):
        read = leaf("delivery", "read", payload["id"], *flags)
        assert read.exit_code == 0, read.output
        opening = read.stdout[:1000]
        assert "`leaf page state <page> <message>`" in opening
        assert " > " not in opening


def test_a_standalone_wait_names_a_page_path_with_spaces_as_one_argument(tmp_path):
    page_dir = tmp_path / "leaf page"
    acknowledge = session_model.wait_acknowledgement(None, page_dir, "d1")
    assert "leaf delivery ack d1" in acknowledge
    assert f"`leaf wait '{page_dir}'`" in acknowledge


@pytest.mark.parametrize("harness_name", ["claude-code", "codex"])
def test_explicit_pointer_confirmation_refuses_a_transferred_page(
    page_dir, monkeypatch, harness_name
):
    """An explicit acknowledgement cannot report success after ownership transfer."""
    event = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    owner = harness_base_model.EmbeddedHarness("reader", "Codex", os.getpid())
    prepared = codex_model.prepare_codex_delivery(page_dir, owner)
    sessions_model.start_session_turn(
        "reader", "reader-turn", sessions_model.session_record("reader")
    )
    if harness_name == "codex":
        # Its turn has already taken the delivery, which gives it no right to
        # confirm the delivery again once the page is another session's.
        codex_model.record_taken(prepared.payload, "reader", "reader-turn")
    with transaction_model.PageTransaction(page_dir) as page:
        page.take_claim(
            harness_base_model.EmbeddedHarness("successor", "Codex", os.getpid())
        )
    before = events_model.read_events(page_dir)
    cursor = acknowledged_through(page_dir)
    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    variable = {
        "claude-code": "CLAUDE_CODE_SESSION_ID",
        "codex": "LEAF_SESSION_ID",
    }[harness_name]
    monkeypatch.setenv(variable, "reader")
    # Default `delivery read` auto-confirms, so it refuses a transferred page
    # without reporting `confirmed` or emitting `delivery-acknowledged`.
    auto_read = leaf("delivery", "read", prepared.payload["id"])
    assert auto_read.exit_code == 1, auto_read.output
    assert "no longer owns" in auto_read.output
    assert "delivery-acknowledged" not in auto_read.output
    assert acknowledged_through(page_dir) == cursor
    assert events_model.read_events(page_dir) == before

    # `--no-ack` remains read-only and reports `ack: "required"`.
    inspect = leaf("delivery", "read", prepared.payload["id"], "--no-ack")
    assert inspect.exit_code == 0, inspect.output
    assert json.loads(inspect.stdout)["ack"] == "required"
    assert acknowledged_through(page_dir) == cursor
    assert events_model.read_events(page_dir) == before

    result = leaf("delivery", "ack", prepared.payload["id"])
    assert result.exit_code == 1, result.output
    assert "no longer owns" in result.output
    assert "delivery-acknowledged" not in result.output
    assert acknowledged_through(page_dir) == cursor
    assert events_model.read_events(page_dir) == before
    claim_record_6 = service_model.page_claim(page_dir)
    assert claim_record_6 is not None
    assert claim_record_6["id"] == "successor"
    assert event["id"] in {record["id"] for record in before}
