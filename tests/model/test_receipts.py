"""Receiving a delivery: the immutable delivery a receipt confirms, the cursor it
advances, the wait that follows an acknowledgement, and the pointer a reader
confirms only once it has read it."""

import json
import os
import shlex
import shutil
import subprocess

import pytest
from click.testing import CliRunner
from conftest import LEAF_COMMAND
from interact_support import (
    STATED_TIMEOUT,
    _interaction_prompt_evidence,
    acknowledged_through,
    append_carried_log_record,
    delivery_through,
    freeze_events,
    held_selection,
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
from leaf.commands import cli as cli_model
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.records import transaction as transaction_model


def test_receipt_uses_an_immutable_delivery_and_advances_monotonically(page_dir):
    transaction_model.claim_page(page_dir)
    first = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "first"}
    )
    older = freeze_events(page_dir, [first])
    second = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "second"}
    )
    newer = freeze_events(page_dir, [first, second])
    runner = CliRunner()
    missing = runner.invoke(cli_model.cli, ["delivery", "ack", "0000000000000000"])
    assert missing.exit_code == 1
    assert "unknown delivery" in missing.output
    assert acknowledged_through(page_dir) == 0
    for payload in (newer, newer, older):
        assert delivery_ack_model.receive_delivery(payload) == [page_dir]
        assert acknowledged_through(page_dir) == 2
    pickups = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert len(pickups) == 1
    assert pickups[0]["events"] == [first["id"], second["id"]]
    # A retried or older receipt writes nothing the log already confirms.
    assert [
        event["through"]
        for event in events_model.read_events(page_dir)
        if event["kind"] == "receipt"
    ] == [2]


def test_interrupted_pickup_leaves_the_delivery_unreceived(page_dir, monkeypatch):
    transaction_model.claim_page(page_dir)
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
    assert page_state(page_dir)["pending"] == 1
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
    assert (owed_move["state"], owed_move["seen"]) == ("waiting", True)


def test_receipt_refuses_a_delivery_from_a_replaced_log(page_dir):
    transaction_model.claim_page(page_dir)
    original = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Original"}
    )
    payload = freeze_events(page_dir, [original])
    events_model.start_log(page_dir)
    replacement = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Replacement"}
    )
    [replacement] = events_model.read_events(page_dir)
    assert replacement["seq"] == payload["batches"][0]["through_seq"]
    with pytest.raises(delivery_model.ReceiptRefused):
        delivery_ack_model.receive_delivery(payload)
    assert acknowledged_through(page_dir) == 0
    assert events_model.read_events(page_dir) == [replacement]


def test_receiving_a_delivery_keeps_each_pages_response_obligation(page_dir, tmp_path):
    other = tmp_path / "other"
    shutil.copytree(page_dir, other)
    batches = []
    for page in (page_dir, other):
        transaction_model.claim_page(page)
        append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "Please answer"}
        )
        with transaction_model.PageTransaction(page) as transaction:
            batches.append(
                delivery_model.batch_data(page, transaction, transaction.events)
            )
    payload = delivery_model.freeze_delivery(batches)
    later = append_carried_log_record(
        other, {"kind": "comment", "author": "user", "text": "Later"}
    )
    assert delivery_ack_model.receive_delivery(payload) == [page_dir, other]
    for page in (page_dir, other):
        assert acknowledged_through(page) == 1
        obligations = owed_answers(page)
        assert (obligations[0]["state"], obligations[0]["seen"]) == ("waiting", True)
    assert page_state(other)["pending"] == 1
    assert (
        transaction_model.unacknowledged(events_model.read_events(other), 1)[0]["id"]
        == later["id"]
    )


def test_receipt_checks_the_owner_after_acquiring_the_page_lock(
    page_dir, spawn, monkeypatch
):
    transaction_model.claim_page(page_dir)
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
    assert delivery_ack_model.receive_delivery(payload) == [page_dir]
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
            and page_state(page_dir)["status"].get("ts") is not None,
            waiting.poll(),
        ),
        lambda reading: reading[0] or reading[1] is not None,
        failure="the wait neither took its lease and declared open nor exited",
    )

    assert acknowledged_through(page_dir) == first["seq"]
    assert lease_path is not None
    assert leases_model.lock_is_held(lease_path), "the wait exited without input"
    status_before_delivery = page_state(page_dir)["status"]
    second = append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c2", "author": "user", "text": "two"}
    )
    out, err = waiting.communicate(timeout=STATED_TIMEOUT)

    assert waiting.returncode == 0, f"{out}{err}"
    _, header, [event] = printed(out)
    assert header["page"] == str(page_dir)
    assert (event["id"], event["seq"], event["text"]) == ("c2", second["seq"], "two")
    assert acknowledged_through(page_dir) == first["seq"]
    assert page_state(page_dir)["status"] == status_before_delivery


