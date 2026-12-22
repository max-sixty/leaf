"""The Codex adapter and the delivery records it shares with Codex's hooks and the
website's App Server turns: capturing a page's input, offering it through `codex
queue`, the desktop app, or a tool or Stop hook, acknowledging it on each page,
recovering after a restart, and the adapter process's lifetime."""

import itertools
import json
import os
import platform
import select
import shlex
import shutil
import socket
import subprocess
import sys
import threading
from contextlib import ExitStack, contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import psutil
import pytest
from conftest import HOOKED_SESSIONS, LEAF_COMMAND
from interact_support import (
    EVERY_TURN_DEPENDENCIES,
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
    _watched,
    acknowledge_through,
    acknowledged_through,
    activity_reading,
    adapter_lease,
    append_carried_log_record,
    append_command,
    codex_records,
    declare_work,
    delivered,
    delivered_ref,
    fresh_imports,
    inlined,
    last_deliverable_seq,
    leaf,
    page_state,
    receive_through,
    record_claim,
    serving,
    stamp_version,
    starting_sockets,
    unlisted_dependencies,
    wait_for,
)

from leaf.agents import codex as codex_model
from leaf.agents import codex_adapter as codex_adapter_model
from leaf.agents import codex_desktop as codex_desktop_model
from leaf.agents import codex_state as codex_state_model
from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.agents.presence import read_work
from leaf.base import codex_transcript as codex_transcript_model
from leaf.base import files as files_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.detached import StillStarting
from leaf.base.harnesses import base as harness_base_model
from leaf.base.harnesses import codex as codex_harness_model
from leaf.base.refusals import Refused
from leaf.base.service import PREVIEW
from leaf.commands import codex_run as codex_run_model
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.log.observation_log import read_observations
from leaf.pages import vendoring as vendoring_model
from leaf.records import transaction as transaction_model

# The task whose adapter a test runs in its own process.
CODEX_TASK = codex_harness_model.CodexHarness(session="codex-thread", agent="Codex")


def codex_start_announcement(process) -> str:
    """Wait for committed CLI output before transferring the fake harness lifetime."""
    assert select.select([process.stdout], [], [], 30)[0], (
        "Codex start did not report completion"
    )
    line = process.stdout.readline()
    assert json.loads(line)["session"] == "codex-thread"
    return line


def fake_codex_cli(tmp_path: Path) -> tuple[Path, Path]:
    """A process-boundary `codex queue` implementation for adapter tests."""
    program = tmp_path / "codex"
    log = tmp_path / "fake-codex.jsonl"
    program.write_text(
        f"""#!{sys.executable}
import json
import os
import sys

log = os.environ["FAKE_CODEX_LOG"]
arguments = sys.argv[1:]
with open(log, "a", encoding="utf-8") as stream:
    stream.write(json.dumps(arguments, separators=(",", ":")) + "\\n")
if arguments == ["queue", "--help"]:
    if os.environ.get("FAKE_CODEX_REJECT_QUEUE"):
        print("queue unsupported", file=sys.stderr)
        sys.exit(1)
    print("Queue a message for an existing session")
    sys.exit(0)
if arguments[:1] != ["queue"]:
    print("unsupported command", file=sys.stderr)
    sys.exit(2)
expected_cwd = os.environ.get("FAKE_CODEX_EXPECT_CWD")
if expected_cwd and os.getcwd() != expected_cwd:
    print(f"unexpected cwd: {{os.getcwd()}}", file=sys.stderr)
    sys.exit(1)
failure = os.environ.get("FAKE_CODEX_QUEUE_FAILURE_ONCE")
if failure and not os.path.exists(failure):
    with open(failure, "w", encoding="utf-8") as failed:
        failed.write("accepted, response lost")
    print("queue response lost", file=sys.stderr)
    sys.exit(1)
print("queued")
"""
    )
    program.chmod(0o755)
    return program, log


def claim_command(page, program):
    """Select the external Codex executable as a real shell does."""
    return [
        "env",
        f"PATH={program.parent}{os.pathsep}{os.environ['PATH']}",
        *LEAF_COMMAND,
        "page",
        "claim",
        str(page),
    ]


def test_codex_readdresses_a_collecting_record_if_its_delivery_id_collides(
    page_dir, monkeypatch
):
    minted = iter(["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"])
    monkeypatch.setattr(codex_model, "new_delivery_id", lambda: next(minted))
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hello"}
    )
    with transaction_model.PageTransaction(page_dir) as transaction:
        append_batch_result = codex_model.append_batch(
            "collision-test", page_dir, transaction, transaction.events
        )
        assert append_batch_result is not None
        path, _, _ = append_batch_result
    assert path.stem == "aaaaaaaaaaaaaaaa"
    delivery_model.freeze_delivery([], delivery_id=path.stem, created_at=0)

    record_2 = codex_model.read_record(path)
    assert isinstance(record_2, (codex_model.Collecting, codex_model.Offering))
    prepared = codex_model.offer_delivery(path, record_2)

    assert prepared.payload["id"] == "bbbbbbbbbbbbbbbb"
    assert codex_model.RECORD.file(
        codex_model.record_path("collision-test", "bbbbbbbbbbbbbbbb")
    ).is_file()
    assert not codex_model.RECORD.file(path).exists()


def test_a_saved_draft_goes_to_a_codex_turn_only_with_what_opens_a_delivery(
    page_dir, codex_loop, capsys, monkeypatch
):
    """A saved draft opens no delivery by any of Codex's routes: a host's start, the tool
    hook, or a pass of the adapter or `leaf wait`, which wakes for any deliverable
    input. A comment takes it along through the tool hook, and an edit saved after that
    offer waits for the next comment."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></section>',
        )
    )
    stamp_version(page_dir)

    def save(words):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "letter",
                "verb": "edit",
                "detail": {"value": words},
                "answered": True,
            },
        )

    def comment():
        said = {"kind": "comment", "author": "user", "text": "Please send it."}
        return append_carried_log_record(page_dir, said)

    def hook(event):
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": event,
                "session_id": "codex-thread",
                "turn_id": "user-turn",
            },
        )
        return capsys.readouterr().out

    def offered(output):
        context = json.loads(output)["hookSpecificOutput"]["additionalContext"]
        [batch] = inlined(context)["batches"]
        return [event["id"] for event in batch["events"]]

    save("Pay by 13 January.")
    saved = save("Pay by 15 January.")
    host = harness_base_model.EmbeddedHarness("hosted", "Leaf guide", os.getpid())
    with pytest.raises(RuntimeError, match="no Leaf input"):
        codex_model.prepare_codex_delivery(page_dir, host)
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    assert hook("PostToolUse") == ""
    with transaction_model.PageTransaction(page_dir) as page:
        assert delivery_model.deliverable(page) == []
    assert codex_records("codex-thread") == []

    asked = comment()
    assert offered(hook("PostToolUse")) == [saved["id"], asked["id"]]
    [(first, _)] = codex_records("codex-thread")
    later = save("Pay by 17 January.")
    assert hook("PostToolUse") == ""
    assert [path for path, _ in codex_records("codex-thread")] == [first]
    delivery_ack_model.cmd_delivery_ack(first.stem)
    asked = comment()
    assert offered(hook("PostToolUse")) == [later["id"], asked["id"]]


@pytest.mark.parametrize("outcome", ["queued", "abandoned"])
def test_a_saved_draft_s_mark_says_what_became_of_its_codex_delivery(page_dir, outcome):
    """Codex's queue holds the edit with the comment it went with, so its mark reads
    queued, past the time after which one nothing took reads still queued. A delivery
    Leaf gave up on told Codex of neither, so the edit isn't marked delivered and goes
    with what the user sends next."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></section>',
        )
    )
    stamp_version(page_dir)
    saved = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "letter",
            "verb": "edit",
            "detail": {"value": "Pay by 13 January."},
            "answered": True,
        },
    )

    def comment():
        said = {"kind": "comment", "author": "user", "text": "Please send it."}
        return append_carried_log_record(page_dir, said)

    asked = comment()
    host = harness_base_model.EmbeddedHarness("hosted", "Leaf guide", os.getpid())
    offer = codex_model.prepare_codex_delivery(page_dir, host).payload
    if outcome == "queued":
        codex_model.accept_codex_delivery("hosted", offer["id"], None)
    else:
        codex_model.abandon_uncertain_delivery("hosted", offer)
    events = events_model.read_events(page_dir)
    [pickup] = [event for event in events if event["kind"] == "pickup"]
    assert pickup["phase"] == ("queued" if outcome == "queued" else "failed")
    assert pickup["events"] == [saved["id"], asked["id"]]
    # What the mark's word follows (`activity._stand_workflows`).
    [mark] = [
        workflow["pickup"]
        for workflow in read_work(page_dir, events).durable.workflows
        if workflow["input"] == saved["id"]
    ]
    assert mark == ("queued" if outcome == "queued" else None)

    again = comment()
    with transaction_model.PageTransaction(page_dir) as page:
        carried = [event["id"] for event in delivery_model.deliverable(page)]
    assert carried == [
        *([saved["id"]] if outcome == "abandoned" else []),
        again["id"],
    ]


@pytest.mark.parametrize("delivery_hook", ["PostToolUse", "Stop"])
def test_a_hosted_turn_takes_input_that_arrives_while_it_runs(
    page_dir, capsys, delivery_hook
):
    """leaf.page's container runs the plugin's hooks, so a comment sent while the
    host's turn runs reaches that turn at its next tool call or as it would stop,
    rather than waiting for the host to start another."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "make this editable"}
    )
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    codex_model.accept_codex_delivery("hosted-thread", prompt.payload["id"], "app-turn")
    later = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )

    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": delivery_hook,
            "session_id": "hosted-thread",
            "turn_id": "app-turn",
        },
    )

    output = json.loads(capsys.readouterr().out)
    context = (
        output["reason"]
        if delivery_hook == "Stop"
        else output["hookSpecificOutput"]["additionalContext"]
    )
    envelope = inlined(context)
    assert [event["id"] for event in envelope["batches"][0]["events"]] == [later["id"]]


def test_a_codex_tool_step_hears_a_command_s_note(page_dir, codex_loop, capsys):
    """What a command a Codex agent ran noted beside its result reaches it at its
    next tool step (`agent_queue.tell`), as at Claude Code's tool batch, and only
    once, rather than in the JSON its pipe may cut."""
    codex_loop(page_dir)
    sessions_model.record_hook_seen("codex-thread")
    sessions_model.prompt_turn("codex-thread", "turn-1")
    (page_dir / "index.html").write_text("<lf-unknown>broken</lf-unknown>")
    state = leaf("page", "state", page_dir)
    assert state.exit_code == 0, state.output
    assert "findings" not in json.loads(state.stdout)
    tool_step = {
        "hook_event_name": "PostToolUse",
        "session_id": "codex-thread",
        "turn_id": "turn-1",
    }

    hooks_model.cmd_hook("codex", tool_step)
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    assert any(
        line.startswith(
            "Leaf's note on `leaf page state`: saved index.html failed activation"
        )
        for line in context["additionalContext"].splitlines()
    )

    hooks_model.cmd_hook("codex", tool_step)
    assert capsys.readouterr().out == ""


def test_a_hosted_turn_is_not_offered_a_comment_its_agent_already_answered(
    page_dir, capsys
):
    """An agent can answer a comment its tool hook handed it without running the
    delivery's acknowledgement, which leaves the hook's offer unaccepted. The
    host's next turn asks for answers only to the comments still owed one, the
    unanswered rest of that offer and the visitor's newer comments, and still
    carries the offer's page error, which owes no answer."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "make this editable"}
    )
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    codex_model.accept_codex_delivery("hosted-thread", prompt.payload["id"], "app-turn")
    error = append_carried_log_record(
        page_dir, {"kind": "error", "author": "page", "text": "a widget threw"}
    )
    answered = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )
    unanswered = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "and the font"}
    )
    tool_hook = {
        "hook_event_name": "PostToolUse",
        "session_id": "hosted-thread",
        "turn_id": "app-turn",
    }
    hooks_model.cmd_hook("codex", tool_hook)
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    offered = inlined(context["additionalContext"])
    [address] = [
        address
        for address in delivery_model.answer_addresses(offered)
        if address["input"]["id"] == answered["id"]
    ]
    thread_model.post_answer(address["ref"], "Done.")
    # The next tool hook collects a newer comment behind the unaccepted offer.
    later = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "now the footer"}
    )
    hooks_model.cmd_hook("codex", tool_hook)
    capsys.readouterr()
    sessions_model.close_session_turn("hosted-thread")
    newest = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "and the header"}
    )

    following = codex_model.prepare_codex_delivery(page_dir, harness)

    owed = codex_model.delivery_owed_updates(following.payload)
    assert [update["responds"] for update in owed] == [
        unanswered["id"],
        later["id"],
        newest["id"],
    ]
    [batch] = following.payload["batches"]
    assert error["id"] in [event["id"] for event in batch["events"]]