def test_ack_success_outlives_a_refused_rearm(page_dir, snapshot):
    """A persistent watcher ends the wait after an acknowledgement as it ends any
    `leaf wait`, on 2. The acknowledgement still landed: the cursor names the
    event the batch reached."""
    transaction_model.claim_page(page_dir)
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
        acknowledged = CliRunner().invoke(
            cli_model.cli, ["delivery", "ack", delivery_through(page_dir, 1)]
        )
        assert acknowledged.exit_code == 0, acknowledged.output
        result = CliRunner().invoke(cli_model.cli, ["wait"])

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

    result = CliRunner().invoke(
        cli_model.cli, ["delivery", "ack", delivery_through(page_dir, 1)]
    )

    assert result.exit_code == 1, result.output
    assert "delivery no longer owns its page" in result.output
    assert acknowledged_through(page_dir) == 0
    claim_record_3 = service_model.page_claim(page_dir)
    assert claim_record_3 is not None
    assert claim_record_3["id"] == "successor"

    snapshot.check(
        yaml_document(
            "Full CLI output when receipt is refused after page ownership transfers.",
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
    transaction_model.claim_page(page_dir)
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
    transaction_model.claim_page(page_dir)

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
    with pytest.raises(delivery_model.ReceiptRefused, match="turn has ended"):
        delivery_ack_model.cmd_delivery_ack(payload["id"])
    assert sessions_model.session_record("s1") == ended
    assert page_state(claimed)["pending"] == 1


def test_reading_a_pointer_auto_confirms_unless_no_ack_is_given(claimed):
    """`leaf delivery read` confirms receipt on the single/final part and emits a
    `delivery-acknowledged` note; `--no-ack` leaves receipt required and unconfirmed
    until `leaf delivery ack` confirms it."""
    event = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    with transaction_model.PageTransaction(claimed) as page:
        payload = delivery_model.freeze_delivery(
            [delivery_model.batch_data(claimed, page, [event])]
        )
    inspected = CliRunner().invoke(
        cli_model.cli, ["delivery", "read", payload["id"], "--no-ack"]
    )
    assert inspected.exit_code == 0, inspected.output
    inspect_body = json.loads(inspected.stdout)
    assert inspect_body["receipt"] == "required"
    assert f"leaf delivery ack {payload['id']}" in inspect_body["acknowledge"]
    assert "findings" not in inspect_body
    assert acknowledged_through(claimed) < event["seq"]
    assert not delivery_model.pickup_receipts(
        events_model.read_events(claimed), phase="opened"
    )

    confirmed = CliRunner().invoke(cli_model.cli, ["delivery", "read", payload["id"]])
    assert confirmed.exit_code == 0, confirmed.output
    read_body = json.loads(confirmed.stdout)
    assert read_body["receipt"] == "confirmed"
    assert read_body["acknowledge"] is None
    assert [f["code"] for f in read_body["findings"]] == ["delivery-acknowledged"]
    assert (
        read_body["findings"][0]["text"]
        == f"delivery {payload['id']} acknowledged; no need to run `leaf delivery ack`"
    )
    assert acknowledged_through(claimed) == event["seq"]
    assert (
        len(
            delivery_model.pickup_receipts(
                events_model.read_events(claimed), phase="opened"
            )
        )
        == 1
    )

    # Explicit `delivery ack` is idempotent and confirms with its own note.
    acked = CliRunner().invoke(cli_model.cli, ["delivery", "ack", payload["id"]])
    assert acked.exit_code == 0, acked.output
    ack_body = json.loads(acked.stdout)
    assert [f["code"] for f in ack_body["findings"]] == ["delivery-acknowledged"]
    assert ack_body["findings"][0]["text"] == f"delivery {payload['id']} acknowledged"
    assert (
        len(
            delivery_model.pickup_receipts(
                events_model.read_events(claimed), phase="opened"
            )
        )
        == 1
    )


def read_part(delivery_id: str, part: int = 1, *, no_ack: bool = False) -> str:
    """What `leaf delivery read` prints for one part."""
    args = ["delivery", "read", delivery_id, "--part", str(part)]
    if no_ack:
        args.append("--no-ack")
    read = CliRunner().invoke(cli_model.cli, args)
    assert read.exit_code == 0, read.output
    return read.stdout


@pytest.mark.parametrize("transport", ["pointer", "pointer-no-ack", "wait"])
def test_a_large_pointer_read_is_bounded_and_losslessly_paged(claimed, transport):
    """One huge message and escaped Unicode still fit the reader's output budget.
    Pointer paging confirms receipt on the final part; `--no-ack` preserves
    `--no-ack` across `next`; `leaf wait` paging keeps its re-wait `acknowledge`
    instruction without needing `--no-ack`."""
    event = append_carried_log_record(
        claimed,
        {"kind": "comment", "author": "user", "text": ("A\\B\n🪴" * 9000)},
    )
    with transaction_model.PageTransaction(claimed) as page:
        payload = delivery_model.freeze_delivery(
            [delivery_model.batch_data(claimed, page, [event])]
        )
    if transport in ("pointer", "pointer-no-ack"):
        output = read_part(payload["id"], no_ack=transport == "pointer-no-ack")
    else:
        with transaction_model.PageTransaction(claimed) as page:
            reading = session_model.PageTick(
                claimed, page.status, [event], True, "watching", False, None, page
            )
            output = events_model.jsonl_line(
                session_model.delivery_record(reading, None)
            )
        payload = delivery_model.read_delivery(json.loads(output)["id"])
    assert len(output.encode("utf-8")) <= 24000
    first = json.loads(output)
    parts = [first["text"]]
    assert first["part"] == 1 and first["parts"] > 1
    assert first["receipt"] == "pending_parts"
    assert first["acknowledge"] is None
    assert "findings" not in first
    assert '"receipt"' not in first["text"]
    assert acknowledged_through(claimed) == 0
    reading = first
    while reading["next"] is not None:
        cmd = shlex.split(reading["next"])
        assert cmd[0] == "leaf"
        assert ("--no-ack" in cmd) == (transport == "pointer-no-ack")
        step = CliRunner().invoke(cli_model.cli, cmd[1:])
        assert step.exit_code == 0, step.output
        output = step.stdout
        assert len(output.encode("utf-8")) <= 24000
        reading = json.loads(output)
        parts.append(reading["text"])
        if reading["next"] is not None:
            assert reading["receipt"] == "pending_parts"
            assert reading["acknowledge"] is None
            assert "findings" not in reading
            assert acknowledged_through(claimed) == 0
    reconstructed = json.loads("".join(parts))
    assert reconstructed["batches"] == payload["batches"]
    assert "receipt" not in reconstructed
    assert reading["next"] is None
    if transport == "pointer":
        assert reading["receipt"] == "confirmed"
        assert reading["acknowledge"] is None
        assert [f["code"] for f in reading["findings"]] == ["delivery-acknowledged"]
        assert acknowledged_through(claimed) == event["seq"]
    else:
        assert reading["receipt"] == "required"
        assert "findings" not in reading
        # A reader with no harness session names the page its wait watched again.
        assert f"leaf delivery ack {payload['id']}" in reading["acknowledge"]
        if transport != "pointer-no-ack":
            assert f"`leaf wait {claimed}`" in reading["acknowledge"]
        assert acknowledged_through(claimed) == 0
        acked = CliRunner().invoke(cli_model.cli, ["delivery", "ack", payload["id"]])
        assert acked.exit_code == 0, acked.output
        assert [f["code"] for f in json.loads(acked.stdout)["findings"]] == [
            "delivery-acknowledged"
        ]
        assert acknowledged_through(claimed) == event["seq"]


def test_a_standalone_wait_names_a_page_path_with_spaces_as_one_argument(tmp_path):
    page_dir = tmp_path / "leaf page"
    acknowledge = session_model.wait_acknowledgement(None, page_dir)("d1")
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
        # Queue/provider acceptance is already durable; this reader still needs
        # to attest entry into its current turn under current ownership.
        codex_model.accept_codex_delivery(
            "reader", prepared.payload["id"], "reader-turn"
        )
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
    auto_read = CliRunner().invoke(
        cli_model.cli, ["delivery", "read", prepared.payload["id"]]
    )
    assert auto_read.exit_code == 1, auto_read.output
    assert "no longer owns" in auto_read.output
    assert "--no-ack" in auto_read.output
    assert "delivery-acknowledged" not in auto_read.output
    assert acknowledged_through(page_dir) == cursor
    assert events_model.read_events(page_dir) == before

    # `--no-ack` remains read-only and reports `receipt: "required"`.
    inspect = CliRunner().invoke(
        cli_model.cli, ["delivery", "read", prepared.payload["id"], "--no-ack"]
    )
    assert inspect.exit_code == 0, inspect.output
    assert json.loads(inspect.stdout)["receipt"] == "required"
    assert acknowledged_through(page_dir) == cursor
    assert events_model.read_events(page_dir) == before

    result = CliRunner().invoke(
        cli_model.cli, ["delivery", "ack", prepared.payload["id"]]
    )
    assert result.exit_code == 1, result.output
    assert "no longer owns" in result.output
    assert "delivery-acknowledged" not in result.output
    assert acknowledged_through(page_dir) == cursor
    assert events_model.read_events(page_dir) == before
    claim_record_6 = service_model.page_claim(page_dir)
    assert claim_record_6 is not None
    assert claim_record_6["id"] == "successor"
    assert event["id"] in {record["id"] for record in before}