def test_a_restarted_app_server_takes_its_thread_over_with_the_unread_offer(
    page_dir, capsys, dead_pid
):
    """The website starts App Server again when it dies, and resumes the thread in
    the new process. A comment a tool hook offered the old process's turn, which
    nothing read, reaches the new process's first turn with the comment that
    started it."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "make this editable"}
    )
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    codex_model.accept_codex_delivery("hosted-thread", prompt.payload["id"], "app-turn")
    unread = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "hosted-thread",
            "turn_id": "app-turn",
        },
    )
    capsys.readouterr()
    sessions_model.close_session_turn("hosted-thread")
    with cleanup_model.flocked(sessions_model.session_lock_path("hosted-thread")):
        record = sessions_model.session_record("hosted-thread")
        assert record is not None
        sessions_model.write_session({**record, "owner": {"app_server": dead_pid}})
    newest = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "now the footer"}
    )

    following = codex_model.prepare_codex_delivery(page_dir, harness)

    owed = codex_model.delivery_owed_updates(following.payload)
    assert [update["responds"] for update in owed] == [unread["id"], newest["id"]]
    assert service_model.claim_is_active(service_model.page_claim(page_dir))


def test_embedded_codex_delivery_is_durable(page_dir):
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "make this editable"},
    )
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )

    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    [accepted] = codex_model.accept_codex_delivery(
        "hosted-thread", prompt.payload["id"], "app-turn"
    )

    [batch] = prompt.payload["batches"]
    assert set(batch) == {
        "page",
        "claim",
        "through_seq",
        "threads",
        "handling",
        "events",
    }
    assert batch["events"][0]["id"] == comment["id"]
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert {key: claim[key] for key in ("id", "harness", "app_server", "agent")} == {
        "id": "hosted-thread",
        "harness": "embedded",
        "app_server": os.getpid(),
        "agent": "Leaf guide",
    }
    assert claim is not None
    assert (claim["turn"], claim["turn_closed"]) == ("app-turn", None)
    assert accepted == {"page": page_dir, "events": (comment["id"],)}
    assert acknowledged_through(page_dir) == 1
    activity = activity_reading(page_dir)
    assert (activity["state"], activity["reason"]) == ("running", None)
    assert [item["handling"] for item in activity["answers"]] == [True]
    assert activity["answers"][0]["delivery_turn"] == claim["turn"]
    [history] = codex_model.RECORD.glob(
        codex_state_model.delivery_dir("hosted-thread") / "history"
    )
    queue = files_model.read_json(codex_model.RECORD.file(history))
    assert queue["state"] == "opened"
    assert queue["pending"] == []
    assert delivery_model.DELIVERY.file(
        delivery_model.delivery_path(history.stem)
    ).is_file()


def test_embedded_codex_delivery_keeps_steered_input_in_one_claim_turn(page_dir):
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "make this editable"},
    )
    prepared = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    codex_model.accept_codex_delivery(
        "hosted-thread", prepared.payload["id"], "app-turn"
    )
    claim_record = service_model.page_claim(page_dir)
    assert claim_record is not None
    first_turn = claim_record["turn"]

    second = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "also change the title"},
    )
    prepared = codex_model.prepare_codex_delivery(page_dir, harness)
    codex_model.accept_codex_delivery(
        "hosted-thread", prepared.payload["id"], "app-turn"
    )

    claim = service_model.page_claim(page_dir)
    state = page_state(page_dir)
    activity = state["activity"]
    interactions = {
        item["input"]: item
        for item in state["workflows"]
        if item.get("input") in {first["id"], second["id"]}
    }
    assert claim is not None
    assert claim["turn"] == first_turn
    # Both are in the claimant's one running turn, which takes them in.
    assert activity["state"] == "running"
    assert activity["counts"] == {
        "running": 0,
        "waiting": 2,
        "stalled": 0,
        "undelivered": 0,
    }
    assert all(
        (item["state"], item["reason"], item["taken_in"]) == ("waiting", None, True)
        for item in interactions.values()
    )


@pytest.mark.parametrize("ownership_transferred", [False, True])
def test_a_repeated_embedded_start_offers_the_same_input_afresh(
    page_dir, ownership_transferred
):
    """A start the host makes again, as after it died before App Server took the
    first, retires the first offer and captures the same input in a delivery of its
    own. Where the page has passed to another session, it refuses, and the first
    envelope still reads as it was."""
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "make this editable"},
    )
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    first = codex_model.prepare_codex_delivery(page_dir, harness)

    if ownership_transferred:
        with transaction_model.PageTransaction(page_dir) as page:
            page.take_claim(
                harness_base_model.EmbeddedHarness(
                    "successor", "Successor", os.getpid()
                )
            )
            successor = page.active_claim
        with pytest.raises(delivery_model.DeliveryRefused, match="no longer owns"):
            codex_model.prepare_codex_delivery(page_dir, harness)
        assert service_model.same_claim(service_model.page_claim(page_dir), successor)
        assert delivery_model.read_delivery(first.payload["id"]) == first.payload
        return

    second = codex_model.prepare_codex_delivery(page_dir, harness)

    assert second.payload["id"] != first.payload["id"]
    [(path, queue)] = codex_model.delivery_records("hosted-thread")
    assert path.stem == second.payload["id"]
    payload = files_model.read_json(
        delivery_model.DELIVERY.file(delivery_model.delivery_path(path.stem))
    )
    assert queue.state == "offering"
    assert [event["text"] for event in payload["batches"][0]["events"]] == [
        "make this editable"
    ]


def test_a_start_after_a_failed_one_asks_only_for_the_visitors_retry(page_dir):
    """A start App Server never took leaves its delivery unaccepted, and the website
    tells the visitor to send again. The next start asks for an answer to the
    comment they sent then, not to the one that failure answered, and the failed
    start's envelope still reads."""
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "first"},
    )
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    first_prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    first_payload = delivery_model.DELIVERY.file(
        delivery_model.delivery_path(first_prompt.payload["id"])
    )
    thread_model.post_reply(
        page_dir,
        {"parent": first["id"], "responds": first["id"]},
        "try again later",
        identity={"agent": "Leaf guide", "session": "website-agent"},
    )
    second = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "second"},
    )
    second_prompt = codex_model.prepare_codex_delivery(page_dir, harness)

    owed = codex_model.delivery_owed_updates(second_prompt.payload)
    assert [update["responds"] for update in owed] == [second["id"]]
    assert first_payload.is_file()


def test_embedded_codex_delivery_keeps_the_pages_complete_batch_in_log_order(page_dir):
    """An embedded delivery carries everything past the cursor, in log order: a page
    action ahead of a comment, input a reply already settled, and an event that owes no
    answer."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>', 1)
    )
    stamp_version(page_dir)
    action = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
    )
    settled = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "first"},
    )
    thread_model.post_reply(
        page_dir,
        {"parent": settled["id"], "responds": settled["id"]},
        "try again later",
        identity={"agent": "Leaf guide", "session": "website-agent"},
    )
    fresh = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "second"},
    )
    resolved = append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": settled["id"]},
    )

    codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )

    [(path, _queue)] = codex_model.delivery_records("hosted-thread")
    payload = files_model.read_json(
        delivery_model.DELIVERY.file(delivery_model.delivery_path(path.stem))
    )
    [batch] = payload["batches"]
    delivered_events = {event["id"]: event for event in batch["events"]}
    assert list(delivered_events) == [
        action["id"],
        settled["id"],
        fresh["id"],
        resolved["id"],
    ]
    assert batch["through_seq"] == resolved["seq"]
    assert "answer" not in delivered_events[settled["id"]]
    assert delivered_events[fresh["id"]]["answer"]["responds"] == fresh["id"]


def adapter_log(session_id: str) -> str:
    return codex_adapter_model.adapter_log_path(session_id).read_text(encoding="utf-8")


def current_codex_record(session_id: str) -> tuple[Path, dict]:
    current = [
        (path, epoch)
        for path, epoch in codex_records(session_id)
        if epoch["state"] == "collecting"
    ]
    assert len(current) == 1
    return current[0]


def test_a_delivery_and_its_codex_records_go_once_their_pages_do(
    claimed, capsys, tmp_path
):
    """Readable delivery records disappear once their pages do. Other versions'
    records survive every shared-directory scan as they were, because their
    sessions may still need them."""
    gone = tmp_path / "gone"

    def record(path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        cleanup_model.write_json(path, value)
        return path

    def another_shape(path):
        """Where a Leaf of another shape keeps the record `path` names."""
        return path.with_name(f"{path.stem}@999{path.suffix}")

    def envelope(delivery_id, page, file=delivery_model.DELIVERY.file):
        batch = {
            "page": str(page),
            "claim": None,
            "through_seq": 1,
            "threads": [],
            "handling": {},
            "events": [],
        }
        return record(
            file(delivery_model.delivery_path(delivery_id)),
            {
                "format": delivery_model.DELIVERY.format
                if file == delivery_model.DELIVERY.file
                else "leaf-delivery/999",
                "id": delivery_id,
                "created_at": 0,
                "acknowledge": None,
                "batches": [batch],
            },
        )

    kept = envelope("000000000000000a", claimed)
    retired = envelope("000000000000000b", gone)
    others = [
        envelope("000000000000000c", claimed, another_shape),
        envelope("0000000000000015", gone, another_shape),
    ]
    pageless = [
        record(
            delivery_model.DELIVERY.file(
                delivery_model.delivery_path("0000000000000012")
            ),
            {"format": delivery_model.DELIVERY.format, "batches": []},
        ),
        record(
            delivery_model.DELIVERY.file(
                delivery_model.delivery_path("0000000000000013")
            ),
            {"format": delivery_model.DELIVERY.format},
        ),
    ]
    held = {path: path.read_bytes() for path in others}
    serving(claimed, 1)
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "new input"}
    )
    assert session_model.cmd_wait(claimed) == 0
    payload, _, _ = delivered(capsys)
    frozen = delivery_model.DELIVERY.file(delivery_model.delivery_path(payload["id"]))
    assert kept.exists() and frozen.exists() and retired.exists()
    delivery_model.retire_gone_deliveries()
    assert kept.exists() and frozen.exists()
    assert not retired.exists()
    assert all(path.exists() for path in pageless)

    def task_record(delivery_id, page, **fields):
        return {
            "format": codex_model.RECORD.format,
            "state": "queued",
            "created_at": 0,
            "pending": [],
            "batches": [
                {
                    "page": str(page),
                    "session": "t",
                    "events": [{"id": "captured", "seq": 1}],
                }
            ],
            **fields,
        }

    for identity, page in (
        ("000000000000000d", claimed),
        ("000000000000000e", gone),
        ("000000000000000f", gone),
        ("0000000000000011", claimed),
    ):
        envelope(identity, page)
    task = codex_model.RECORD.file
    live = record(
        task(codex_model.record_path("t", "000000000000000d")),
        task_record("d", claimed),
    )
    stale = record(
        task(codex_model.record_path("t", "000000000000000e")), task_record("e", gone)
    )
    history = live.parent / "history"
    archived_gone = record(task(history / "0000000f.json"), task_record("f", gone))
    archived_other = record(
        task(history / "00000010.json"),
        {"format": codex_model.RECORD.format, "batches": []},
    )
    archived_incomplete = record(
        task(history / "00000012.json"), {"format": codex_model.RECORD.format}
    )
    archived_kept = record(task(history / "00000011.json"), task_record("g", claimed))
    archived_foreign = record(
        another_shape(history / "00000014.json"),
        task_record("h", gone, format="leaf-codex-delivery/999"),
    )
    held[archived_foreign] = archived_foreign.read_bytes()
    with cleanup_model.flocked(codex_state_model.delivery_lock_path("t")):
        assert codex_model.delivery_records("t") == []
        assert not stale.exists()
    assert sorted(history.iterdir()) == sorted(
        [
            history / live.name,
            archived_kept,
            archived_other,
            archived_incomplete,
            archived_foreign,
        ]
    )
    assert not archived_gone.exists()
    codex_model.retire_gone_task_records()
    assert all(
        path.exists() for path in (archived_kept, archived_other, archived_incomplete)
    )
    assert {path: path.read_bytes() for path in held} == held


def test_codex_drops_a_record_whose_delivery_it_cannot_read(page_dir):
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hello"}
    )
    with transaction_model.PageTransaction(page_dir) as transaction:
        append_batch_result_2 = codex_model.append_batch(
            "handling-test", page_dir, transaction, transaction.events
        )
        assert append_batch_result_2 is not None
        path, _, _ = append_batch_result_2
    record_3 = codex_model.read_record(path)
    assert isinstance(record_3, (codex_model.Collecting, codex_model.Offering))
    payload = codex_model.offer_delivery(path, record_3).payload
    # The envelope is one a Leaf of another shape froze.
    envelope = delivery_model.delivery_path(payload["id"])
    delivery_model.DELIVERY.remove(envelope)
    cleanup_model.write_json(
        envelope.with_name(f"{envelope.stem}@999{envelope.suffix}"),
        {**payload, "format": "leaf-delivery/999"},
    )
    with pytest.raises(Refused, match="another Leaf version as leaf-delivery/999"):
        delivery_model.read_delivery(payload["id"])
    assert codex_model.delivery_records("handling-test") == []


def test_codex_ack_leaves_input_for_the_new_page_owner(page_dir):
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "accepted", "author": "user", "text": "hi"},
    )
    delivered = events_model.read_events(page_dir)[-1]
    successor = record_claim(page_dir, id="successor", harness="codex", agent="Codex")
    with transaction_model.PageTransaction(page_dir) as page:
        assert codex_adapter_model.capture_batch("original", page, [delivered])
    epoch_path, epoch = current_codex_record("original")
    record_4 = codex_model.read_record(epoch_path)
    assert isinstance(record_4, (codex_model.Collecting, codex_model.Offering))
    codex_model.offer_delivery(epoch_path, record_4)
    epoch = files_model.read_json(codex_model.RECORD.file(epoch_path))
    epoch.update(state="queued", pending=list(range(len(epoch["batches"]))))
    cleanup_model.write_json(codex_model.RECORD.file(epoch_path), epoch)
    batch = epoch["batches"][0]

    codex_model.finish_codex_batch(
        epoch_path, 0, batch, codex_model.Accepted(0, (batch,), (0,))
    )
    codex_model.finish_codex_batch(
        epoch_path, 0, batch, codex_model.Accepted(0, (batch,), (0,))
    )

    assert acknowledged_through(page_dir) == 0
    assert service_model.page_claim(page_dir) == successor
    pickups = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert pickups == []


@pytest.mark.parametrize(
    ("leaving", "confirmed"),
    [("restart", True), ("transfer", False), ("end", False)],
)
def test_a_codex_ack_holds_while_the_claim_still_names_its_session(
    page_dir, codex_loop, leaving, confirmed
):
    """A restart's new generation leaves the claim naming an older one of the same
    session, and the ack still lands. Another session's claim or the session's
    end lets the page go, and the batch retires without advancing the cursor."""
    codex_loop(page_dir)
    event = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Taken"}
    )
    directory = codex_state_model.delivery_dir("codex-thread")
    directory.mkdir(parents=True)
    cleanup_model.write_json(
        codex_model.RECORD.file(directory / "aaaaaaaaaaaaaaaa.json"),
        {
            "format": codex_model.RECORD.format,
            "state": "queued",
            "created_at": 1,
            "pending": [0],
            "batches": [
                {
                    "page": str(page_dir),
                    "session": "codex-thread",
                    "threads": [],
                    "events": [event],
                }
            ],
        },
    )
    with transaction_model.PageTransaction(page_dir) as transaction:
        batch = delivery_model.batch_data(page_dir, transaction, [event])
    delivery_model.freeze_delivery([batch], delivery_id="aaaaaaaaaaaaaaaa")
    if leaving == "restart":
        sessions_model.ensure_session("codex-thread", {"pid": os.getppid()})
    elif leaving == "transfer":
        record_claim(page_dir, id="successor", harness="codex", agent="Codex")
    else:
        sessions_model.end_session("codex-thread")
    with transaction_model.PageTransaction(page_dir) as page:
        assert page.active_claim is None or leaving == "transfer"

    assert codex_model.recover_codex_acks("codex-thread")
    assert not codex_records("codex-thread")
    assert acknowledged_through(page_dir) == (event["seq"] if confirmed else 0)
    assert [
        pickup["events"]
        for pickup in events_model.read_events(page_dir)
        if pickup["kind"] == "pickup"
    ] == ([[event["id"]]] if confirmed else [])


def test_a_reinitialized_page_does_not_starve_later_codex_acks(tmp_path):
    replaced = tmp_path / "a-replaced-page"
    kept = tmp_path / "z-kept-page"
    for page, event_id in ((replaced, "old"), (kept, "kept")):
        vendoring_model.cmd_init(page)
        record_claim(page, id="codex-thread", harness="codex", agent="Codex")
        append_carried_log_record(
            page,
            # A page error owes no reply, so both pages' inputs share one record,
            # which carries at most one.
            {
                "kind": "error",
                "id": event_id,
                "author": "page",
                "text": "TypeError: x is undefined",
            },
        )
        delivered = events_model.read_events(page)[-1]
        with transaction_model.PageTransaction(page) as transaction:
            assert codex_adapter_model.capture_batch(
                "codex-thread", transaction, [delivered]
            )
    epoch_path, epoch = current_codex_record("codex-thread")
    record_5 = codex_model.read_record(epoch_path)
    assert isinstance(record_5, (codex_model.Collecting, codex_model.Offering))
    codex_model.offer_delivery(epoch_path, record_5)
    epoch = files_model.read_json(codex_model.RECORD.file(epoch_path))
    epoch.update(state="queued", pending=list(range(len(epoch["batches"]))))
    cleanup_model.write_json(codex_model.RECORD.file(epoch_path), epoch)

    shutil.rmtree(replaced)
    vendoring_model.cmd_init(replaced)
    append_carried_log_record(
        replaced,
        {
            "kind": "comment",
            "id": "replacement",
            "author": "user",
            "text": "new page",
        },
    )

    assert codex_model.recover_codex_acks("codex-thread")
    assert files_model.read_json(codex_model.RECORD.file(epoch_path))["pending"] == [1]
    assert codex_model.recover_codex_acks("codex-thread")

    history = codex_model.RECORD.file(epoch_path.parent / "history" / epoch_path.name)
    assert files_model.read_json(history)["pending"] == []
    assert acknowledged_through(kept) == 1
    pickups = [
        event for event in events_model.read_events(kept) if event["kind"] == "pickup"
    ]
    assert [pickup["events"] for pickup in pickups] == [["kept"]]


def test_a_codex_adapter_retiring_with_no_page_leaves_only_records_a_page_needs(
    monkeypatch, tmp_path
):
    """Retiring removes readable records whose pages are gone and its own log.
    A persistent page's records survive, and stable coordination files stay unheld
    for the next holder."""
    # The suite's hook marks (`isolated_session`) are not records this test makes.
    for session in HOOKED_SESSIONS:
        sessions_model.SESSION_RUNTIME.remove(
            cleanup_model.session_file(session, sessions_model.RUNTIME_SUFFIX)
        )
    monkeypatch.setattr(codex_run_model, "held_pages", lambda _session: [])
    monkeypatch.setattr(codex_run_model, "check_queue_command", lambda _path: None)
    persistent = tmp_path / "persistent"
    persistent.mkdir()
    for task, page, identity in (
        ("ended-task", tmp_path / "gone", "dddddddddddddddd"),
        ("codex-thread", persistent, "eeeeeeeeeeeeeeee"),
    ):
        delivery_model.delivery_path(identity).parent.mkdir(parents=True, exist_ok=True)
        delivery_model.DELIVERY.write(
            delivery_model.delivery_path(identity),
            {
                "id": identity,
                "created_at": 0,
                "acknowledge": None,
                "batches": [
                    {
                        "page": str(page),
                        "claim": None,
                        "through_seq": 1,
                        "threads": [],
                        "handling": {},
                        "events": [],
                    }
                ],
            },
        )
        path = codex_model.record_path(task, identity)
        path.parent.mkdir(parents=True)
        cleanup_model.write_json(
            codex_model.RECORD.file(path),
            {
                "format": codex_model.RECORD.format,
                "state": "queued",
                "created_at": 0,
                "pending": [],
                "batches": [
                    {
                        "page": str(page),
                        "session": task,
                        "events": [{"id": "delivered", "seq": 1}],
                    }
                ],
            },
        )
    codex_adapter_model.adapter_log_path("codex-thread").write_text("started\n")

    assert codex_run_model.run_adapter(CODEX_TASK, "codex") == 0
    kept = codex_state_model.delivery_dir("codex-thread")
    assert not codex_state_model.delivery_dir("ended-task").exists()
    assert not codex_adapter_model.adapter_log_path("codex-thread").exists()
    coordination = [
        path for path in cleanup_model.sessions_home().iterdir() if path != kept
    ]
    assert leases_model.adapter_lease_path("codex-thread") in coordination
    assert all(
        path.is_file() and not leases_model.lock_is_held(path) for path in coordination
    )
    assert [path.name for path in kept.rglob("*.json")] == [
        codex_model.RECORD.file(kept / "eeeeeeeeeeeeeeee.json").name
    ]


def test_an_adapter_that_cannot_reach_its_queue_releases_its_leases(monkeypatch):
    """A failed start keeps the original error and releases both listening proofs."""

    def unsupported(_path):
        raise Refused("queue unsupported")

    monkeypatch.setattr(codex_run_model, "check_queue_command", unsupported)
    with pytest.raises(Refused, match="queue unsupported"):
        codex_run_model.run_adapter(CODEX_TASK, "codex")
    assert not leases_model.adapter_is_live(CODEX_TASK.session)
    assert not leases_model.wait_is_live(None, CODEX_TASK.session)


class _NextPass(BaseException):
    """Ends an adapter's loop from inside its retry boundary, which catches only
    `Exception`."""


@pytest.mark.parametrize("replaced", [True, False], ids=["replaced", "unchanged"])
def test_an_adapter_hands_its_task_to_the_copy_codex_puts_in_its_place(
    monkeypatch, tmp_path, installed_copy, replaced
):
    """Codex replaces its copy by moving it aside and renaming a new one into its
    path. The adapter the old copy started reads no page after that: it starts its
    successor through the new copy's launcher once its own leases are gone, while it
    holds the start lock that keeps a claim from starting another adapter meanwhile,
    and tries again when the successor refuses. An unreplaced copy goes on."""
    root = tmp_path / "plugins" / "cache" / "leaf" / "leaf" / "local"
    for directory in (".git", ".venv"):
        (root / directory).mkdir(parents=True)
    installed_copy(root)
    monkeypatch.setattr(codex_run_model, "check_queue_command", lambda _path: None)
    monkeypatch.setattr(
        codex_run_model, "held_pages", lambda _session: [tmp_path / "page"]
    )
    monkeypatch.setattr(codex_run_model, "retry_delay", lambda _failures: 0)
    passes = itertools.count()

    def maybe_replace(_session):
        if next(passes):
            if replaced:
                pytest.fail("the adapter went on after Codex replaced its copy")
            raise _NextPass
        if replaced:
            root.rename(tmp_path / "replaced")
            (root / ".git").mkdir(parents=True)
        return True

    monkeypatch.setattr(codex_model, "recover_codex_acks", maybe_replace)
    refusals = iter([Refused("the new copy's adapter could not reach Codex")])
    started = []

    @contextmanager
    def starting(arguments, *, harness, launcher, **_options):
        start_lock = codex_adapter_model.adapter_start_lock_path(harness.session)
        assert leases_model.lock_is_held(start_lock)
        assert not leases_model.adapter_is_live(harness.session)
        assert not leases_model.wait_is_live(None, harness.session)
        started.append((arguments, launcher))
        if refusal := next(refusals, None):
            raise refusal
        yield {}

    monkeypatch.setattr(codex_adapter_model, "starting_detached", starting)
    if not replaced:
        with pytest.raises(_NextPass):
            codex_run_model.run_adapter(CODEX_TASK, "codex")
        assert started == []
        return
    assert codex_run_model.run_adapter(CODEX_TASK, "codex") == 0
    launcher = (root / "bin" / "leaf").resolve()
    task = harness_model.harness_argument(CODEX_TASK)
    arguments = ["codex", "run", "--codex-path", "codex", "--harness", task]
    assert started == [(arguments, launcher)] * 2


def test_an_adapter_a_hook_left_is_the_only_one_starting(tmp_path):
    """A hook out of time leaves the task's adapter to finish starting. The next hook
    finds it on its way and starts no other."""
    program, answering = tmp_path / "codex", tmp_path / "answering"
    program.write_text(f"#!/bin/sh\nuntil [ -e '{answering}' ]; do sleep 0.05; done\n")
    program.chmod(0o755)
    harness = codex_harness_model.CodexHarness("codex-thread", "Codex")
    lock_path = codex_adapter_model.adapter_start_lock_path(harness.session)
    others = psutil.Process().children()

    def begin():
        with cleanup_model.flocked_for_start(lock_path, deadline=0) as lock:
            codex_adapter_model.start_adapter(harness, str(program), None, lock, 0)

    with pytest.raises(StillStarting):
        begin()
    for _ in range(2):
        with pytest.raises(TimeoutError):
            begin()
    [left] = [p for p in psutil.Process().children() if p not in others]
    answering.touch()
    # It holds no page, so it retires once it has started.
    left.wait(STATED_TIMEOUT)
    with cleanup_model.flocked_for_start(lock_path, deadline=0):
        pass


@pytest.mark.parametrize("delivery_hook", ["PostToolUse", "Stop"])
def test_codex_tool_hook_delivers_into_the_running_turn_once(
    page_dir, codex_loop, capsys, monkeypatch, delivery_hook
):
    """Hook completion offers input; its actual read proves same-turn pickup.

    The idle queue never takes an already-read pointer, and parallel tool hooks
    cannot recapture its unacknowledged events or emit it twice.
    """
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    assert not capsys.readouterr().out
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Keep the existing layout"},
    )
    queued = []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": delivery_hook,
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    output = json.loads(capsys.readouterr().out)
    context = (
        output["reason"]
        if delivery_hook == "Stop"
        else output["hookSpecificOutput"]["additionalContext"]
    )
    [(path, record)] = codex_records("codex-thread")
    inline = delivery_model.inline_delivery(context)
    assert inline is not None
    envelope, after = inline
    if delivery_hook == "Stop":
        assert "no delivery adapter" in after
    else:
        assert after == ""
    assert envelope == delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
    assert envelope["ack"] == "required"
    assert envelope["acknowledge"] == delivery_model.pointer_acknowledgement(path.stem)
    assert envelope["batches"][0]["events"][0]["id"] == comment["id"]
    assert (record["state"], record["turn"]) == ("hook", "user-turn")
    assert not any(
        event["kind"] == "pickup" for event in events_model.read_events(page_dir)
    )
    # Outside the owning task, default read refuses while `--no-ack` leaves the offer.
    monkeypatch.delenv("CODEX_THREAD_ID")
    with pytest.raises(Refused, match="no longer owns"):
        delivery_ack_model.cmd_delivery_read(path.stem)
    delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
    assert codex_records("codex-thread")[0][1]["state"] == "hook"
    monkeypatch.setenv("CODEX_THREAD_ID", "codex-thread")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    assert not capsys.readouterr().out
    assert len(codex_records("codex-thread")) == 1
    delivery_ack_model.cmd_delivery_ack(path.stem)
    [pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert (pickup["phase"], pickup["session"], pickup["turn"]) == (
        "opened",
        "codex-thread",
        "user-turn",
    )
    sessions_model.close_session_turn("codex-thread", "user-turn")
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert not queued


def test_a_codex_stop_hands_late_input_into_the_turn_its_adapter_would_follow(
    page_dir, codex_loop, capsys, monkeypatch
):
    """While the adapter runs, a comment that arrives as the turn ends goes into that
    turn through Stop: the turn the adapter's queue would open instead begins on a
    pointer Codex shows as the user's own message, so the adapter queues nothing. A
    task that waits with `leaf wait` has nothing to open a later turn, so its Stop
    hands the comment over too
    (`test_codex_tool_hook_delivers_into_the_running_turn_once`)."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    waiter = _watched(page_dir)
    adapter = adapter_lease("codex-thread")
    sessions_model.record_hook_seen("codex-thread")
    queued = []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )
    try:
        comment = append_carried_log_record(
            page_dir, {"kind": "comment", "author": "user", "text": "And the footer?"}
        )
        # The adapter's watch collects it as it arrives, and holds it back while
        # the running turn's hooks may still offer it.
        with transaction_model.PageTransaction(page_dir) as transaction:
            codex_model.append_batch("codex-thread", page_dir, transaction, [comment])
        assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "Stop",
                "session_id": "codex-thread",
                "turn_id": "user-turn",
            },
        )
        answer = json.loads(capsys.readouterr().out)
        assert answer["decision"] == "block"
        envelope = inlined(answer["reason"])
        assert [event["id"] for event in envelope["batches"][0]["events"]] == [
            comment["id"]
        ]
        turn_record_2 = sessions_model.session_record("codex-thread")
        assert turn_record_2 is not None
        assert not turn_record_2["turn_closed"]
        assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
        delivery_ack_model.cmd_delivery_ack(envelope["id"])
        [pickup] = [
            event
            for event in events_model.read_events(page_dir)
            if event["kind"] == "pickup"
        ]
        assert (pickup["phase"], pickup["turn"], pickup["events"]) == (
            "opened",
            "user-turn",
            [comment["id"]],
        )
        assert not queued
    finally:
        adapter.close()
        leases_model.release_lease(waiter)


@pytest.mark.parametrize("delivery_hook", ["PostToolUse", "Stop"])
def test_codex_hook_keeps_oversized_input_whole_for_its_reader(
    page_dir, codex_loop, capsys, delivery_hook
):
    """Codex's native preview must never replace a complete delivery in context."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    waiter = _watched(page_dir)
    adapter = adapter_lease("codex-thread")
    text = "Long input\n" + "漢" * 4000
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": text}
    )
    try:
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": delivery_hook,
                "session_id": "codex-thread",
                "turn_id": "user-turn",
            },
        )
        output = json.loads(capsys.readouterr().out)
        context = (
            output["reason"]
            if delivery_hook == "Stop"
            else output["hookSpecificOutput"]["additionalContext"]
        )
        [(path, record)] = codex_records("codex-thread")
        assert record["state"] == "hook"
        assert context == delivery_model.pointer_context(
            delivery_model.read_delivery(path.stem)
        )
        assert acknowledged_through(page_dir) == 0
        reading = delivery_ack_model.cmd_delivery_read(path.stem)
        assert reading["ack"] == "confirmed"
        assert reading["batches"][0]["events"][0]["text"] == text
        assert not codex_records("codex-thread")
    finally:
        adapter.close()
        leases_model.release_lease(waiter)


@pytest.mark.parametrize("delivery_hook", ["PostToolUse", "Stop"])
def test_codex_hooks_leave_collected_input_after_ownership_transfers(
    page_dir, codex_loop, capsys, delivery_hook
):
    """A collecting delivery stays inactive after its task loses its last page."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "active")
    event = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Keep the decision"}
    )
    with transaction_model.PageTransaction(page_dir) as tx:
        codex_model.append_batch("codex-thread", page_dir, tx, [event])
    record_claim(page_dir, id="successor", harness="codex", agent="Codex")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": delivery_hook,
            "session_id": "codex-thread",
            "turn_id": "active",
        },
    )
    assert not capsys.readouterr().out
    assert codex_records("codex-thread")[0][1]["state"] == "collecting"
    turn_record_3 = sessions_model.session_record("codex-thread")
    assert turn_record_3 is not None
    assert bool(turn_record_3["turn_closed"]) == (delivery_hook == "Stop")


def test_codex_hook_pointer_read_cannot_move_its_offer_to_a_newer_turn(
    page_dir, codex_loop, capsys
):
    """The ack proves the reserved turn, rather than whichever turn reads later."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "offered")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Keep the decision"}
    )
    hooks_model.cmd_hook(
        "codex",
        {"hook_event_name": "Stop", "session_id": "codex-thread", "turn_id": "offered"},
    )
    capsys.readouterr()
    [(path, _)] = codex_records("codex-thread")
    sessions_model.prompt_turn("codex-thread", "newer")
    delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
    with pytest.raises(Refused, match="receiving turn"):
        delivery_ack_model.cmd_delivery_read(path.stem)
    with pytest.raises(delivery_model.DeliveryRefused, match="receiving turn"):
        delivery_ack_model.cmd_delivery_ack(path.stem)
    assert codex_records("codex-thread")[0][1]["state"] == "hook"
    assert not any(e["kind"] == "pickup" for e in events_model.read_events(page_dir))


@pytest.mark.parametrize(
    ("delivery_hook", "prior_step"),
    [("PostToolUse", True), ("Stop", True), ("Stop", False)],
)
def test_codex_resume_without_input_delivers_in_its_first_hook(
    page_dir, codex_loop, capsys, monkeypatch, tmp_path, delivery_hook, prior_step
):
    """Native turn starts cover resumes that produce no UserPromptSubmit hook.

    The watcher reads that start before reserving the queue, even while the
    resumed turn's first command is running or its first boundary is Stop. Late
    old callbacks and transcript lag cannot replace that provider identity or
    reopen a closed one.
    """
    codex_loop(page_dir)
    source = tmp_path / "rollout.jsonl"
    source.write_text(
        json.dumps({"type": "session_meta", "payload": {"id": "codex-thread"}}) + "\n"
    )

    def append(kind, turn, *, partial=False):
        line = json.dumps(
            {
                "type": "event_msg",
                "timestamp": cleanup_model.now_iso(),
                "payload": {"type": kind, "turn_id": turn},
            }
        )
        with source.open("a") as stream:
            stream.write(line if partial else line + "\n")

    append("task_started", "prior")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "UserPromptSubmit",
            "session_id": "codex-thread",
            "turn_id": "prior",
            "transcript_path": str(source),
        },
    )
    capsys.readouterr()
    if prior_step:
        sessions_model.record_hook_seen("codex-thread")
    with source.open("a") as stream:
        stream.write(
            json.dumps({"type": "response_item", "payload": {"output": "x" * 150_000}})
            + "\n"
        )
    append("turn_aborted", "prior")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "Interrupt",
            "session_id": "codex-thread",
            "turn_id": "prior",
        },
    )
    capsys.readouterr()
    append("task_started", "resumed", partial=True)
    before = sessions_model.session_record("codex-thread")
    assert codex_transcript_model.sync_transcript_turn("codex-thread") == before
    with source.open("a") as stream:
        stream.write("\n")
    # Hooks start cold in separate processes; their ordering proof must also
    # work without the resident adapter's earlier source reading.
    codex_transcript_model.transcript_turns.cache_clear()
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "Keep the earlier decision",
        },
    )
    monkeypatch.setattr(
        codex_adapter_model,
        "queue_delivery",
        lambda *_: pytest.fail("resumed turn was queued"),
    )
    if prior_step:
        assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
        turn_record_4 = sessions_model.session_record("codex-thread")
        assert turn_record_4 is not None
        assert turn_record_4["turn"] == "resumed"
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "prior",
        },
    )
    assert not capsys.readouterr().out
    waiter = _watched(page_dir)
    adapter = adapter_lease("codex-thread")
    try:
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": delivery_hook,
                "session_id": "codex-thread",
                "turn_id": "resumed",
            },
        )
    finally:
        adapter.close()
        leases_model.release_lease(waiter)
    offer = json.loads(capsys.readouterr().out)
    [(path, _)] = codex_records("codex-thread")
    context = delivery_model.inline_context(
        delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
    )
    if delivery_hook == "Stop":
        assert offer == {"decision": "block", "reason": context}
    else:
        assert offer["hookSpecificOutput"]["additionalContext"] == context
    turn_record_5 = sessions_model.session_record("codex-thread")
    assert turn_record_5 is not None
    assert turn_record_5["turn_closed"] is None
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    delivery_ack_model.cmd_delivery_read(path.stem)
    [pickup] = [e for e in events_model.read_events(page_dir) if e["kind"] == "pickup"]
    assert (pickup["phase"], pickup["turn"], pickup["events"]) == (
        "opened",
        "resumed",
        [comment["id"]],
    )
    append("task_complete", "prior")
    sync_transcript_turn_result = codex_transcript_model.sync_transcript_turn(
        "codex-thread"
    )
    assert sync_transcript_turn_result is not None
    assert sync_transcript_turn_result["turn_closed"] is None
    append("task_complete", "resumed")
    codex_transcript_model.transcript_turns.cache_clear()
    closed = codex_transcript_model.sync_transcript_turn("codex-thread")
    assert closed is not None
    assert closed["turn_closed"] is not None
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "resumed",
        },
    )
    assert sessions_model.session_record("codex-thread") == closed
    # A newer prompt can precede its native transcript append.
    newest = sessions_model.prompt_turn("codex-thread", "newest")
    codex_transcript_model.transcript_turns.cache_clear()
    assert codex_transcript_model.sync_transcript_turn("codex-thread") == newest
    foreign = tmp_path / "other.jsonl"
    foreign.write_text(source.read_text().replace('"codex-thread"', '"other-session"'))
    assert (
        codex_transcript_model.sync_transcript_turn("codex-thread", foreign) == newest
    )
    # Replacing the source with an earlier prefix is another lagging reading,
    # rather than proof that the new prompt ended or moved backwards.
    source.write_text("\n".join(source.read_text().splitlines()[:2]) + "\n")
    assert codex_transcript_model.sync_transcript_turn("codex-thread") == newest


def test_codex_tool_hook_reads_a_quiet_page_without_the_page_model(
    page_dir, codex_loop
):
    """Codex runs its tool hook after every tool call, so where the task's page holds
    no new input the hook reads the claim, the log and the delivery records without
    importing the page model and its validators, which cost about 70 ms of CPU a
    call (measured on macOS). Input to deliver may import them, as may the status
    check each renewal interval (`sessions.take_status_check`), which this
    session made a moment ago."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    assert sessions_model.take_status_check("codex-thread")
    program = """
from leaf.commands.hooks import cmd_hook

cmd_hook(
    "codex",
    {"hook_event_name": "PostToolUse", "session_id": "codex-thread", "turn_id": "user-turn"},
)
"""
    offered, imported = fresh_imports(program)
    assert offered == ""
    assert unlisted_dependencies(imported, EVERY_TURN_DEPENDENCIES) == {}
    # The same process does reach the page: a comment is offered to the turn.
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Keep the existing layout"},
    )
    offer, _ = fresh_imports(program)
    assert json.loads(offer)["hookSpecificOutput"]["hookEventName"] == "PostToolUse"


def test_codex_tool_hook_offers_only_what_the_cursor_has_not_passed(
    page_dir, codex_loop, capsys
):
    """A comment the adapter queued as the task's next message, which its ack
    passed, is the queue's: the running turn's tool hook offers the newer comment
    alone, never the queued one again beside it."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    queued = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "First, queued"}
    )
    with transaction_model.PageTransaction(page_dir) as page:
        [event] = [e for e in page.events if e["id"] == queued["id"]]
        delivery_model.record_pickup(
            page, [event], phase="queued", session="codex-thread", turn=None
        )
        delivery_model.record_ack(page, event["seq"])
    newer = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Second, new"}
    )
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert [
        event["id"]
        for batch in inlined(context)["batches"]
        for event in batch["events"]
    ] == [newer["id"]]


def test_codex_tool_hook_reminds_the_task_of_a_status_line_left_standing(
    page_dir, codex_loop, capsys
):
    """Codex's tool hook carries the same reminder Claude Code's tool batches do
    (`hook_transport.status_reminders`) when the task's status line has stood a
    renewal interval."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    stood = datetime.now().astimezone() - timedelta(minutes=3)
    declare_work(
        page_dir,
        "reading the traces",
        ts=stood.isoformat(timespec="seconds"),
        session="codex-thread",
        turn="user-turn",
    )
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    output = json.loads(capsys.readouterr().out)
    assert (
        '"reading the traces" for 3 min'
        in (output["hookSpecificOutput"]["additionalContext"])
    )


def test_a_page_claimed_mid_turn_keeps_its_first_comment_for_the_tool_hook(
    page_dir, codex_loop, capsys, monkeypatch
):
    """Capture before the first page-bound tool hook still delivers in this turn."""
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "UserPromptSubmit",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    codex_loop(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Change this before finishing"},
    )
    with transaction_model.PageTransaction(page_dir) as page:
        assert codex_adapter_model.capture_batch("codex-thread", page, [comment])
    queued = []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert not queued
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    [(path, record)] = codex_records("codex-thread")
    assert inlined(
        json.loads(capsys.readouterr().out)["hookSpecificOutput"]["additionalContext"]
    ) == delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
    assert (record["state"], record["turn"]) == ("hook", "user-turn")
    delivery_ack_model.cmd_delivery_read(path.stem)
    [pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert (pickup["phase"], pickup["turn"], pickup["events"]) == (
        "opened",
        "user-turn",
        [comment["id"]],
    )


def _comment_before_the_first_tool_step(
    page_dir, codex_loop, monkeypatch, tmp_path, observed
):
    """A comment captured while a queue adapter's task runs a turn whose first tool
    step hasn't come, with the pointers the adapter has queued and a function that
    appends a turn's start or end to the task's Codex transcript.

    `observed` is how Leaf learned the turn started: its prompt hook, or, where no
    hook has run yet since an earlier instance ended, as when the desktop app has
    unloaded an idle chat (`sessions.end_harness_instance`), Codex's transcript, which
    that earlier instance's hooks named."""
    codex_loop(page_dir)
    source = tmp_path / "rollout.jsonl"
    source.write_text(
        json.dumps({"type": "session_meta", "payload": {"id": "codex-thread"}}) + "\n"
    )

    def append(kind: str, turn: str) -> None:
        line = {
            "type": "event_msg",
            "timestamp": cleanup_model.now_iso(),
            "payload": {"type": kind, "turn_id": turn},
        }
        with source.open("a") as stream:
            stream.write(json.dumps(line) + "\n")

    def prompt(turn: str) -> None:
        append("task_started", turn)
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "UserPromptSubmit",
                "session_id": "codex-thread",
                "turn_id": turn,
                "transcript_path": str(source),
            },
        )

    if observed == "prompt":
        prompt("user-turn")
    else:
        prompt("earlier-turn")
        append("task_complete", "earlier-turn")
        codex_transcript_model.sync_transcript_turn("codex-thread")
        sessions_model.SESSION_RUNTIME.remove(
            cleanup_model.session_file("codex-thread", sessions_model.RUNTIME_SUFFIX)
        )
        append("task_started", "user-turn")
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Rename the column"}
    )
    with transaction_model.PageTransaction(page_dir) as page:
        assert codex_adapter_model.capture_batch("codex-thread", page, [comment])
    queued = []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    turn_record_6 = sessions_model.session_record("codex-thread")
    assert turn_record_6 is not None
    assert turn_record_6["turn"] == "user-turn"
    assert not queued
    return comment, queued, append


@pytest.mark.parametrize(
    ("observed", "boundary"),
    [("prompt", "PostToolUse"), ("prompt", "Stop"), ("transcript", "PostToolUse")],
)
def test_a_comment_before_a_turns_first_tool_step_enters_that_turn(
    page_dir, codex_loop, capsys, monkeypatch, tmp_path, observed, boundary
):
    """On the queue route the adapter leaves a running turn's input to its hooks
    from the turn's start, so a comment that arrives before the first tool step
    enters at that step, or at Stop in a turn that runs none, rather than opening
    a turn of its own on a message in the user's name. That holds where the
    transcript shows the turn before its prompt hook has run."""
    lease = adapter_lease("codex-thread")
    try:
        comment, queued, _ = _comment_before_the_first_tool_step(
            page_dir, codex_loop, monkeypatch, tmp_path, observed
        )
        capsys.readouterr()
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": boundary,
                "session_id": "codex-thread",
                "turn_id": "user-turn",
            },
        )
        [(path, record)] = codex_records("codex-thread")
        assert (record["state"], record["turn"]) == ("hook", "user-turn")
        assert capsys.readouterr().out
        delivery_ack_model.cmd_delivery_ack(path.stem)
        assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
        assert not queued
        [pickup] = [
            event
            for event in events_model.read_events(page_dir)
            if event["kind"] == "pickup"
        ]
        assert (pickup["phase"], pickup["turn"], pickup["events"]) == (
            "opened",
            "user-turn",
            [comment["id"]],
        )
    finally:
        leases_model.release_lease(lease)


def test_a_comment_left_to_a_turn_whose_hooks_never_run_is_queued_as_it_ends(
    page_dir, codex_loop, monkeypatch, tmp_path
):
    """A turn whose hooks never run still ends in Codex's transcript, which the
    queue adapter reads, so the comment it held back is queued then, when a
    pointer queued at once would have opened its own turn too."""
    comment, queued, append = _comment_before_the_first_tool_step(
        page_dir, codex_loop, monkeypatch, tmp_path, "transcript"
    )
    append("task_complete", "user-turn")
    assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert len(queued) == 1
    [pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert (pickup["phase"], pickup["events"]) == ("queued", [comment["id"]])


@pytest.mark.parametrize("ending", ["Stop", "Interrupt"])
def test_a_codex_ending_closes_a_page_claimed_before_its_first_tool_hook(
    page_dir, codex_loop, capsys, ending, monkeypatch
):
    """No step-hook completion is needed to end a page acquired mid-turn."""
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "UserPromptSubmit",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    monkeypatch.setattr(
        codex_harness_model.CodexHarness, "owner", lambda self: {"pid": os.getpid()}
    )
    with transaction_model.PageTransaction(page_dir) as page:
        page.take_claim(harness_model.session_harness())
    claim_record_2 = service_model.page_claim(page_dir)
    assert claim_record_2 is not None
    assert claim_record_2["turn"] == "user-turn"
    # A preview owes no watcher, so Stop may end without a watcher lease.
    PREVIEW.file(page_dir / "preview.json").write_text("{}")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": ending,
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    assert not capsys.readouterr().out
    claim_record_3 = service_model.page_claim(page_dir)
    assert claim_record_3 is not None
    assert claim_record_3["turn_closed"]
    claim_record_4 = service_model.page_claim(page_dir)
    assert claim_record_4 is not None
    assert claim_record_4["turn"] == "user-turn"
    assert sessions_model.turn_closed(sessions_model.session_record("codex-thread"))
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    assert not capsys.readouterr().out
    claim_record_5 = service_model.page_claim(page_dir)
    assert claim_record_5 is not None
    assert claim_record_5["turn_closed"]
    claim_record_6 = service_model.page_claim(page_dir)
    assert claim_record_6 is not None
    assert claim_record_6["turn"] == "user-turn"


def test_a_late_codex_tool_hook_cannot_replace_a_newer_turn(page_dir, codex_loop):
    """An old async callback neither captures input nor reopens its ended turn."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "old-turn")
    old = sessions_model.session_record("codex-thread")
    sessions_model.close_session_turn("codex-thread", "old-turn")
    sessions_model.close_session_turn("codex-thread", "old-turn")
    sessions_model.prompt_turn("codex-thread", "new-turn")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "For the new turn"}
    )
    assert codex_model.offer_hook_delivery("codex-thread", old) == (None, old)
    sessions_model.close_session_turn("codex-thread", "old-turn")
    claim_record_7 = service_model.page_claim(page_dir)
    assert claim_record_7 is not None
    assert claim_record_7["turn"] == "new-turn"
    assert sessions_model.turn_open(sessions_model.session_record("codex-thread"))
    assert not codex_records("codex-thread")


def test_a_codex_tool_step_wins_a_queue_offer_based_on_stale_activity(
    page_dir, codex_loop, monkeypatch
):
    """Route reservation rechecks a tool renewal even within the same turn.

    A queue offer that saw stale activity pauses before taking its delivery lock;
    a fresh hook step renews the claim and offers the pointer in that interval.
    """
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    sessions_model.record_hook_seen("codex-thread")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Before you finish"}
    )
    prompts = []

    def stale_activity(session_id):
        prompt, _ = codex_model.offer_hook_delivery(
            session_id, sessions_model.session_record(session_id)
        )
        prompts.append(prompt)

    monkeypatch.setattr(codex_adapter_model, "delivery_turn", stale_activity)
    queued = []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert prompts[0] is not None
    assert not queued
    [(path, record)] = codex_records("codex-thread")
    assert record["state"] == "hook"
    delivery_ack_model.cmd_delivery_read(path.stem)
    assert not codex_records("codex-thread")
    [pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert (pickup["phase"], pickup["turn"]) == ("opened", "user-turn")


@pytest.mark.parametrize("loss", ["transfer", "remove"])
def test_a_codex_hook_read_survives_page_loss_after_offer(
    page_dir, codex_loop, tmp_path, loss
):
    """A lost batch page cannot prevent the ack of the envelope's healthy sibling."""
    sibling = tmp_path / "sibling"
    shutil.copytree(page_dir, sibling)
    codex_loop(page_dir)
    codex_loop(sibling)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    sessions_model.record_hook_seen("codex-thread")
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Retain this input"}
    )
    settled = append_carried_log_record(
        sibling, {"kind": "comment", "author": "user", "text": "Already settled"}
    )
    thread_model.post_reply(
        sibling, {"parent": settled["id"], "responds": settled["id"]}, "Settled."
    )
    resolved = append_carried_log_record(
        sibling, {"kind": "resolve", "author": "user", "thread": settled["id"]}
    )
    acknowledge_through(sibling, settled["seq"])
    codex_model.offer_hook_delivery(
        "codex-thread", sessions_model.session_record("codex-thread")
    )
    [(path, record)] = codex_records("codex-thread")
    assert len(record["batches"]) == 2
    if loss == "transfer":
        record_claim(page_dir, id="successor", harness="codex", agent="Codex")
    else:
        shutil.rmtree(page_dir)
    envelope = delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
    with pytest.raises(delivery_model.DeliveryRefused, match="no longer owns"):
        delivery_ack_model.cmd_delivery_ack(path.stem)
    assert {
        event["id"] for batch in envelope["batches"] for event in batch["events"]
    } == {comment["id"], resolved["id"]}
    if loss == "transfer":
        claim_record_8 = service_model.page_claim(page_dir)
        assert claim_record_8 is not None
        assert claim_record_8["id"] == "successor"
        assert acknowledged_through(page_dir) == 0
        assert not any(
            event["kind"] == "pickup" for event in events_model.read_events(page_dir)
        )
    assert acknowledged_through(sibling) == resolved["seq"]
    assert not codex_records("codex-thread")
    [pickup] = [
        event
        for event in events_model.read_events(sibling)
        if event["kind"] == "pickup"
    ]
    assert (pickup["phase"], pickup["turn"]) == ("opened", "user-turn")


@pytest.mark.parametrize("ending", ["Stop", "Interrupt"])
def test_an_unread_codex_hook_pointer_falls_back_to_the_idle_queue(
    page_dir, codex_loop, capsys, monkeypatch, ending
):
    """A hook finishing too late never loses input or falsely records pickup."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    sessions_model.record_hook_seen("codex-thread")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "One more question"}
    )
    offered, _ = codex_model.offer_hook_delivery(
        "codex-thread", sessions_model.session_record("codex-thread")
    )
    [(path, _)] = codex_records("codex-thread")
    lease = adapter_lease("codex-thread")
    lease_path = leases_model.waiter_lease_path(page_dir, "codex-thread")
    assert lease_path is not None
    waiter = leases_model.take_wait_lease(lease_path)
    assert waiter
    try:
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": ending,
                "session_id": "codex-thread",
                "turn_id": "user-turn",
            },
        )
        assert not capsys.readouterr().out
        assert codex_state_model.delivery_turn("codex-thread") is None
        # A late tool hook cannot reopen the turn or duplicate the pointer.
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "PostToolUse",
                "session_id": "codex-thread",
                "turn_id": "user-turn",
            },
        )
        assert not capsys.readouterr().out
        queued = []
        monkeypatch.setattr(
            codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
        )
        assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
        assert offered is not None
        assert delivery_model.reader_envelope(
            offered.payload
        ) == delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
        assert [args[2] for args in queued] == [
            delivery_model.delivery_pointer_xml(offered.payload["id"])
        ]
        assert not codex_model.recover_codex_acks("codex-thread")
        pickups = [
            event
            for event in events_model.read_events(page_dir)
            if event["kind"] == "pickup"
        ]
        assert [(event["phase"], event["turn"]) for event in pickups] == [
            ("queued", None)
        ]
        assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
        assert not codex_model.RECORD.file(path).exists()
    finally:
        leases_model.release_lease(lease)
        leases_model.release_lease(waiter)


@pytest.mark.parametrize("wake", ["ok", "failed", "terminal"])
def test_desktop_wake_follows_queue_acceptance_without_resending(
    page_dir, codex_loop, monkeypatch, capsys, wake
):
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Wake the chat"}
    )
    codex_model.offer_hook_delivery(
        "codex-thread", sessions_model.session_record("codex-thread")
    )
    [(path, _)] = codex_records("codex-thread")
    sessions_model.close_session_turn("codex-thread", "user-turn")
    queued, opened = [], []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setenv(
        "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
        "codex_exec" if wake == "terminal" else "Codex Desktop",
    )

    def open_app(arguments, **kwargs):
        # A failed wake must leave the accepted delivery intact, so the next
        # adapter pass cannot send its pointer a second time.
        record = files_model.read_json(
            codex_model.RECORD.file(path.parent / "history" / path.name)
        )
        assert record["state"] == "queued"
        opened.append(arguments)
        if wake == "failed":
            raise subprocess.CalledProcessError(1, arguments)
        return subprocess.CompletedProcess(arguments, 0)

    monkeypatch.setattr(subprocess, "run", open_app)
    assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert len(queued) == 1
    assert opened == (
        []
        if wake == "terminal"
        else [["open", "-g", "codex://threads/wake/codex-thread"]]
    )
    assert ("input remains queued" in capsys.readouterr().err) == (wake == "failed")


@contextmanager
def desktop_router(monkeypatch, home: Path, answers: dict):
    """Serve the Codex desktop app's IPC router for one connection under `home`, a
    `socket_dir` short enough to hold its socket, as it was observed
    in app 26.1029 (`codex_desktop.py`): each message a length and JSON, `initialize`
    answered with a client id, and every answer preceded by another client's traffic.
    `answers` maps a method to its response fields, or to any other JSON value, which
    is sent as the whole frame. A method it omits gets silence, as the app's router
    gives a chat nobody owns. Yield the requests received."""
    requests = []

    def serve(listener):
        connection, _ = listener.accept()
        with connection, connection.makefile("rb") as stream:

            def send(message):
                data = json.dumps(message).encode()
                connection.sendall(len(data).to_bytes(4, "little") + data)

            while header := stream.read(4):
                request = json.loads(stream.read(int.from_bytes(header, "little")))
                requests.append(request)
                send({"type": "broadcast", "method": "client-status-changed"})
                answer = (
                    {"resultType": "success", "result": {"clientId": "client-7"}}
                    if request["method"] == "initialize"
                    else answers.get(request["method"])
                )
                if isinstance(answer, dict):
                    send(
                        {
                            "type": "response",
                            "requestId": request["requestId"],
                            **answer,
                        }
                    )
                elif answer is not None:
                    send(answer)

    monkeypatch.setenv("CODEX_HOME", str(home))
    (home / "ipc").mkdir()
    with socket.socket(socket.AF_UNIX) as listener:
        listener.bind(str(home / "ipc" / "ipc.sock"))
        listener.listen()
        server = threading.Thread(target=serve, args=(listener,), daemon=True)
        server.start()
        yield requests
        server.join(timeout=STATED_TIMEOUT)


OWNED = {
    "resultType": "success",
    "handledByClientId": "window",
    "result": {"supportsUntrustedAppInput": True},
}
STARTED = {
    "resultType": "success",
    "result": {"result": {"turn": {"id": "desktop-turn"}}},
}


@pytest.fixture
def idle_desktop_chat(page_dir, codex_loop, monkeypatch, tmp_path):
    """A desktop chat holding one offered update, its turn over, and its transcript.
    Its `transcript(kind, at=None, **payload)` appends a record there, written now
    or at the datetime `at`, and `tool_output(turn, output)` appends the record of a
    `leaf_delivery` tool output entering `turn`. It also gathers what the
    two older routes would have done: messages `queued` and deep links `opened`."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Wake the chat"}
    )
    codex_model.offer_hook_delivery(
        "codex-thread", sessions_model.session_record("codex-thread")
    )
    sessions_model.close_session_turn("codex-thread", "user-turn")
    source = tmp_path / "rollout.jsonl"
    ordinals = itertools.count()

    def transcript(kind, at=None, **payload):
        # Codex stamps each record in UTC to the millisecond, with a `Z`.
        written = (at or datetime.now(UTC)).astimezone(UTC)
        record = {
            "timestamp": written.isoformat(timespec="milliseconds").replace(
                "+00:00", "Z"
            ),
            "ordinal": next(ordinals),
            "type": kind,
            "payload": payload,
        }
        with source.open("a") as stream:
            stream.write(json.dumps(record) + "\n")

    def tool_output(turn, output):
        # The fields of the record the app's bundled Codex wrote for a tool output,
        # which `notes/codex-integration.md` holds.
        written = datetime.now(UTC)
        at_ms = int(written.timestamp() * 1000)
        transcript(
            "event_msg",
            at=written,
            type="item_completed",
            thread_id="codex-thread",
            turn_id=turn,
            item={
                "type": "FunctionCallOutput",
                "id": f"fco_{turn}",
                "name": "leaf_delivery",
                "output": output,
            },
            started_at_ms=at_ms,
            completed_at_ms=at_ms,
        )

    transcript("session_meta", id="codex-thread")
    transcript("event_msg", type="task_started", turn_id="user-turn")
    transcript("event_msg", type="task_complete", turn_id="user-turn")
    session = sessions_model.session_record("codex-thread")
    assert session is not None
    sessions_model.write_session({**session, "transcript_path": str(source)})
    chat = SimpleNamespace(
        queued=[], opened=[], transcript=transcript, tool_output=tool_output
    )
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: chat.queued.append(args)
    )
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "Codex Desktop")
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda arguments, **kwargs: (
            chat.opened.append(arguments) or subprocess.CompletedProcess(arguments, 0)
        ),
    )
    return chat


def desktop_pickups(page_dir):
    return [
        (event["phase"], event["turn"], event.get("failure"))
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]


def test_an_open_desktop_chat_takes_input_with_no_message_in_the_users_name(
    page_dir, idle_desktop_chat, monkeypatch, socket_dir
):
    chat = idle_desktop_chat
    [(path, _)] = codex_records("codex-thread")
    payload = delivery_model.read_delivery(path.stem)
    with desktop_router(
        monkeypatch,
        socket_dir,
        {"thread-owner-discovery": OWNED, "thread-follower-start-turn": STARTED},
    ) as requests:
        assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")

    assert chat.queued == [] and chat.opened == []
    assert [
        (
            r["method"],
            r["version"],
            r["sourceClientId"],
            r["targetClientId"],
            r["params"],
        )
        for r in requests
    ] == [
        ("initialize", 0, "initializing-client", None, {"clientType": "leaf"}),
        (
            "thread-owner-discovery",
            1,
            "client-7",
            None,
            {"hostId": "local", "conversationId": "codex-thread"},
        ),
        (
            "thread-follower-start-turn",
            2,
            "client-7",
            "window",
            {
                "conversationId": "codex-thread",
                "turnStart": {
                    "request": codex_model.app_server_turn_start_params(
                        "codex-thread", payload
                    ),
                    "context": {},
                },
            },
        ),
    ]
    assert desktop_pickups(page_dir) == [("opened", "desktop-turn", None)]
    assert sessions_model.turn_open(
        sessions_model.session_record("codex-thread"), "desktop-turn"
    )
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")


@pytest.mark.parametrize(
    ("answers", "reason"),
    [
        pytest.param(None, "FileNotFoundError", id="the app isn't running"),
        pytest.param(
            {
                "thread-owner-discovery": {
                    "resultType": "error",
                    "error": "no-client-found",
                }
            },
            "no-client-found",
            id="no owner, or a discovery version the app doesn't know",
        ),
        pytest.param({}, "within 0.1 s", id="the router stays silent"),
        pytest.param(
            {"thread-owner-discovery": ["a later app's frame"]},
            "list frame",
            id="a frame that isn't an object",
        ),
        pytest.param(
            {
                "thread-owner-discovery": OWNED,
                "thread-follower-start-turn": {
                    "resultType": "error",
                    "error": "no-handler-for-request",
                },
            },
            "no-handler-for-request",
            id="the owner refuses before running the start",
        ),
    ],
)
def test_a_desktop_chat_the_app_cannot_start_falls_back_to_the_queue(
    page_dir, idle_desktop_chat, monkeypatch, capsys, answers, reason, socket_dir
):
    chat = idle_desktop_chat
    [(path, _)] = codex_records("codex-thread")
    monkeypatch.setattr(codex_desktop_model, "OWNER_TIMEOUT", 0.1)
    with ExitStack() as stack:
        if answers is None:
            monkeypatch.setenv("CODEX_HOME", str(socket_dir))
        else:
            stack.enter_context(desktop_router(monkeypatch, socket_dir, answers))
        assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")

    [(_, _, prompt)] = chat.queued
    assert prompt == delivery_model.delivery_pointer_xml(path.stem)
    assert chat.opened == [["open", "-g", "codex://threads/wake/codex-thread"]]
    [logged] = capsys.readouterr().err.splitlines()
    assert "queueing instead" in logged and reason in logged
    assert desktop_pickups(page_dir) == [("queued", None, None)]


def test_queued_delivery_read_on_resume_before_any_hook(
    page_dir, idle_desktop_chat, monkeypatch
):
    """After a restart only the transcript may know which turn reads the queue."""
    [(path, _)] = codex_records("codex-thread")
    monkeypatch.delenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE")
    assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    with pytest.raises(Refused, match="receiving provider turn has ended"):
        delivery_ack_model.cmd_delivery_read(path.stem)

    idle_desktop_chat.transcript("event_msg", type="task_started", turn_id="resumed")
    delivery_ack_model.cmd_delivery_read(path.stem)
    assert desktop_pickups(page_dir) == [
        ("queued", None, None),
        ("opened", "resumed", None),
    ]


def test_a_wait_is_acknowledged_in_a_turn_no_hook_has_recorded(
    page_dir, idle_desktop_chat, monkeypatch
):
    """A task whose hooks aren't running reads its input with `leaf wait`, in a turn
    only the transcript names. Its acknowledgement records the input as read in that
    turn, so the page shows it delivered and the next wait has nothing to return."""
    with monkeypatch.context() as here:
        # The chat's app is macOS's, and the wait watches files on this machine.
        here.setattr(sys, "platform", platform.system().lower())
        waited = leaf("wait", page_dir)
    assert waited.exit_code == 0, waited.output
    delivery = json.loads(waited.stdout)["id"]
    with pytest.raises(Refused, match="receiving provider turn has ended"):
        delivery_ack_model.cmd_delivery_ack(delivery)

    idle_desktop_chat.transcript("event_msg", type="task_started", turn_id="resumed")
    delivery_ack_model.cmd_delivery_ack(delivery)
    assert desktop_pickups(page_dir)[-1] == ("opened", "resumed", None)
    with transaction_model.PageTransaction(page_dir) as page:
        assert delivery_model.deliverable(page) == []


def sent_delivery(requests):
    """The tool output of the one start `requests` hold, failing if they hold more."""
    [start] = [r for r in requests if r["method"] == "thread-follower-start-turn"]
    return start["params"]["turnStart"]["request"]["toolOutput"]["output"]


@pytest.mark.parametrize(
    "start",
    [
        pytest.param(None, id="the answer is lost"),
        pytest.param(
            {"resultType": "error", "error": "thread-follower-start-turn-timeout"},
            id="the owner's own timeout",
        ),
        pytest.param(
            {"resultType": "success", "result": {"turn": {"id": "desktop-turn"}}},
            id="a success of another shape",
        ),
        pytest.param(["a later app's frame"], id="a frame that isn't an object"),
    ],
)
def test_a_desktop_start_the_app_may_have_run_is_settled_from_the_transcript(
    page_dir, idle_desktop_chat, monkeypatch, capsys, start, socket_dir
):
    chat = idle_desktop_chat
    if start is None:
        # Only a lost answer waits out the bound. An answer arriving after a short
        # one would read as lost too, and the arm would test nothing of its own.
        monkeypatch.setattr(codex_desktop_model, "START_TIMEOUT", 0.2)
    answers = {"thread-owner-discovery": OWNED, "thread-follower-start-turn": start}
    with desktop_router(monkeypatch, socket_dir, answers) as requests:
        assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    output = sent_delivery(requests)
    assert "unconfirmed" in capsys.readouterr().err
    [(_, record)] = codex_records("codex-thread")
    assert record["state"] == "starting"

    # The chat's next adapter may start outside the app, as a terminal resume does.
    monkeypatch.delenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE")
    # Until the transcript settles it, nothing else is offered or sent, and another
    # delivery's tool output doesn't settle it.
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    chat.transcript("event_msg", type="task_started", turn_id="other-turn")
    chat.tool_output(
        "other-turn",
        delivery_model.inline_context({**inlined(output), "id": "0badc0de"}),
    )
    chat.transcript("event_msg", type="task_complete", turn_id="other-turn")
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert [record["state"] for _, record in codex_records("codex-thread")] == [
        "starting"
    ]
    chat.transcript("event_msg", type="task_started", turn_id="desktop-turn")
    chat.tool_output("desktop-turn", output)
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert chat.queued == [] and chat.opened == []
    assert desktop_pickups(page_dir) == [("opened", "desktop-turn", None)]


@pytest.mark.parametrize(
    ("last_turn", "abandoned"),
    [
        pytest.param(None, True, id="no turn since"),
        # A start may still steer into a running turn at its next boundary.
        pytest.param(0, False, id="a turn running now"),
        pytest.param(3600, True, id="a turn a crash left open an hour ago"),
    ],
)
def test_a_desktop_start_the_transcript_never_shows_is_abandoned_once_idle(
    page_dir, idle_desktop_chat, monkeypatch, last_turn, abandoned, socket_dir
):
    chat = idle_desktop_chat
    monkeypatch.setattr(codex_desktop_model, "START_TIMEOUT", 0.2)
    with desktop_router(
        monkeypatch, socket_dir, {"thread-owner-discovery": OWNED}
    ) as requests:
        assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    sent_delivery(requests)
    [(path, _)] = codex_records("codex-thread")
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert desktop_pickups(page_dir) == []

    file = codex_model.RECORD.file(path)
    reserved = file.stat().st_mtime - codex_desktop_model.SETTLE_WINDOW - 1
    os.utime(file, (reserved, reserved))
    if last_turn is not None:
        started = datetime.now().astimezone() - timedelta(seconds=last_turn)
        chat.transcript(
            "event_msg",
            at=started,
            type="task_started",
            turn_id="later-turn",
        )
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert chat.queued == [] and chat.opened == []
    assert desktop_pickups(page_dir) == (
        [("failed", None, codex_model.UNCONFIRMED_DELIVERY)] if abandoned else []
    )
    assert [
        event.get("failure")
        for event in events_model.read_events(page_dir)
        if event["kind"] == "reply"
    ] == ([codex_model.UNCONFIRMED_DELIVERY] if abandoned else [])
    assert [record["state"] for _, record in codex_records("codex-thread")] == (
        [] if abandoned else ["starting"]
    )


def test_a_refused_desktop_start_stays_for_the_queue_when_the_queue_fails(
    page_dir, idle_desktop_chat, monkeypatch, socket_dir
):
    chat = idle_desktop_chat
    refused = {
        "thread-owner-discovery": OWNED,
        "thread-follower-start-turn": {
            "resultType": "error",
            "error": "no-handler-for-request",
        },
    }

    def time_out(*args):
        raise Refused("Codex queue command timed out")

    with (
        monkeypatch.context() as failing,
        desktop_router(monkeypatch, socket_dir, refused),
    ):
        failing.setattr(codex_adapter_model, "queue_delivery", time_out)
        with pytest.raises(Refused):
            codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert len(chat.queued) == 1
    assert desktop_pickups(page_dir) == [("queued", None, None)]


def test_an_adapter_stopped_after_the_apps_answer_sends_no_second_start(
    page_dir, idle_desktop_chat, monkeypatch, socket_dir
):
    chat = idle_desktop_chat
    answers = {"thread-owner-discovery": OWNED, "thread-follower-start-turn": STARTED}

    def stop(*args):
        raise OSError("the adapter stopped")

    with (
        monkeypatch.context() as stopped,
        desktop_router(monkeypatch, socket_dir, answers) as sent,
    ):
        stopped.setattr(codex_desktop_model, "accept_codex_delivery", stop)
        with pytest.raises(OSError):
            codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    output = sent_delivery(sent)

    # The router is gone, so a second start would show as a queued message.
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    chat.transcript("event_msg", type="task_started", turn_id="desktop-turn")
    chat.tool_output("desktop-turn", output)
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert chat.queued == []
    assert desktop_pickups(page_dir) == [("opened", "desktop-turn", None)]


def _queued_with_lost_acceptance(page_dir, monkeypatch) -> tuple[Path, dict, list]:
    """A comment the queue adapter handed to `codex queue`, then failed before
    recording that the queue accepted it, as an adapter that dies or a state write
    that fails in that gap leaves it; with the delivery's record and the pointers
    queued so far."""
    sessions_model.prompt_turn("codex-thread", "user-turn")
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Name the release"}
    )
    codex_model.offer_hook_delivery(
        "codex-thread", sessions_model.session_record("codex-thread")
    )
    [(path, _)] = codex_records("codex-thread")
    sessions_model.close_session_turn("codex-thread", "user-turn")
    queued = []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )

    def lost_acceptance(*args, **kwargs):
        raise OSError("state home unavailable")

    with monkeypatch.context() as interrupted:
        interrupted.setattr(
            codex_adapter_model, "accept_codex_delivery", lost_acceptance
        )
        with pytest.raises(OSError, match="state home unavailable"):
            codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    return path, comment, queued


def _read_in(turn: str, delivery_id: str, capsys) -> list[dict]:
    """Read and auto-confirm a delivery in a turn of its own, as a queued turn
    opening on its pointer does, and return the notes confirmation printed."""
    sessions_model.prompt_turn("codex-thread", turn)
    capsys.readouterr()
    delivery_ack_model.cmd_delivery_read(delivery_id)
    notes = [json.loads(line) for line in capsys.readouterr().err.splitlines()]
    sessions_model.close_session_turn("codex-thread", turn)
    return notes


@pytest.mark.parametrize("answered", [True, False])
def test_a_codex_delivery_queued_twice_tells_its_second_turn_it_repeats(
    page_dir, codex_loop, monkeypatch, capsys, answered
):
    """`codex queue` takes no message id, so the adapter's retry queues the same
    pointer again and Codex runs a turn for each. The second turn's read says an
    earlier turn already picked the delivery up, and names what its updates still
    owe, so that turn repeats no work."""
    codex_loop(page_dir)
    path, comment, queued = _queued_with_lost_acceptance(page_dir, monkeypatch)
    assert codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    pointer = delivery_model.delivery_pointer_xml(path.stem)
    assert [args[2] for args in queued] == [pointer, pointer]

    [first_ack] = _read_in("first-queued-turn", path.stem, capsys)
    assert first_ack["code"] == "delivery-acknowledged"
    assert first_ack["values"] == {"delivery": path.stem}
    owed = f"`leaf thread reply {delivered_ref(page_dir, comment['id'])}`"
    if answered:
        thread_model.post_reply(
            page_dir, {"parent": comment["id"], "responds": comment["id"]}, "Named it."
        )
    [repeat, second_ack] = _read_in("second-queued-turn", path.stem, capsys)
    assert second_ack["code"] == "delivery-acknowledged"
    assert repeat["code"] == "delivery-repeated"
    assert repeat["values"]["turns"] == ["first-queued-turn"]
    assert repeat["values"]["answers"] == ([] if answered else [owed])


def test_a_queued_turn_that_acks_before_the_retry_takes_the_delivery_once(
    page_dir, codex_loop, monkeypatch, capsys
):
    """A turn that opens on the first pointer and reads it before the adapter
    retries proves the queue took it, so confirmation accepts the delivery and the
    adapter queues nothing more."""
    codex_loop(page_dir)
    path, comment, queued = _queued_with_lost_acceptance(page_dir, monkeypatch)

    [first_ack] = _read_in("queued-turn", path.stem, capsys)
    assert first_ack["code"] == "delivery-acknowledged"
    assert not codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    assert len(queued) == 1
    pickups = [
        (event["phase"], event["turn"], event["events"])
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert pickups == [
        ("queued", None, [comment["id"]]),
        ("opened", "queued-turn", [comment["id"]]),
    ]


@pytest.mark.parametrize("transport", ["hook", "queue"])
def test_codex_acceptance_survives_interruption_before_page_ack(
    page_dir, codex_loop, monkeypatch, transport
):
    """Every transport commits acceptance before page IO, and recovery acks it once."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Do not lose this"}
    )
    if transport == "hook":
        sessions_model.record_hook_seen("codex-thread")
    codex_model.offer_hook_delivery(
        "codex-thread", sessions_model.session_record("codex-thread")
    )
    [(path, _)] = codex_records("codex-thread")
    if transport == "queue":
        sessions_model.close_session_turn("codex-thread", "user-turn")
    queued = []
    monkeypatch.setattr(
        codex_adapter_model, "queue_delivery", lambda *args: queued.append(args)
    )

    def failed_pickup(*args, **kwargs):
        raise OSError("ack storage unavailable")

    with monkeypatch.context() as interrupted:
        interrupted.setattr(codex_model, "record_pickup", failed_pickup)
        with pytest.raises(OSError, match="ack storage unavailable"):
            if transport == "hook":
                delivery_ack_model.cmd_delivery_read(path.stem)
            else:
                codex_adapter_model.offer_queued_delivery("codex", "codex-thread")
    accepted = files_model.read_json(codex_model.RECORD.file(path))
    assert accepted["state"] == ("queued" if transport == "queue" else "opened")
    assert accepted["pending"] == [0]
    assert acknowledged_through(page_dir) == 0
    assert bool(queued) == (transport == "queue")
    with monkeypatch.context() as interrupted:
        interrupted.setattr(codex_model, "_ack_completed", failed_pickup)
        with pytest.raises(OSError, match="ack storage unavailable"):
            codex_model.recover_codex_acks("codex-thread")
    assert acknowledged_through(page_dir) == comment["seq"]
    assert files_model.read_json(codex_model.RECORD.file(path))["pending"] == [0]
    rename = Path.replace

    def failed_archive(source, destination):
        if source == codex_model.RECORD.file(path):
            raise OSError("archive storage unavailable")
        return rename(source, destination)

    with monkeypatch.context() as interrupted:
        interrupted.setattr(Path, "replace", failed_archive)
        with pytest.raises(OSError, match="archive storage unavailable"):
            codex_model.recover_codex_acks("codex-thread")
    assert files_model.read_json(codex_model.RECORD.file(path))["pending"] == []
    assert not codex_model.recover_codex_acks("codex-thread")
    assert codex_model.RECORD.file(path.parent / "history" / path.name).is_file()
    assert not codex_records("codex-thread")
    [pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert pickup["events"] == [comment["id"]]
    assert (pickup["phase"], pickup["turn"]) == (
        ("queued", None) if transport == "queue" else ("opened", "user-turn")
    )


def test_embedded_codex_acceptance_retries_its_unfinished_ack(page_dir, monkeypatch):
    """The hosted provider opening itself recovers acceptance without an adapter."""
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Recover this reply"}
    )
    prepared = codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )
    sessions_model.prompt_turn("hosted-thread", "provider-turn")

    def failed_pickup(*args, **kwargs):
        raise OSError("ack storage unavailable")

    with monkeypatch.context() as interrupted:
        interrupted.setattr(codex_model, "record_pickup", failed_pickup)
        with pytest.raises(OSError, match="ack storage unavailable"):
            codex_model.open_app_server_delivery(
                page_dir,
                "hosted-thread",
                prepared.payload["id"],
                (comment["id"],),
                "provider-turn",
            )
    [(path, record)] = codex_records("hosted-thread")
    assert record["state"] == "opened"
    assert record["pending"] == [0]
    assert acknowledged_through(page_dir) == 0
    sessions_model.close_session_turn("hosted-thread", "provider-turn")
    for _ in range(2):
        codex_model.open_app_server_delivery(
            page_dir,
            "hosted-thread",
            prepared.payload["id"],
            (comment["id"],),
            "provider-turn",
        )
    claim_record_9 = service_model.page_claim(page_dir)
    assert claim_record_9 is not None
    assert claim_record_9["turn_closed"]
    assert acknowledged_through(page_dir) == comment["seq"]
    assert not codex_records("hosted-thread")
    history = files_model.read_json(
        codex_model.RECORD.file(path.parent / "history" / path.name)
    )
    assert (history["state"], history["turn"]) == ("opened", "provider-turn")
    [pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert (pickup["phase"], pickup["turn"], pickup["events"]) == (
        "opened",
        "provider-turn",
        [comment["id"]],
    )


def test_a_comment_behind_a_codex_approval_says_where_it_waits(
    page_dir, codex_loop, codex_env, app_server, socket_dir, spawn, tmp_path
):
    """Codex asks for an approval in its terminal, and nothing reaches the agent before
    the user answers. The task's adapter hears that from the server Codex's terminals
    share, so a comment sent meanwhile says it waits there, until the approval is
    answered."""
    asked = ["waitingOnApproval"]

    def shared_server(socket):
        for raw in socket:
            request = json.loads(raw)
            if "id" in request:
                status = {"type": "active", "activeFlags": asked}
                socket.send(
                    json.dumps(
                        {"id": request["id"], "result": {"thread": {"status": status}}}
                    )
                )

    control = socket_dir / "app-server-control"
    control.mkdir()
    app_server(shared_server, control / "app-server-control.sock")
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "user-turn")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Say it shorter"}
    )
    program, log = fake_codex_cli(tmp_path)
    adapter = spawn_codex_adapter(
        spawn,
        program,
        env=codex_env
        | {
            "CODEX_HOME": str(socket_dir),
            "FAKE_CODEX_LOG": str(log),
        },
    )

    def standing() -> tuple:
        activity = activity_reading(page_dir)
        [answer] = activity["answers"]
        return activity["intervention"], answer["state"], answer["reason"]

    wait_for(
        standing,
        lambda read: read == ("terminal", "waiting", "terminal"),
        failure=lambda: f"no wait in the terminal: {adapter_log('codex-thread')}",
    )
    # A tool that ends beside the open approval renews the turn, and it still waits.
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "user-turn",
        },
    )
    assert standing() == ("terminal", "waiting", "terminal")
    asked.clear()
    wait_for(
        standing,
        lambda read: read == (None, "waiting", None),
        failure="the answered approval still reads as waiting",
    )
    # A dialog the adapter left open says nothing once the adapter is gone.
    asked.append("waitingOnUserInput")
    wait_for(
        standing,
        lambda read: read == ("terminal", "waiting", "terminal"),
        failure="a question in the terminal does not read as waiting",
    )
    adapter.terminate()
    adapter.wait(timeout=STATED_TIMEOUT)
    assert standing() == (None, "waiting", None)


def spawn_codex_adapter(spawn, program, **options) -> subprocess.Popen:
    """Run `leaf codex run` as `leaf page claim` does, accepting its announcement,
    so the adapter returns holding its leases with its start committed."""
    caller, end = starting_sockets()
    adapter = spawn(
        [
            *LEAF_COMMAND,
            "codex",
            "run",
            "--codex-path",
            str(program),
            "--harness",
            harness_model.harness_argument(CODEX_TASK),
            "--starter",
            str(end.fileno()),
        ],
        pass_fds=(end.fileno(),),
        **options,
    )
    end.close()
    caller.settimeout(STATED_TIMEOUT)
    with caller, caller.makefile("rb") as reader:
        assert json.loads(reader.readline()) == {}
        caller.sendall(b"\n")
        assert json.loads(reader.readline()) == {}
    return adapter


def test_failed_codex_delivery_start_restores_the_previous_page_claim(
    page_dir, under_codex, codex_env, tmp_path
):
    program, log = fake_codex_cli(tmp_path)
    record_claim(page_dir, id="previous", pid=os.getpid())
    previous = service_model.page_claim(page_dir)
    failed = under_codex(
        shlex.join(claim_command(page_dir, program)),
        codex_env
        | {
            "CODEX_THREAD_ID": "codex-thread",
            "FAKE_CODEX_LOG": str(log),
            "FAKE_CODEX_REJECT_QUEUE": "1",
        },
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    out, err = failed.communicate(timeout=STATED_TIMEOUT)

    assert failed.returncode != 0, out + err
    assert "queue unsupported" in out
    assert service_model.page_claim(page_dir) == previous


@pytest.mark.parametrize("pending", [False, True])
def test_a_codex_stop_cannot_adopt_a_prompt_renewed_during_its_policy(
    page_dir, codex_loop, monkeypatch, capsys, pending
):
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "provider")
    waiter = _watched(page_dir)
    adapter = adapter_lease("codex-thread")
    if pending:
        append_carried_log_record(
            page_dir,
            {"kind": "comment", "author": "user", "text": "For the new prompt"},
        )
    policy = hook_transport_model.stop_continues
    newer = []

    def supersede(plans, handing, **policy_input):
        newer.append(sessions_model.prompt_turn("codex-thread", "provider"))
        return policy(plans, handing, **policy_input)

    monkeypatch.setattr(hook_transport_model, "stop_continues", supersede)
    try:
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "Stop",
                "session_id": "codex-thread",
                "turn_id": "provider",
            },
        )
        assert capsys.readouterr().out == ""
        assert sessions_model.session_record("codex-thread") == newer[0]
        assert not codex_records("codex-thread")
        assert acknowledged_through(page_dir) == 0
    finally:
        adapter.close()
        leases_model.release_lease(waiter)


def test_a_codex_stop_keeps_the_revision_returned_by_its_offer(
    page_dir, codex_loop, monkeypatch, capsys
):
    """A prompt can renew the same provider id after an offer returns no pointer.
    That Stop still belongs to the offer's exact revision, never the newest one.
    """
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "provider")
    waiter = _watched(page_dir)
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "An old unanswered move"},
    )
    receive_through(page_dir, last_deliverable_seq(page_dir))
    sessions_model.prompt_turn("codex-thread", "provider")
    offering = codex_model.offer_hook_delivery
    newer = []

    def renew_after_offer(*args, **kwargs):
        result = offering(*args, **kwargs)
        newer.append(sessions_model.prompt_turn("codex-thread", "provider"))
        return result

    monkeypatch.setattr(codex_model, "offer_hook_delivery", renew_after_offer)
    try:
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "Stop",
                "session_id": "codex-thread",
                "turn_id": "provider",
            },
        )
        assert capsys.readouterr().out == ""
        assert sessions_model.session_record("codex-thread") == newer[0]
        assert not codex_records("codex-thread")
    finally:
        leases_model.release_lease(waiter)


def test_a_codex_stop_without_turn_id_closes_the_turn_even_with_pending_input(
    page_dir, codex_loop, capsys
):
    """Codex offers from its delivery record only when Stop names a turn_id. A
    Stop with no turn_id cannot offer pending batches, so it closes the turn
    rather than leaving the page reading the agent as still working."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "provider")
    waiter = _watched(page_dir)
    adapter = adapter_lease("codex-thread")
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Pending while turn ends"},
    )
    try:
        hooks_model.cmd_hook(
            "codex", {"hook_event_name": "Stop", "session_id": "codex-thread"}
        )
        assert capsys.readouterr().out == ""
        closed = sessions_model.session_record("codex-thread")
        assert closed is not None
        assert closed["turn_closed"] is not None
    finally:
        adapter.close()
        leases_model.release_lease(waiter)


def _near_codex_limit_text(page_dir: Path, headroom: int = 40) -> str:
    """Comment text sized so `inline_context(cmd_delivery_read(...))` fits Codex's
    hook-context limit on its own, while combining the inline delivery with a
    trailing reminder or renewal pushes it over."""
    limit = codex_harness_model.CodexHarness.hook_context_bytes
    assert limit is not None
    with transaction_model.PageTransaction(page_dir) as tx:
        probe = {
            "id": "00000000",
            "seq": (tx.events[-1]["seq"] + 1) if tx.events else 1,
            "ts": "2026-11-30T12:00:00.000-08:00",
            "kind": "comment",
            "author": "user",
            "attention": True,
            "revision": 1,
            "text": "",
        }
        snapshot = SimpleNamespace(
            events=[*tx.events, probe],
            claim=tx.claim,
            delivery_owner=tx.delivery_owner,
        )
        batch = delivery_model.batch_data(page_dir, snapshot, [probe])
    delivery = delivery_model.envelope(
        "0" * 16,
        1_700_000_000.123456,
        [
            delivery_model.handled(
                batch, delivery_model._registry(page_dir), "0" * 16, 0
            )
        ],
        acknowledge=delivery_model.pointer_acknowledgement("0" * 16),
    )
    base = len(
        delivery_model.inline_context(delivery_model.reader_envelope(delivery)).encode()
    )
    return "x" * (limit - base - headroom)


@pytest.mark.parametrize("mode", ["inline", "pointer"])
def test_codex_stop_keeps_owed_reminders_alongside_offered_input(
    page_dir, codex_loop, capsys, mode
):
    """Codex Stop composes an offered delivery with owed reminders and sizes the
    combined output against `CodexHarness.fits_hook_context`, so an older owed
    answer is not dropped before the repeated Stop and combined output never
    exceeds Codex's spill limit."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "provider")
    waiter = _watched(page_dir)
    adapter = adapter_lease("codex-thread")
    older = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Older comment A"}
    )
    with transaction_model.PageTransaction(page_dir) as tx:
        batch = delivery_model.batch_data(page_dir, tx, [older])
    older_delivery = delivery_model.freeze_delivery([batch])
    delivery_model.receive(older_delivery, "codex-thread")
    new_text = "New comment B" if mode == "inline" else _near_codex_limit_text(page_dir)
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": new_text}
    )
    try:
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "Stop",
                "session_id": "codex-thread",
                "turn_id": "provider",
            },
        )
        reason = json.loads(capsys.readouterr().out)["reason"]
        [(path, _)] = codex_records("codex-thread")
        assert codex_harness_model.CodexHarness.fits_hook_context(reason)
        assert "Leaf needs attention:" in reason
        assert older_delivery["id"] in reason
        if mode == "inline":
            inline = delivery_model.inline_delivery(reason)
            assert inline is not None
            envelope, after = inline
            assert envelope["batches"][0]["events"][0]["text"] == new_text
            assert older_delivery["id"] in after
        else:
            # The raw inline envelope fits on its own; only combining it with
            # the owed reminder pushes it past Codex's spill limit.
            assert codex_harness_model.CodexHarness.fits_hook_context(
                delivery_model.inline_context(
                    delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
                )
            )
            assert (
                delivery_model.pointer_context(delivery_model.read_delivery(path.stem))
                in reason
            )
    finally:
        adapter.close()
        leases_model.release_lease(waiter)


def test_codex_tool_hook_falls_back_to_pointer_when_renewal_pushes_inline_past_limit(
    page_dir, codex_loop, capsys
):
    """A near-limit inline delivery combined with a due status renewal falls back
    to its pointer so the whole PostToolUse context stays under Codex's spill
    limit."""
    codex_loop(page_dir)
    sessions_model.prompt_turn("codex-thread", "provider")
    stood = datetime.now().astimezone() - timedelta(minutes=5)
    declare_work(
        page_dir,
        "working on thing",
        ts=stood.isoformat(timespec="seconds"),
        session="codex-thread",
    )
    sessions_model.SESSION_RUNTIME.write(
        cleanup_model.session_file("codex-thread", sessions_model.RUNTIME_SUFFIX),
        {
            **(sessions_model.session_runtime("codex-thread") or {}),
            "status_checked_at": stood.timestamp(),
        },
    )
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": _near_codex_limit_text(page_dir)},
    )
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "codex-thread",
            "turn_id": "provider",
        },
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    [(path, _)] = codex_records("codex-thread")
    assert codex_harness_model.CodexHarness.fits_hook_context(
        delivery_model.inline_context(
            delivery_ack_model.cmd_delivery_read(path.stem, no_ack=True)
        )
    )
    assert codex_harness_model.CodexHarness.fits_hook_context(context)
    assert (
        delivery_model.pointer_context(delivery_model.read_delivery(path.stem))
        in context
    )
    [offer] = read_observations(page_dir, types=("hook_delivery",))
    assert (offer["harness"], offer["session"], offer["hook"]) == (
        "codex",
        "codex-thread",
        "PostToolUse",
    )
    assert offer["delivery"] == path.stem and offer["reason"] == "context_limit"
    assert (
        offer["candidateBytes"]
        > offer["limitBytes"]
        >= offer["contextBytes"]
        == len(context.encode())
    )
    assert "working on thing" in context
