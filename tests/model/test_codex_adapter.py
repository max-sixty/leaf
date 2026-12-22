"""Codex's input: what its hooks hand into a running turn, what the adapter offers the
task between turns through `codex queue` or the desktop app, how each is confirmed on the
page, the website's App Server turns, and the adapter process's lifetime."""

import html
import itertools
import json
import os
import re
import select
import shlex
import shutil
import socket
import subprocess
import sys
import threading
import time
from contextlib import ExitStack, contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from conftest import HOOKED_SESSIONS, LEAF_COMMAND
from interact_support import (
    EVERY_TURN_DEPENDENCIES,
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
    CodexRollout,
    acknowledged_through,
    activity_reading,
    adapter_lease,
    append_carried_log_record,
    append_command,
    declare_work,
    delivered,
    delivered_ref,
    fresh_imports,
    inlined,
    leaf,
    owed_answers,
    page_state,
    record_claim,
    serving,
    stamp_version,
    unlisted_dependencies,
    wait_for,
)

from leaf.agents import codex as codex_model
from leaf.agents import codex_adapter as codex_adapter_model
from leaf.agents import codex_desktop as codex_desktop_model
from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents import thread as thread_model
from leaf.agents.presence import read_work
from leaf.base import codex_transcript as codex_transcript_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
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


def adapter_log(session_id: str) -> str:
    return codex_adapter_model.adapter_log_path(session_id).read_text(encoding="utf-8")


def comment(page_dir, text="Use the shorter title") -> dict:
    return append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": text}
    )


def hook(event: str, turn: str | None = "user-turn", **payload) -> None:
    """Run the task's hook for `event`, which Codex names the turn and transcript to."""
    record = sessions_model.session_record("codex-thread") or {}
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": event,
            "session_id": "codex-thread",
            "turn_id": turn,
            "transcript_path": record.get("transcript_path"),
            **payload,
        },
    )


def hook_context(output: str) -> str:
    """What a hook printed for the model."""
    answer = json.loads(output)
    return (
        answer["reason"]
        if "decision" in answer
        else answer["hookSpecificOutput"]["additionalContext"]
    )


def pointed(context: str) -> str:
    """The delivery a hook's context points at."""
    [delivery_id, *_] = re.findall(r'<leaf-delivery id="(\w+)"', context)
    return delivery_id


def hook_prompt(reason: str) -> str:
    """A Stop hook's reason as Codex writes it in the transcript."""
    return f'<hook_prompt hook_run_id="stop:0">{html.escape(reason)}</hook_prompt>'


def pickups(page_dir) -> list[tuple[str, str | None, list[str]]]:
    return [
        (event["phase"], event["turn"], event["events"])
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]


class Adapter:
    """The task's adapter, run one pass at a time as `codex_run.run_adapter`'s loop runs
    it, holding its leases. `queued` gathers the deliveries it pointed `codex queue` at."""

    def __init__(self, monkeypatch):
        self.harness = codex_harness_model.CodexHarness("codex-thread", "Codex")
        self.queued: list[str] = []
        monkeypatch.setattr(
            codex_adapter_model,
            "queue_delivery",
            lambda _codex, _session, prompt: self.queued.append(pointed(prompt)),
        )
        self.start()

    def start(self) -> None:
        self.lease = adapter_lease("codex-thread")
        self.watch = session_model.Watch(self.harness)
        assert self.watch.acquire()
        self.offers = codex_adapter_model.Offers("codex", self.harness)

    def stop(self) -> None:
        self.watch.release()
        leases_model.release_lease(self.lease)

    def restart(self) -> None:
        """Another process takes over, knowing only what the last one wrote."""
        self.stop()
        self.start()

    def run(self) -> bool:
        return codex_run_model.adapter_pass(self.watch, self.offers)


@pytest.fixture
def task(page_dir, codex_loop, monkeypatch, tmp_path):
    """An idle Codex task holding the page, with its adapter and the transcript its
    hooks name."""
    codex_loop(page_dir)
    sessions_model.close_session_turn("codex-thread")
    rollout = CodexRollout(tmp_path / "rollout.jsonl")
    codex_transcript_model.sync_transcript_turn("codex-thread", rollout.path)
    adapter = Adapter(monkeypatch)
    yield SimpleNamespace(rollout=rollout, adapter=adapter)
    adapter.stop()


def begin(task, turn: str = "user-turn") -> None:
    """The user's prompt opens `turn`."""
    task.rollout.started(turn)
    hook("UserPromptSubmit", turn)


def draft_page(page_dir) -> None:
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></section>',
        )
    )
    stamp_version(page_dir)


def save_draft(page_dir, words: str) -> dict:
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


def test_a_saved_draft_goes_to_a_codex_turn_only_with_what_opens_a_delivery(
    page_dir, task, capsys
):
    """A saved draft opens no delivery by any of Codex's routes: a host's start, the tool
    hook, or a pass of the adapter, which wakes for any deliverable input. A comment takes
    it along through the tool hook, and an edit saved after that offer waits for the next
    comment."""
    draft_page(page_dir)

    def offered():
        hook("PostToolUse")
        output = capsys.readouterr().out
        if not output:
            return []
        [batch] = inlined(hook_context(output))["batches"]
        return [event["id"] for event in batch["events"]]

    save_draft(page_dir, "Pay by 13 January.")
    saved = save_draft(page_dir, "Pay by 15 January.")
    task.adapter.run()
    assert task.adapter.queued == []
    begin(task)
    capsys.readouterr()
    assert offered() == []
    with transaction_model.PageTransaction(page_dir) as page:
        assert delivery_model.deliverable(page) == []

    asked = comment(page_dir, "Please send it.")
    assert offered() == [saved["id"], asked["id"]]
    later = save_draft(page_dir, "Pay by 17 January.")
    assert offered() == []
    asked = comment(page_dir, "And this one.")
    assert offered() == [later["id"], asked["id"]]

    host = harness_base_model.EmbeddedHarness("hosted", "Leaf guide", os.getpid())
    with transaction_model.PageTransaction(page_dir) as page:
        delivery_model.record_ack(page, page.events[-1]["seq"])
    save_draft(page_dir, "Pay by 19 January.")
    owed = codex_model.prepare_codex_delivery(page_dir, host).payload["batches"][0]
    assert {event["id"] for event in owed["events"]} >= {asked["id"]}


@pytest.mark.parametrize("outcome", ["queued", "failed"])
def test_a_saved_draft_s_mark_says_what_became_of_its_codex_delivery(page_dir, outcome):
    """Codex's queue holds the edit with the comment it went with, so its mark reads
    queued, past the time after which one nothing took reads still queued. A delivery
    Leaf gave up on told Codex of neither, so the edit isn't marked delivered and goes
    with what the user sends next."""
    draft_page(page_dir)
    saved = save_draft(page_dir, "Pay by 13 January.")
    asked = comment(page_dir, "Please send it.")
    host = harness_base_model.EmbeddedHarness("hosted", "Leaf guide", os.getpid())
    offer = codex_model.prepare_codex_delivery(page_dir, host).payload
    if outcome == "queued":
        assert codex_model.record_taken(offer, "hosted", None) == [page_dir]
    else:
        codex_model.fail_unconfirmed(offer, "hosted")
    assert pickups(page_dir) == [(outcome, None, [saved["id"], asked["id"]])]
    events = events_model.read_events(page_dir)
    # The failure answers the comment, and nothing answers an edit.
    assert [event["responds"] for event in events if event["kind"] == "reply"] == (
        [] if outcome == "queued" else [asked["id"]]
    )
    # What the mark's word follows (`activity._stand_workflows`).
    [mark] = [
        workflow["pickup"]
        for workflow in read_work(page_dir, events).durable.workflows
        if workflow["input"] == saved["id"]
    ]
    assert mark == ("queued" if outcome == "queued" else None)

    again = comment(page_dir, "Please send it.")
    with transaction_model.PageTransaction(page_dir) as page:
        carried = [event["id"] for event in delivery_model.deliverable(page)]
    # A queued message no turn has read keeps its input waiting, and the edit with it.
    assert carried == [
        saved["id"],
        *([asked["id"]] if outcome == "queued" else []),
        again["id"],
    ]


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
    comment(page_dir, "make this editable")
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    codex_model.record_taken(prompt.payload, "hosted-thread", "app-turn")
    later = comment(page_dir, "and keep the colours")

    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": delivery_hook,
            "session_id": "hosted-thread",
            "turn_id": "app-turn",
        },
    )

    envelope = inlined(hook_context(capsys.readouterr().out))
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
    """The transcript of a turn that ended can lack what its hooks handed it. The
    host's next turn takes that input up again, and asks for answers only to the
    comments still owed one, beside the page error, which owes no answer."""
    comment(page_dir, "make this editable")
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    codex_model.record_taken(prompt.payload, "hosted-thread", "app-turn")
    error = append_carried_log_record(
        page_dir, {"kind": "error", "author": "page", "text": "a widget threw"}
    )
    answered = comment(page_dir, "and keep the colours")
    unanswered = comment(page_dir, "and the font")
    tool_hook = {
        "hook_event_name": "PostToolUse",
        "session_id": "hosted-thread",
        "turn_id": "app-turn",
    }
    hooks_model.cmd_hook("codex", tool_hook)
    offered = inlined(hook_context(capsys.readouterr().out))
    [address] = [
        address
        for address in delivery_model.answer_addresses(offered)
        if address["input"]["id"] == answered["id"]
    ]
    thread_model.post_answer(address["ref"], "Done.")
    sessions_model.close_session_turn("hosted-thread")
    newest = comment(page_dir, "and the header")

    following = codex_model.prepare_codex_delivery(page_dir, harness)

    owed = codex_model.delivery_owed_updates(following.payload)
    assert [update["responds"] for update in owed] == [unanswered["id"], newest["id"]]
    [batch] = following.payload["batches"]
    assert error["id"] in [event["id"] for event in batch["events"]]


def test_a_restarted_app_server_takes_its_thread_over_with_the_unread_input(
    page_dir, capsys, dead_pid
):
    """The website starts App Server again when it dies, and resumes the thread in
    the new process. A comment a tool hook handed the old process's turn, which no
    transcript shows it read, reaches the new process's first turn with the comment
    that started it."""
    comment(page_dir, "make this editable")
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")
    codex_model.record_taken(prompt.payload, "hosted-thread", "app-turn")
    unread = comment(page_dir, "and keep the colours")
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
    newest = comment(page_dir, "now the footer")

    following = codex_model.prepare_codex_delivery(page_dir, harness)

    owed = codex_model.delivery_owed_updates(following.payload)
    assert [update["responds"] for update in owed] == [unread["id"], newest["id"]]
    assert service_model.claim_is_active(service_model.page_claim(page_dir))


def test_embedded_codex_delivery_is_durable(page_dir, monkeypatch):
    """The turn a host started takes its input once, and a page write that failed is
    made good by recording it again."""
    asked = comment(page_dir, "make this editable")
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )

    prompt = codex_model.prepare_codex_delivery(page_dir, harness)
    sessions_model.prompt_turn("hosted-thread", "app-turn")

    def failed_pickup(*args, **kwargs):
        raise OSError("page storage unavailable")

    with monkeypatch.context() as interrupted:
        interrupted.setattr(codex_model, "record_pickup", failed_pickup)
        with pytest.raises(OSError, match="page storage unavailable"):
            codex_model.record_taken(prompt.payload, "hosted-thread", "app-turn")
    assert acknowledged_through(page_dir) == 0
    for _ in range(2):
        assert codex_model.record_taken(
            prompt.payload, "hosted-thread", "app-turn"
        ) == [page_dir]

    [batch] = prompt.payload["batches"]
    assert set(batch) == {
        "page",
        "claim",
        "through_seq",
        "threads",
        "handling",
        "events",
    }
    assert batch["events"][0]["id"] == asked["id"]
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert {key: claim[key] for key in ("id", "harness", "app_server", "agent")} == {
        "id": "hosted-thread",
        "harness": "embedded",
        "app_server": os.getpid(),
        "agent": "Leaf guide",
    }
    assert (claim["turn"], claim["turn_closed"]) == ("app-turn", None)
    assert pickups(page_dir) == [("opened", "app-turn", [asked["id"]])]
    assert acknowledged_through(page_dir) == asked["seq"]
    activity = activity_reading(page_dir)
    assert (activity["state"], activity["reason"]) == ("running", None)
    assert [item["handling"] for item in activity["answers"]] == [True]
    assert activity["answers"][0]["delivery_turn"] == claim["turn"]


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
    codex_model.record_taken(prepared.payload, "hosted-thread", "app-turn")
    claim_record = service_model.page_claim(page_dir)
    assert claim_record is not None
    first_turn = claim_record["turn"]

    second = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "also change the title"},
    )
    prepared = codex_model.prepare_codex_delivery(page_dir, harness)
    codex_model.record_taken(prepared.payload, "hosted-thread", "app-turn")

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


def test_a_repeated_embedded_start_offers_the_same_input_afresh(page_dir):
    """A start the host makes again, as after it died before App Server took the
    first, captures the same input in a delivery of its own."""
    comment(page_dir, "make this editable")
    harness = harness_base_model.EmbeddedHarness(
        "hosted-thread", "Leaf guide", os.getpid()
    )
    first = codex_model.prepare_codex_delivery(page_dir, harness)
    second = codex_model.prepare_codex_delivery(page_dir, harness)

    assert second.payload["id"] != first.payload["id"]
    [batch] = second.payload["batches"]
    assert [event["text"] for event in batch["events"]] == ["make this editable"]


def test_a_start_after_a_failed_one_asks_only_for_the_visitors_retry(page_dir):
    """A start App Server never took leaves its input unread, and the website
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

    prepared = codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )

    [batch] = prepared.payload["batches"]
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


def test_a_delivery_goes_once_its_pages_do(claimed, capsys, tmp_path):
    """A delivery this Leaf reads disappears once its pages do. Another version's
    survives the scan as it was, because its session may still need it."""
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
    comment(claimed, "new input")
    assert session_model.cmd_wait(claimed) == 0
    payload, _, _ = delivered(capsys)
    frozen = delivery_model.DELIVERY.file(delivery_model.delivery_path(payload["id"]))
    assert kept.exists() and frozen.exists() and retired.exists()
    delivery_model.retire_gone_deliveries()
    assert kept.exists() and frozen.exists()
    assert not retired.exists()
    assert all(path.exists() for path in pageless)
    assert {path: path.read_bytes() for path in held} == held


def freeze_for(page_dir, *events) -> dict:
    with transaction_model.PageTransaction(page_dir) as transaction:
        batch = delivery_model.batch_data(page_dir, transaction, list(events))
    return delivery_model.freeze_delivery([batch])


def test_a_delivery_another_version_froze_is_refused_by_name(page_dir):
    payload = freeze_for(page_dir, comment(page_dir))
    envelope = delivery_model.delivery_path(payload["id"])
    delivery_model.DELIVERY.remove(envelope)
    cleanup_model.write_json(
        envelope.with_name(f"{envelope.stem}@999{envelope.suffix}"),
        {**payload, "format": "leaf-delivery/999"},
    )
    with pytest.raises(Refused, match="another Leaf version as leaf-delivery/999"):
        delivery_model.read_delivery(payload["id"])


@pytest.mark.parametrize(
    ("leaving", "recorded"),
    [("restart", True), ("transfer", False), ("end", False)],
)
@pytest.mark.parametrize("turn", ["took-it", None])
def test_codex_taking_a_delivery_is_recorded_while_the_claim_names_its_session(
    page_dir, codex_loop, leaving, recorded, turn
):
    """A turn that took a delivery has read it, and Codex's queue has not. A restart's
    new generation leaves the claim naming an older one of the same
    session, and the record still lands. Another session's claim or the session's
    end lets the page go: nothing is written there, and the input waits for whoever
    holds the page next."""
    codex_loop(page_dir)
    asked = comment(page_dir, "Taken")
    payload = freeze_for(page_dir, asked)
    if leaving == "restart":
        sessions_model.ensure_session("codex-thread", {"pid": os.getppid()})
    elif leaving == "transfer":
        record_claim(page_dir, id="successor", harness="codex", agent="Codex")
    else:
        sessions_model.end_session("codex-thread")
    with transaction_model.PageTransaction(page_dir) as page:
        assert page.active_claim is None or leaving == "transfer"

    taken = codex_model.record_taken(payload, "codex-thread", turn)

    assert taken == ([page_dir] if recorded else [])
    assert acknowledged_through(page_dir) == (asked["seq"] if recorded and turn else 0)
    phase = "opened" if turn else "queued"
    assert pickups(page_dir) == ([(phase, turn, [asked["id"]])] if recorded else [])


def test_a_replaced_page_does_not_keep_other_pages_from_being_recorded(
    tmp_path,
):
    replaced = tmp_path / "a-replaced-page"
    kept = tmp_path / "z-kept-page"
    batches = []
    for page in (replaced, kept):
        vendoring_model.cmd_init(page)
        record_claim(page, id="codex-thread", harness="codex", agent="Codex")
        asked = comment(page)
        with transaction_model.PageTransaction(page) as transaction:
            batches.append(delivery_model.batch_data(page, transaction, [asked]))
    payload = delivery_model.freeze_delivery(batches)
    shutil.rmtree(replaced)
    vendoring_model.cmd_init(replaced)
    comment(replaced, "new page")

    assert codex_model.record_taken(payload, "codex-thread", None) == [kept]
    assert pickups(replaced) == []
    assert pickups(kept) == [("queued", None, [asked["id"]])]


def test_a_codex_adapter_with_no_page_left_leaves_only_unheld_coordination_files(
    monkeypatch,
):
    """Retiring removes the adapter's own log, and leaves its leases for the next."""
    # The suite's hook marks (`isolated_session`) are not records this test makes.
    for session in HOOKED_SESSIONS:
        sessions_model.SESSION_RUNTIME.remove(
            cleanup_model.session_file(session, sessions_model.RUNTIME_SUFFIX)
        )
    monkeypatch.setattr(codex_run_model, "check_queue_command", lambda _path: None)
    codex_adapter_model.adapter_log_path("codex-thread").parent.mkdir(
        parents=True, exist_ok=True
    )
    codex_adapter_model.adapter_log_path("codex-thread").write_text("started\n")

    assert codex_run_model.run_adapter(CODEX_TASK, "codex") == 0
    assert not codex_adapter_model.adapter_log_path("codex-thread").exists()
    coordination = list(cleanup_model.sessions_home().iterdir())
    assert leases_model.adapter_lease_path("codex-thread") in coordination
    assert all(
        path.is_file() and not leases_model.lock_is_held(path) for path in coordination
    )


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

    def maybe_replace(_watch, _offers):
        if next(passes):
            if replaced:
                pytest.fail("the adapter went on after Codex replaced its copy")
            raise _NextPass
        if replaced:
            root.rename(tmp_path / "replaced")
            (root / ".git").mkdir(parents=True)
        return True

    monkeypatch.setattr(codex_run_model, "adapter_pass", maybe_replace)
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


@pytest.mark.parametrize("answered", [True, False])
def test_the_adapter_reads_from_the_page_whether_a_comment_still_needs_a_turn(
    page_dir, task, answered
):
    """The agent can answer a comment no hook has handed it, as one it read in `leaf page
    state`. The adapter saw it arrive while the turn ran, and once the turn ends it asks
    the page again, so an answered comment opens no turn and an unanswered one does."""
    begin(task)
    asked = comment(page_dir)
    assert not task.adapter.run()
    if answered:
        thread_model.post_reply(
            page_dir, {"parent": asked["id"], "responds": asked["id"]}, "Done."
        )
    task.rollout.completed("user-turn")

    task.adapter.run()
    task.adapter.run()

    assert len(task.adapter.queued) == (0 if answered else 1)
    assert pickups(page_dir) == ([] if answered else [("queued", None, [asked["id"]])])


@pytest.mark.parametrize("delivery_hook", ["UserPromptSubmit", "PostToolUse", "Stop"])
def test_a_codex_hook_hands_input_into_the_running_turn_once(
    page_dir, task, capsys, delivery_hook
):
    """A comment goes whole into the turn that is running or opening, at the first hook
    that runs, and reads Delivered at once. The task's transcript then shows it reached
    the model, so no later hook repeats it, the agent has nothing to acknowledge, and the
    adapter opens no turn for it."""
    if delivery_hook != "UserPromptSubmit":
        begin(task)
        hook("PostToolUse")
        assert not capsys.readouterr().out
    else:
        task.rollout.started("user-turn")
    asked = comment(page_dir, "Keep the existing layout")
    assert not task.adapter.run()

    hook(delivery_hook)
    output = capsys.readouterr().out
    envelope = inlined(hook_context(output))
    assert (envelope["ack"], envelope["acknowledge"]) == ("confirmed", None)
    assert [event["id"] for event in envelope["batches"][0]["events"]] == [asked["id"]]
    assert pickups(page_dir) == [("opened", "user-turn", [asked["id"]])]
    assert acknowledged_through(page_dir) == 0

    # Codex runs a hook for each of a step's parallel tool calls.
    hook("PostToolUse")
    assert not capsys.readouterr().out
    task.rollout.hooked(output)
    hook("PostToolUse")
    assert not capsys.readouterr().out
    assert acknowledged_through(page_dir) == asked["seq"]
    task.rollout.completed("user-turn")
    assert not task.adapter.run()
    assert task.adapter.queued == []
    assert pickups(page_dir) == [("opened", "user-turn", [asked["id"]])]


@pytest.mark.parametrize("read", [True, False])
def test_a_turn_a_crash_left_open_leaves_the_adapter_only_what_it_never_read(
    page_dir, task, capsys, monkeypatch, read
):
    """Codex can die just after a hook hands a comment over, and nothing then says the
    turn ended. Once the turn has been silent too long to count as running, a comment the
    transcript doesn't show gets a turn of its own, and one it shows doesn't, since the
    turn may only be in a long step."""
    begin(task)
    asked = comment(page_dir)
    hook("PostToolUse")
    output = capsys.readouterr().out
    if read:
        task.rollout.hooked(output)
    assert not task.adapter.run()

    later = datetime.now().astimezone() + timedelta(minutes=20)
    monkeypatch.setattr(presence_model, "now_iso", later.isoformat)

    assert task.adapter.run() == (not read)
    assert acknowledged_through(page_dir) == (asked["seq"] if read else 0)
    assert len(task.adapter.queued) == (0 if read else 1)
    assert not task.adapter.run()


@pytest.mark.parametrize("read", [True, False])
def test_an_interrupted_turn_leaves_the_adapter_only_what_it_never_read(
    page_dir, task, capsys, read
):
    """Codex can drop what a hook printed when the user interrupts it, and no later hook
    of that turn runs to notice. The adapter reads the transcript once the turn has ended:
    a comment it shows was read, and one it doesn't show gets a turn of its own."""
    begin(task)
    asked = comment(page_dir)
    hook("PostToolUse")
    output = capsys.readouterr().out
    if read:
        task.rollout.hooked(output)
    task.rollout.aborted("user-turn")
    hook("Interrupt")

    assert task.adapter.run() == (not read)
    assert acknowledged_through(page_dir) == (asked["seq"] if read else 0)
    assert pickups(page_dir) == [
        ("opened", "user-turn", [asked["id"]]),
        *([] if read else [("queued", None, [asked["id"]])]),
    ]
    assert not task.adapter.run()


def test_a_codex_stop_hands_late_input_into_the_turn_its_adapter_would_follow(
    page_dir, task, capsys
):
    """While the adapter runs, a comment that arrives as the turn ends goes into that
    turn through Stop: the turn the adapter's queue would open instead begins on a
    pointer Codex shows as the user's own message, so the adapter queues nothing."""
    begin(task)
    asked = comment(page_dir, "And the footer?")
    hook("Stop")
    output = capsys.readouterr().out
    assert json.loads(output)["decision"] == "block"
    assert [
        event["id"] for event in inlined(hook_context(output))["batches"][0]["events"]
    ] == [asked["id"]]
    record = sessions_model.session_record("codex-thread")
    assert sessions_model.turn_open(record, "user-turn")
    assert not task.adapter.run()
    task.rollout.hooked(output)
    thread_model.post_reply(
        page_dir, {"parent": asked["id"], "responds": asked["id"]}, "Done."
    )
    hook("Stop", stop_hook_active=True)
    assert not capsys.readouterr().out
    assert not task.adapter.run()
    assert task.adapter.queued == []


LONG_INPUT = "Long input\n" + "漢" * 4000


@pytest.mark.parametrize("delivery_hook", ["PostToolUse", "Stop"])
def test_codex_hook_keeps_oversized_input_whole_for_its_reader(
    page_dir, task, capsys, delivery_hook
):
    """Codex's native preview must never replace a complete delivery in context. The turn
    is pointed at the input once: its later tool steps, each of which renews the turn, say
    nothing more of it until the agent reads it."""
    begin(task)
    asked = comment(page_dir, LONG_INPUT)
    hook(delivery_hook)
    context = hook_context(capsys.readouterr().out)
    delivery_id = pointed(context)
    assert context == delivery_model.pointer_context(
        delivery_model.read_delivery(delivery_id)
    )
    for _ in range(2):
        hook("PostToolUse")
        assert not capsys.readouterr().out
    assert pickups(page_dir) == []

    reading = delivery_ack_model.cmd_delivery_read(delivery_id)
    assert reading["ack"] == "confirmed"
    assert reading["batches"][0]["events"][0]["text"] == LONG_INPUT
    assert pickups(page_dir) == [("opened", "user-turn", [asked["id"]])]
    assert acknowledged_through(page_dir) == asked["seq"]


@pytest.mark.parametrize(
    "text", ["Keep the layout", LONG_INPUT], ids=["inline", "pointer"]
)
@pytest.mark.parametrize("beside", ["read_plans", "freeze_delivery"])
def test_two_codex_hooks_at_once_hand_a_comment_over_once(
    page_dir, task, capsys, monkeypatch, text, beside
):
    """Codex runs a tool hook for each of a step's parallel tool calls. Here the second
    runs whole while the first is reading the pages (`beside`), or has read them and is
    about to hand over what it found. Only one of the two hands the comment over, and the
    turn's later steps say nothing more of it."""
    begin(task)
    asked = comment(page_dir, text)
    paused = getattr(hook_transport_model, beside)
    printed = []

    def run_the_other_hook(*args, **kwargs):
        monkeypatch.setattr(hook_transport_model, beside, paused)
        hook("PostToolUse")
        printed.append(capsys.readouterr().out)
        return paused(*args, **kwargs)

    monkeypatch.setattr(hook_transport_model, beside, run_the_other_hook)
    hook("PostToolUse")
    printed.append(capsys.readouterr().out)

    assert len(printed) == 2
    [context] = [hook_context(output) for output in printed if output]
    inline = delivery_model.inline_delivery(context)
    envelope = inline[0] if inline else delivery_model.read_delivery(pointed(context))
    assert [event["id"] for event in envelope["batches"][0]["events"]] == [asked["id"]]
    hook("PostToolUse")
    assert not capsys.readouterr().out


def test_a_stop_a_later_step_overtakes_leaves_its_running_check_for_the_next(
    page_dir, task, capsys, monkeypatch
):
    """A tool call's hook can finish while Stop is about to hand over a comment. That
    hook hands it over, Stop says nothing, and the check Stop would have made on the
    agent's running item is still made as the turn ends."""
    begin(task)
    declare_work(
        page_dir, "reading the traces", session="codex-thread", turn="user-turn"
    )
    comment(page_dir)
    freeze = hook_transport_model.freeze_delivery
    overtaking = []

    def overtaken(batches):
        monkeypatch.setattr(hook_transport_model, "freeze_delivery", freeze)
        hook("PostToolUse")
        overtaking.append(capsys.readouterr().out)
        return freeze(batches)

    monkeypatch.setattr(hook_transport_model, "freeze_delivery", overtaken)
    hook("Stop")
    assert not capsys.readouterr().out
    [handed] = overtaking
    assert inlined(hook_context(handed))
    task.rollout.hooked(handed)

    hook("Stop")
    assert "reading the traces" in hook_context(capsys.readouterr().out)


@pytest.mark.parametrize(
    "joined",
    [
        "Another plugin asks for tests.\n\n{}",
        "{}\n\nAnother plugin asks for tests.",
    ],
    ids=["Leaf's last", "Leaf's first"],
)
@pytest.mark.parametrize("wrapped", ["together", "apart"])
def test_a_stop_reason_joined_to_another_plugins_still_shows_its_input_was_read(
    page_dir, task, capsys, joined, wrapped
):
    """Codex can hand the model several plugins' Stop reasons in one text. The transcript
    shows Leaf's among them, so the comment it carried opens no second turn."""
    begin(task)
    asked = comment(page_dir, "Is 3 < 4 & 5 > 4?")
    hook("Stop")
    reason = json.loads(capsys.readouterr().out)["reason"]
    if wrapped == "together":
        text = hook_prompt(joined.format(reason))
    else:
        other, leaf_first = "Another plugin asks for tests.", joined.startswith("{}")
        parts = [reason, other] if leaf_first else [other, reason]
        text = "".join(map(hook_prompt, parts))
    task.rollout.write(
        "response_item",
        type="message",
        role="user",
        content=[{"type": "input_text", "text": text}],
    )
    task.rollout.completed("user-turn")

    for _ in range(2):
        assert not task.adapter.run()
    assert task.adapter.queued == []
    assert acknowledged_through(page_dir) == asked["seq"]


def test_a_transcript_confirms_input_only_on_the_page_it_came_from(
    page_dir, task, capsys, tmp_path
):
    """A copy of a page repeats its log, ids included. What the agent read from the page
    is still unread on the copy, whose thread is another one to answer."""
    begin(task)
    asked = comment(page_dir)
    copy = tmp_path / "copy"
    shutil.copytree(page_dir, copy)
    hook("PostToolUse")
    output = capsys.readouterr().out
    record_claim(copy, id="codex-thread", harness="codex", agent="Codex")
    task.rollout.hooked(output)

    delivery_model.confirm_entered(
        task.adapter.harness, {"transcript_path": str(task.rollout.path)}
    )

    assert acknowledged_through(page_dir) == asked["seq"]
    assert acknowledged_through(copy) == 0
    assert pickups(copy) == []


@pytest.mark.parametrize("ending", ["Stop", "Interrupt"])
def test_an_unread_codex_hook_pointer_falls_back_to_the_idle_queue(
    page_dir, task, capsys, ending
):
    """Input a turn was pointed at and never read opens a turn of its own. Stop points at
    it once more first, since a turn that ends on it needs no message in the user's name,
    and a turn that leaves it unread again ends."""
    begin(task)
    asked = comment(page_dir, LONG_INPUT)
    hook("PostToolUse")
    assert pointed(hook_context(capsys.readouterr().out))
    if ending == "Stop":
        hook("Stop")
        assert pointed(hook_context(capsys.readouterr().out))
        hook("PostToolUse")
        hook("Stop", stop_hook_active=True)
    else:
        hook("Interrupt")
    assert not capsys.readouterr().out
    assert sessions_model.turn_closed(sessions_model.session_record("codex-thread"))
    # A late tool hook cannot reopen the turn or point at the input again.
    hook("PostToolUse")
    assert not capsys.readouterr().out

    assert task.adapter.run()
    assert not task.adapter.run()
    [queued] = task.adapter.queued
    [batch] = delivery_model.read_delivery(queued)["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"]]
    assert pickups(page_dir) == [("queued", None, [asked["id"]])]


@pytest.mark.parametrize(
    ("delivery_hook", "prior_step"),
    [("PostToolUse", True), ("Stop", True), ("Stop", False)],
)
def test_codex_resume_without_input_delivers_in_its_first_hook(
    page_dir, task, capsys, delivery_hook, prior_step
):
    """Native turn starts cover resumes that produce no UserPromptSubmit hook.

    The adapter reads that start before it offers anything, even while the
    resumed turn's first command is running or its first boundary is Stop. Late
    old callbacks and transcript lag cannot replace that provider identity or
    reopen a closed one.
    """
    rollout = task.rollout
    begin(task, "prior")
    if not prior_step:
        sessions_model.SESSION_RUNTIME.remove(
            cleanup_model.session_file("codex-thread", sessions_model.RUNTIME_SUFFIX)
        )
    rollout.write("response_item", output="x" * 150_000)
    rollout.aborted("prior")
    hook("Interrupt", "prior")
    before = sessions_model.session_record("codex-thread")
    with rollout.path.open("a") as stream:
        stream.write(
            json.dumps(
                {
                    "type": "event_msg",
                    "timestamp": cleanup_model.now_iso(),
                    "payload": {"type": "task_started", "turn_id": "resumed"},
                }
            )
        )
    assert codex_transcript_model.sync_transcript_turn("codex-thread") == before
    with rollout.path.open("a") as stream:
        stream.write("\n")
    # Hooks start cold in separate processes; their ordering proof must also
    # work without the resident adapter's earlier source reading.
    codex_transcript_model.transcript_turns.cache_clear()
    asked = comment(page_dir, "Keep the earlier decision")
    if prior_step:
        assert not task.adapter.run()
        assert sessions_model.turn_open(
            sessions_model.session_record("codex-thread"), "resumed"
        )
    hook("PostToolUse", "prior")
    assert not capsys.readouterr().out
    hook(delivery_hook, "resumed")
    output = capsys.readouterr().out
    assert [
        event["id"] for event in inlined(hook_context(output))["batches"][0]["events"]
    ] == [asked["id"]]
    assert sessions_model.turn_open(
        sessions_model.session_record("codex-thread"), "resumed"
    )
    assert not task.adapter.run()
    assert pickups(page_dir) == [("opened", "resumed", [asked["id"]])]
    rollout.hooked(output)
    rollout.completed("prior")
    reading = codex_transcript_model.sync_transcript_turn("codex-thread")
    assert sessions_model.turn_open(reading, "resumed")
    rollout.completed("resumed")
    codex_transcript_model.transcript_turns.cache_clear()
    closed = codex_transcript_model.sync_transcript_turn("codex-thread")
    assert sessions_model.turn_closed(closed, "resumed")
    hook("PostToolUse", "resumed")
    assert sessions_model.session_record("codex-thread") == closed
    assert not task.adapter.run()
    assert task.adapter.queued == []
    # A newer prompt can precede its native transcript append.
    newest = sessions_model.prompt_turn("codex-thread", "newest")
    codex_transcript_model.transcript_turns.cache_clear()
    assert codex_transcript_model.sync_transcript_turn("codex-thread") == newest
    foreign = rollout.path.with_name("other.jsonl")
    foreign.write_text(
        rollout.path.read_text().replace('"codex-thread"', '"other-session"')
    )
    assert (
        codex_transcript_model.sync_transcript_turn("codex-thread", foreign) == newest
    )
    # Replacing the source with an earlier prefix is another lagging reading,
    # rather than proof that the new prompt ended or moved backwards.
    rollout.path.write_text("\n".join(rollout.path.read_text().splitlines()[:2]) + "\n")
    assert codex_transcript_model.sync_transcript_turn("codex-thread") == newest


def test_codex_tool_hook_reads_a_quiet_page_without_the_page_model(
    page_dir, codex_loop
):
    """Codex runs its tool hook after every tool call, so where the task's page holds
    no new input the hook reads the claim, the log and the transcript without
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
    """A comment that comes before the first tool hook since the page was claimed still
    enters this turn."""
    hook("UserPromptSubmit")
    hook("PostToolUse")
    codex_loop(page_dir)
    adapter = Adapter(monkeypatch)
    try:
        asked = comment(page_dir, "Change this before finishing")
        assert not adapter.run()
        hook("PostToolUse")
        assert [
            event["id"]
            for event in inlined(hook_context(capsys.readouterr().out))["batches"][0][
                "events"
            ]
        ] == [asked["id"]]
        assert adapter.queued == []
        assert pickups(page_dir) == [("opened", "user-turn", [asked["id"]])]
    finally:
        adapter.stop()


def _comment_before_the_first_tool_step(page_dir, task, observed) -> dict:
    """A comment that arrives while the task runs a turn whose first tool step hasn't
    come, which the adapter leaves to the turn's hooks.

    `observed` is how Leaf learned the turn started: its prompt hook, or, where no
    hook has run yet since an earlier instance ended, as when the desktop app has
    unloaded an idle chat (`sessions.end_harness_instance`), Codex's transcript, which
    that earlier instance's hooks named."""
    if observed == "prompt":
        begin(task)
    else:
        begin(task, "earlier-turn")
        task.rollout.completed("earlier-turn")
        codex_transcript_model.sync_transcript_turn("codex-thread")
        sessions_model.SESSION_RUNTIME.remove(
            cleanup_model.session_file("codex-thread", sessions_model.RUNTIME_SUFFIX)
        )
        task.rollout.started("user-turn")
    asked = comment(page_dir, "Rename the column")
    assert not task.adapter.run()
    assert sessions_model.turn_open(
        sessions_model.session_record("codex-thread"), "user-turn"
    )
    assert task.adapter.queued == []
    return asked


@pytest.mark.parametrize(
    ("observed", "boundary"),
    [("prompt", "PostToolUse"), ("prompt", "Stop"), ("transcript", "PostToolUse")],
)
def test_a_comment_before_a_turns_first_tool_step_enters_that_turn(
    page_dir, task, capsys, observed, boundary
):
    """On the queue route the adapter leaves a running turn's input to its hooks
    from the turn's start, so a comment that arrives before the first tool step
    enters at that step, or at Stop in a turn that runs none, rather than opening
    a turn of its own on a message in the user's name. That holds where the
    transcript shows the turn before its prompt hook has run."""
    asked = _comment_before_the_first_tool_step(page_dir, task, observed)
    capsys.readouterr()
    hook(boundary)
    task.rollout.hooked(capsys.readouterr().out)
    assert not task.adapter.run()
    assert task.adapter.queued == []
    assert pickups(page_dir) == [("opened", "user-turn", [asked["id"]])]


def test_a_comment_left_to_a_turn_whose_hooks_never_run_is_queued_as_it_ends(
    page_dir, task
):
    """A turn whose hooks never run still ends in Codex's transcript, which the
    queue adapter reads, so the comment it held back is queued then, when a
    pointer queued at once would have opened its own turn too."""
    asked = _comment_before_the_first_tool_step(page_dir, task, "transcript")
    task.rollout.completed("user-turn")
    assert task.adapter.run()
    assert len(task.adapter.queued) == 1
    assert pickups(page_dir) == [("queued", None, [asked["id"]])]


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


def test_a_late_codex_tool_hook_cannot_replace_a_newer_turn(page_dir, task, capsys):
    """An old async callback neither takes input nor reopens its ended turn."""
    begin(task, "old-turn")
    task.rollout.completed("old-turn")
    hook("Stop", "old-turn")
    begin(task, "new-turn")
    comment(page_dir, "For the new turn")
    hook("PostToolUse", "old-turn")
    hook("Stop", "old-turn")
    assert not capsys.readouterr().out
    assert pickups(page_dir) == []
    assert sessions_model.turn_open(
        sessions_model.session_record("codex-thread"), "new-turn"
    )


@pytest.mark.parametrize("newer", ["prompt", "step"])
def test_a_turn_that_moves_while_the_adapter_reads_takes_the_input_itself(
    page_dir, task, capsys, monkeypatch, newer
):
    """The adapter finds the task idle, or its turn gone quiet, and then a prompt or a
    tool step comes before it has offered what waits. That turn's hook hands the input
    over, so the adapter queues nothing beside it."""
    begin(task)
    if newer == "prompt":
        task.rollout.completed("user-turn")
    asked = comment(page_dir, "Before you finish")
    waiting = codex_adapter_model.waiting_delivery

    def read_then_moved(session_id):
        payload = waiting(session_id)
        if newer == "prompt":
            begin(task, "next-turn")
        else:
            hook("PostToolUse")
        return payload

    with monkeypatch.context() as moving:
        moving.setattr(codex_adapter_model, "waiting_delivery", read_then_moved)
        if newer == "step":
            moving.setattr(
                codex_adapter_model, "session_turn_running", lambda _session: False
            )
        assert not task.adapter.run()
    assert inlined(hook_context(capsys.readouterr().out))
    assert not task.adapter.run()
    assert task.adapter.queued == []
    turn = "next-turn" if newer == "prompt" else "user-turn"
    assert pickups(page_dir) == [("opened", turn, [asked["id"]])]


@pytest.mark.parametrize("loss", ["transfer", "remove"])
def test_a_codex_hook_read_survives_page_loss_after_offer(
    page_dir, task, capsys, tmp_path, loss
):
    """A lost page cannot keep a pointer's healthy sibling from being acknowledged."""
    sibling = tmp_path / "sibling"
    shutil.copytree(page_dir, sibling)
    record_claim(sibling, id="codex-thread", harness="codex", agent="Codex")
    begin(task)
    asked = comment(page_dir, LONG_INPUT)
    beside = comment(sibling, "On the other page")
    hook("PostToolUse")
    delivery_id = pointed(hook_context(capsys.readouterr().out))
    assert len(delivery_model.read_delivery(delivery_id)["batches"]) == 2
    if loss == "transfer":
        record_claim(page_dir, id="successor", harness="codex", agent="Codex")
    else:
        shutil.rmtree(page_dir)
    with pytest.raises(Refused):
        delivery_ack_model.cmd_delivery_ack(delivery_id)
    if loss == "transfer":
        claim = service_model.page_claim(page_dir)
        assert claim is not None and claim["id"] == "successor"
        assert acknowledged_through(page_dir) < asked["seq"]
        assert pickups(page_dir) == []
    assert acknowledged_through(sibling) == beside["seq"]
    assert pickups(sibling) == [("opened", "user-turn", [beside["id"]])]


@pytest.mark.parametrize("wake", ["ok", "failed", "terminal"])
def test_desktop_wake_follows_queue_acceptance_without_resending(
    page_dir, task, monkeypatch, capsys, wake
):
    asked = comment(page_dir, "Wake the chat")
    opened = []
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setenv(
        "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
        "codex_exec" if wake == "terminal" else "Codex Desktop",
    )
    monkeypatch.setenv("CODEX_HOME", str(page_dir / "no-app"))

    def open_app(arguments, **kwargs):
        # The page says the queue has the input before the wake, so a failed wake
        # cannot have the next pass send its pointer a second time.
        assert pickups(page_dir) == [("queued", None, [asked["id"]])]
        opened.append(arguments)
        if wake == "failed":
            raise subprocess.CalledProcessError(1, arguments)
        return subprocess.CompletedProcess(arguments, 0)

    monkeypatch.setattr(subprocess, "run", open_app)
    assert task.adapter.run()
    assert not task.adapter.run()
    assert len(task.adapter.queued) == 1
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
def desktop_chat(page_dir, task, monkeypatch):
    """An idle chat of the desktop app's holding one comment. `opened` gathers the deep
    links the adapter sent the app."""
    asked = comment(page_dir, "Wake the chat")
    opened = []
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "Codex Desktop")
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda arguments, **kwargs: (
            opened.append(arguments) or subprocess.CompletedProcess(arguments, 0)
        ),
    )
    return SimpleNamespace(
        adapter=task.adapter, rollout=task.rollout, asked=asked, opened=opened
    )


def test_an_open_desktop_chat_takes_input_with_no_message_in_the_users_name(
    page_dir, desktop_chat, monkeypatch, socket_dir
):
    with desktop_router(
        monkeypatch,
        socket_dir,
        {"thread-owner-discovery": OWNED, "thread-follower-start-turn": STARTED},
    ) as requests:
        assert desktop_chat.adapter.run()

    assert desktop_chat.adapter.queued == [] and desktop_chat.opened == []
    payload = inlined(sent_delivery(requests))
    assert [event["id"] for event in payload["batches"][0]["events"]] == [
        desktop_chat.asked["id"]
    ]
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
                        "codex-thread", delivery_model.read_delivery(payload["id"])
                    ),
                    "context": {},
                },
            },
        ),
    ]
    assert pickups(page_dir) == [("opened", "desktop-turn", [desktop_chat.asked["id"]])]
    assert sessions_model.turn_open(
        sessions_model.session_record("codex-thread"), "desktop-turn"
    )
    assert not desktop_chat.adapter.run()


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
    page_dir, desktop_chat, monkeypatch, capsys, answers, reason, socket_dir
):
    monkeypatch.setattr(codex_desktop_model, "OWNER_TIMEOUT", 0.1)
    with ExitStack() as stack:
        if answers is None:
            monkeypatch.setenv("CODEX_HOME", str(socket_dir))
        else:
            stack.enter_context(desktop_router(monkeypatch, socket_dir, answers))
        assert desktop_chat.adapter.run()

    assert len(desktop_chat.adapter.queued) == 1
    assert desktop_chat.opened == [["open", "-g", "codex://threads/wake/codex-thread"]]
    [logged] = capsys.readouterr().err.splitlines()
    assert "queueing instead" in logged and reason in logged
    assert pickups(page_dir) == [("queued", None, [desktop_chat.asked["id"]])]


def test_reading_a_pointer_one_page_refuses_still_shows_the_other_pages_input(
    page_dir, task, tmp_path, capsys
):
    """A page can go to another session before the agent reads a pointer to it and to a
    second page. Leaf acknowledges the second page's comment, so the agent is shown it,
    with a note of what was refused."""
    other = tmp_path / "other"
    vendoring_model.cmd_init(other)
    record_claim(other, id="codex-thread", harness="codex", agent="Codex")
    begin(task)
    batches = []
    for page in (page_dir, other):
        asked = comment(page)
        with transaction_model.PageTransaction(page) as transaction:
            batches.append(delivery_model.batch_data(page, transaction, [asked]))
    payload = delivery_model.freeze_delivery(batches)
    record_claim(page_dir, id="another-session", harness="codex", agent="Codex")
    capsys.readouterr()

    reading = delivery_ack_model.cmd_delivery_read(payload["id"])

    assert reading["batches"] == payload["batches"]
    [noted] = [json.loads(line) for line in capsys.readouterr().err.splitlines()]
    assert noted["code"] == "delivery-partly-acknowledged"
    assert str(page_dir) in noted["text"]
    assert acknowledged_through(page_dir) == 0
    assert acknowledged_through(other) == asked["seq"]


def queue_prompt(delivery_id: str) -> str:
    """The message Codex's queue opens a turn with."""
    return delivery_model.delivery_pointer_xml(delivery_id)


def test_input_codex_queued_and_never_opens_is_queued_once_and_stays_unread(
    page_dir, task
):
    """Codex can take a pointer and keep it: its chat is closed, or it lost the message.
    However long the session stays idle, and whichever adapter looks, the comment is
    queued once, and the page goes on saying the agent hasn't read it."""
    asked = comment(page_dir)
    assert task.adapter.run()
    for _ in range(3):
        assert not task.adapter.run()
    task.adapter.restart()
    assert not task.adapter.run()
    assert len(task.adapter.queued) == 1
    assert pickups(page_dir) == [("queued", None, [asked["id"]])]
    assert [(item["state"], item["taken_in"]) for item in owed_answers(page_dir)] == [
        ("waiting", False)
    ]
    assert page_state(page_dir)["user_unacknowledged"] == 1


def test_comments_sent_while_a_pointer_waits_share_the_turn_it_opens(
    page_dir, task, capsys
):
    """Codex can take seconds to open a queued pointer, and the user goes on commenting.
    The turn it opens is handed the later comment by its hooks, so a second pointer would
    only open a second turn on input the first had read."""
    asked = comment(page_dir)
    assert task.adapter.run()
    later = comment(page_dir, "And the footer")
    assert not task.adapter.run()
    [queued] = task.adapter.queued

    task.rollout.started("queued-turn")
    hook("UserPromptSubmit", "queued-turn", prompt=queue_prompt(queued))
    delivery_ack_model.cmd_delivery_read(queued)
    capsys.readouterr()
    hook("PostToolUse", "queued-turn")
    output = capsys.readouterr().out
    assert [
        event["id"] for event in inlined(hook_context(output))["batches"][0]["events"]
    ] == [later["id"]]
    task.rollout.hooked(output)
    task.rollout.completed("queued-turn")
    for _ in range(2):
        assert not task.adapter.run()
    assert task.adapter.queued == [queued]
    assert pickups(page_dir)[1:] == [
        ("opened", "queued-turn", [asked["id"]]),
        ("opened", "queued-turn", [later["id"]]),
    ]


def test_a_comment_after_a_pointer_codex_never_opened_gets_a_turn_of_its_own(
    page_dir, task, monkeypatch
):
    """Codex can lose the pointer it queued, as where the user deletes it. Leaf waits on
    it only as long as Codex may take to open one, so a comment that comes after it
    still reaches the idle session."""
    asked = comment(page_dir)
    assert task.adapter.run()
    later = comment(page_dir, "And the footer")
    assert not task.adapter.run()
    past = time.monotonic() + codex_adapter_model.SETTLE_WINDOW + 1
    monkeypatch.setattr(
        codex_adapter_model, "time", SimpleNamespace(monotonic=lambda: past)
    )

    assert task.adapter.run()
    assert not task.adapter.run()
    [_, second] = task.adapter.queued
    [batch] = delivery_model.read_delivery(second)["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"], later["id"]]


def test_a_comment_after_an_interrupted_queued_turn_gets_a_turn_with_what_it_left(
    page_dir, task
):
    """The user interrupts the turn a pointer opened before the agent read it. The
    pointer is spent, so their next comment opens a turn, which carries both."""
    asked = comment(page_dir)
    assert task.adapter.run()
    task.rollout.started("queued-turn")
    hook(
        "UserPromptSubmit",
        "queued-turn",
        prompt=queue_prompt(task.adapter.queued[0]),
    )
    task.rollout.aborted("queued-turn")
    hook("Interrupt", "queued-turn")
    assert not task.adapter.run()

    later = comment(page_dir, "And the footer")
    assert task.adapter.run()
    assert not task.adapter.run()
    [_, second] = task.adapter.queued
    [batch] = delivery_model.read_delivery(second)["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"], later["id"]]


@pytest.mark.parametrize("answered", [True, False])
def test_queued_input_enters_the_next_turn_and_its_old_pointer_asks_nothing_new(
    page_dir, task, capsys, answered
):
    """The user prompts Codex themselves before it has opened the pointer it was queued.
    That turn's hook hands the comment over whole. When Codex then opens the pointer, no
    hook asks for the comment again, and reading it says which turn already took it, with
    the answer still owed only where that turn left it."""
    asked = comment(page_dir)
    assert task.adapter.run()
    [queued] = task.adapter.queued

    begin(task, "typed-turn")
    output = capsys.readouterr().out
    assert [
        event["id"] for event in inlined(hook_context(output))["batches"][0]["events"]
    ] == [asked["id"]]
    task.rollout.hooked(output)
    hook("PostToolUse", "typed-turn")
    if answered:
        thread_model.post_reply(
            page_dir, {"parent": asked["id"], "responds": asked["id"]}, "Done."
        )
    capsys.readouterr()
    hook("Stop", "typed-turn")
    if not answered:
        assert "1 acknowledged user update with no answer" in capsys.readouterr().out
        hook("Stop", "typed-turn", stop_hook_active=True)
    task.rollout.completed("typed-turn")
    assert not capsys.readouterr().out
    assert not task.adapter.run()

    task.rollout.started("queued-turn")
    hook("UserPromptSubmit", "queued-turn", prompt=queue_prompt(queued))
    prompted = capsys.readouterr().out
    if answered:
        assert not prompted
    else:
        assert delivery_model.inline_delivery(hook_context(prompted)) is None
    delivery_ack_model.cmd_delivery_read(queued)
    repeat = json.loads(capsys.readouterr().err.splitlines()[0])
    assert repeat["code"] == "delivery-repeated"
    assert repeat["values"]["turns"] == ["typed-turn"]
    assert len(repeat["values"]["answers"]) == (0 if answered else 1)
    if answered:
        hook("Stop", "queued-turn")
        assert not capsys.readouterr().out
        assert owed_answers(page_dir) == []
    task.rollout.completed("queued-turn")
    assert not task.adapter.run()
    assert task.adapter.queued == [queued]


def test_the_turn_a_queued_pointer_opens_is_not_handed_its_input_twice(
    page_dir, task, capsys
):
    """The pointer is the turn's prompt, so its hooks say nothing of that input while the
    agent has yet to read it, and Stop hands it over whole to a turn that never did."""
    asked = comment(page_dir)
    assert task.adapter.run()
    [queued] = task.adapter.queued
    task.rollout.started("queued-turn")
    hook("UserPromptSubmit", "queued-turn", prompt=queue_prompt(queued))
    for _ in range(2):
        hook("PostToolUse", "queued-turn")
    assert not capsys.readouterr().out

    hook("Stop", "queued-turn")
    context = hook_context(capsys.readouterr().out)
    assert [event["id"] for event in inlined(context)["batches"][0]["events"]] == [
        asked["id"]
    ]


def test_queued_delivery_read_on_resume_before_any_hook(page_dir, task):
    """After a restart only the transcript may know which turn reads the queue."""
    begin(task)
    task.rollout.completed("user-turn")
    asked = comment(page_dir)
    assert task.adapter.run()
    [queued] = task.adapter.queued
    with pytest.raises(Refused, match="receiving provider turn has ended"):
        delivery_ack_model.cmd_delivery_read(queued)

    task.rollout.started("resumed")
    delivery_ack_model.cmd_delivery_read(queued)
    assert pickups(page_dir) == [
        ("queued", None, [asked["id"]]),
        ("opened", "resumed", [asked["id"]]),
    ]


def test_a_wait_is_acknowledged_in_a_turn_no_hook_has_recorded(page_dir, task):
    """A task whose hooks aren't running reads its input with `leaf wait`, in a turn
    only the transcript names. Its acknowledgement records the input as read in that
    turn, so the page shows it delivered and the next wait has nothing to return."""
    begin(task)
    task.rollout.completed("user-turn")
    asked = comment(page_dir)
    task.adapter.watch.release()
    waited = leaf("wait", page_dir)
    assert waited.exit_code == 0, waited.output
    delivery = json.loads(waited.stdout)["id"]
    with pytest.raises(Refused, match="receiving provider turn has ended"):
        delivery_ack_model.cmd_delivery_ack(delivery)

    task.rollout.started("resumed")
    delivery_ack_model.cmd_delivery_ack(delivery)
    assert pickups(page_dir) == [("opened", "resumed", [asked["id"]])]
    with transaction_model.PageTransaction(page_dir) as page:
        assert delivery_model.deliverable(page) == []


def sent_delivery(requests):
    """The tool output of the one start `requests` hold, failing if they hold more."""
    [start] = [r for r in requests if r["method"] == "thread-follower-start-turn"]
    return start["params"]["turnStart"]["request"]["toolOutput"]["output"]


UNCONFIRMED_STARTS = [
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
]


@pytest.mark.parametrize("start", UNCONFIRMED_STARTS)
def test_a_desktop_start_the_app_may_have_run_is_settled_from_the_transcript(
    page_dir, desktop_chat, monkeypatch, capsys, start, socket_dir
):
    if start is None:
        # Only a lost answer waits out the bound. An answer arriving after a short
        # one would read as lost too, and the arm would test nothing of its own.
        monkeypatch.setattr(codex_desktop_model, "START_TIMEOUT", 0.2)
    answers = {"thread-owner-discovery": OWNED, "thread-follower-start-turn": start}
    adapter, rollout = desktop_chat.adapter, desktop_chat.rollout
    with desktop_router(monkeypatch, socket_dir, answers) as requests:
        assert not adapter.run()
    output = sent_delivery(requests)
    assert "unconfirmed" in capsys.readouterr().err

    # Until the transcript settles it, nothing else is offered or sent. The router is
    # gone, so a second start would show as a queued message.
    assert not adapter.run()
    rollout.started("other-turn")
    rollout.completed("other-turn")
    assert not adapter.run()
    assert pickups(page_dir) == []
    rollout.started("desktop-turn")
    rollout.tool_output("desktop-turn", output)
    assert not adapter.run()
    assert adapter.queued == [] and desktop_chat.opened == []
    assert pickups(page_dir) == [("opened", "desktop-turn", [desktop_chat.asked["id"]])]
    assert acknowledged_through(page_dir) == desktop_chat.asked["seq"]


def test_an_adapter_restarted_after_an_unconfirmed_start_reads_the_transcript_first(
    page_dir, desktop_chat, monkeypatch, socket_dir
):
    """The start the last adapter never heard back from is on no page, so its successor
    reads the chat's transcript before it offers the same input: a turn that took it isn't
    given it again, and the agent holds a reference it can answer it by."""
    monkeypatch.setattr(codex_desktop_model, "START_TIMEOUT", 0.2)
    with desktop_router(
        monkeypatch, socket_dir, {"thread-owner-discovery": OWNED}
    ) as requests:
        assert not desktop_chat.adapter.run()
    output = sent_delivery(requests)
    desktop_chat.rollout.started("desktop-turn")
    desktop_chat.rollout.tool_output("desktop-turn", output)
    desktop_chat.rollout.completed("desktop-turn")

    desktop_chat.adapter.restart()
    assert not desktop_chat.adapter.run()

    asked = desktop_chat.asked["id"]
    assert desktop_chat.adapter.queued == []
    assert pickups(page_dir) == [("opened", "desktop-turn", [asked])]
    assert delivered_ref(page_dir, asked).startswith(inlined(output)["id"])


@pytest.mark.parametrize(
    ("last_turn", "failed"),
    [
        pytest.param(None, True, id="no turn since"),
        # A start may still steer into a running turn at its next boundary.
        pytest.param(0, False, id="a turn running now"),
        pytest.param(3600, True, id="a turn a crash left open an hour ago"),
    ],
)
def test_a_desktop_start_the_transcript_never_shows_fails_once_the_chat_is_idle(
    page_dir, desktop_chat, monkeypatch, last_turn, failed, socket_dir
):
    """The user is told on their comment that nothing confirmed it, and Leaf doesn't send
    it again by itself."""
    adapter = desktop_chat.adapter
    monkeypatch.setattr(codex_desktop_model, "START_TIMEOUT", 0.2)
    with desktop_router(
        monkeypatch, socket_dir, {"thread-owner-discovery": OWNED}
    ) as requests:
        assert not adapter.run()
    sent_delivery(requests)
    assert not adapter.run()
    assert pickups(page_dir) == []

    past = time.monotonic() + codex_adapter_model.SETTLE_WINDOW + 1
    monkeypatch.setattr(
        codex_adapter_model, "time", SimpleNamespace(monotonic=lambda: past)
    )
    if last_turn is not None:
        started = datetime.now().astimezone() - timedelta(seconds=last_turn)
        desktop_chat.rollout.started("later-turn", at=started)
    for _ in range(2):
        assert not adapter.run()
    assert adapter.queued == [] and desktop_chat.opened == []
    assert pickups(page_dir) == (
        [("failed", None, [desktop_chat.asked["id"]])] if failed else []
    )
    assert [
        event.get("failure")
        for event in events_model.read_events(page_dir)
        if event["kind"] == "reply"
    ] == ([codex_model.UNCONFIRMED_DELIVERY] if failed else [])


def test_a_desktop_start_nothing_confirms_fails_only_what_no_turn_has_read(
    page_dir, desktop_chat, monkeypatch, capsys, socket_dir
):
    """While Leaf waits to learn whether the app started its turn, the user prompts the
    chat, and that turn's hook hands the comment over. The agent has it, so once the wait
    runs out the user isn't told to send it again."""
    adapter, rollout = desktop_chat.adapter, desktop_chat.rollout
    monkeypatch.setattr(codex_desktop_model, "START_TIMEOUT", 0.2)
    with desktop_router(monkeypatch, socket_dir, {"thread-owner-discovery": OWNED}):
        assert not adapter.run()
    rollout.started("typed-turn")
    capsys.readouterr()
    hook("UserPromptSubmit", "typed-turn")
    rollout.hooked(capsys.readouterr().out)
    rollout.completed("typed-turn")
    past = time.monotonic() + codex_adapter_model.SETTLE_WINDOW + 1
    monkeypatch.setattr(
        codex_adapter_model, "time", SimpleNamespace(monotonic=lambda: past)
    )

    for _ in range(2):
        assert not adapter.run()

    asked = desktop_chat.asked
    assert pickups(page_dir) == [("opened", "typed-turn", [asked["id"]])]
    assert acknowledged_through(page_dir) == asked["seq"]
    assert not any(
        event["kind"] == "reply" for event in events_model.read_events(page_dir)
    )
    later = comment(page_dir, "And the footer")
    assert adapter.run()
    [batch] = delivery_model.read_delivery(adapter.queued[0])["batches"]
    assert [event["id"] for event in batch["events"]] == [later["id"]]


def test_a_desktop_start_nothing_confirms_fails_an_update_an_earlier_owner_read(
    page_dir, desktop_chat, monkeypatch, socket_dir
):
    """A comment another session read and never answered is owed by the page's new owner,
    though the page counts it as acknowledged. The user hears that nothing confirmed its
    start as they do for a new comment, and Leaf doesn't send it again."""
    asked = desktop_chat.asked
    with transaction_model.PageTransaction(page_dir) as page:
        delivery_model.record_ack(page, asked["seq"])
    monkeypatch.setattr(codex_desktop_model, "START_TIMEOUT", 0.2)
    with desktop_router(
        monkeypatch, socket_dir, {"thread-owner-discovery": OWNED}
    ) as requests:
        assert not desktop_chat.adapter.run()
    [batch] = inlined(sent_delivery(requests))["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"]]
    past = time.monotonic() + codex_adapter_model.SETTLE_WINDOW + 1
    monkeypatch.setattr(
        codex_adapter_model, "time", SimpleNamespace(monotonic=lambda: past)
    )

    for _ in range(3):
        assert not desktop_chat.adapter.run()
    assert desktop_chat.adapter.queued == []
    assert [
        event["failure"]
        for event in events_model.read_events(page_dir)
        if event["kind"] == "reply"
    ] == [codex_model.UNCONFIRMED_DELIVERY]


def test_a_refused_desktop_start_stays_for_the_queue_when_the_queue_fails(
    page_dir, desktop_chat, monkeypatch, socket_dir
):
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
            desktop_chat.adapter.run()
    assert desktop_chat.adapter.run()
    assert len(desktop_chat.adapter.queued) == 1
    assert pickups(page_dir) == [("queued", None, [desktop_chat.asked["id"]])]


def failing_page_writes(monkeypatch):
    """Page writes that fail, as on a full disk, inside the context this returns."""

    @contextmanager
    def failing():
        def fail(*args, **kwargs):
            raise OSError("page storage unavailable")

        with monkeypatch.context() as interrupted:
            interrupted.setattr(codex_model, "record_pickup", fail)
            yield

    return failing()


@pytest.mark.parametrize("route", ["queue", "desktop"])
def test_codex_takes_a_delivery_once_though_its_page_writes_fail(
    page_dir, desktop_chat, monkeypatch, socket_dir, route
):
    """Codex has the delivery and the page can't be written. The adapter writes the page
    on a later pass and sends nothing again meanwhile."""
    adapter = desktop_chat.adapter
    with ExitStack() as stack:
        if route == "desktop":
            stack.enter_context(
                desktop_router(
                    monkeypatch,
                    socket_dir,
                    {
                        "thread-owner-discovery": OWNED,
                        "thread-follower-start-turn": STARTED,
                    },
                )
            )
        else:
            monkeypatch.setenv("CODEX_HOME", str(socket_dir))
        with failing_page_writes(monkeypatch):
            for _ in range(3):
                with pytest.raises(OSError, match="page storage unavailable"):
                    adapter.run()
    assert pickups(page_dir) == []
    assert not adapter.run()
    assert not adapter.run()
    asked = desktop_chat.asked["id"]
    assert pickups(page_dir) == [
        ("queued", None, [asked])
        if route == "queue"
        else ("opened", "desktop-turn", [asked])
    ]
    assert len(adapter.queued) == (1 if route == "queue" else 0)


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
def test_codex_input_queued_twice_tells_its_second_turn_it_repeats(
    page_dir, task, monkeypatch, capsys, answered
):
    """`codex queue` takes no message id and lists nothing back, so an adapter that dies
    before the page says the queue has the input leaves its successor to queue it again,
    and Codex runs a turn for each. The second turn's read says an earlier turn already
    picked the input up, and names what it still owes, so that turn repeats no work."""
    asked = comment(page_dir, "Name the release")
    with failing_page_writes(monkeypatch), pytest.raises(OSError):
        task.adapter.run()
    task.adapter.restart()
    assert task.adapter.run()
    [first, second] = task.adapter.queued

    [first_ack] = _read_in("first-queued-turn", first, capsys)
    assert first_ack["code"] == "delivery-acknowledged"
    if answered:
        thread_model.post_reply(
            page_dir, {"parent": asked["id"], "responds": asked["id"]}, "Named it."
        )
    [repeat, second_ack] = _read_in("second-queued-turn", second, capsys)
    assert second_ack["code"] == "delivery-acknowledged"
    assert repeat["code"] == "delivery-repeated"
    assert repeat["values"]["turns"] == ["first-queued-turn"]
    owed = (
        f"`leaf thread reply {delivered_ref(page_dir, asked['id'])}`"
        if not answered
        else None
    )
    assert repeat["values"]["answers"] == ([] if answered else [owed])


def test_a_queued_turn_that_reads_before_the_retry_takes_the_delivery_once(
    page_dir, task, monkeypatch, capsys
):
    """A turn that opens on the first pointer and reads it before the next adapter looks
    leaves nothing waiting, so that adapter queues nothing more."""
    asked = comment(page_dir, "Name the release")
    with failing_page_writes(monkeypatch), pytest.raises(OSError):
        task.adapter.run()
    [queued] = task.adapter.queued
    [first_ack] = _read_in("queued-turn", queued, capsys)
    assert first_ack["code"] == "delivery-acknowledged"
    task.adapter.restart()
    assert not task.adapter.run()
    assert task.adapter.queued == [queued]
    assert pickups(page_dir) == [("opened", "queued-turn", [asked["id"]])]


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
    caller, end = socket.socketpair()
    adapter = spawn(
        [
            *LEAF_COMMAND,
            "codex",
            "run",
            "--codex-path",
            str(program),
            "--harness",
            harness_model.harness_argument(CODEX_TASK),
            "--handshake",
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
    page_dir, task, monkeypatch, capsys, pending
):
    begin(task, "provider")
    if pending:
        comment(page_dir, "For the new prompt")
    policy = hook_transport_model.stop_continues
    newer = []

    def supersede(plans, handing, **policy_input):
        newer.append(sessions_model.prompt_turn("codex-thread", "provider"))
        return policy(plans, handing, **policy_input)

    monkeypatch.setattr(hook_transport_model, "stop_continues", supersede)
    hook("Stop", "provider")
    assert capsys.readouterr().out == ""
    assert sessions_model.session_record("codex-thread") == newer[0]
    assert pickups(page_dir) == []


def _near_codex_limit_text(page_dir: Path, headroom: int = 40) -> str:
    """Comment text sized so an inline delivery of it fits Codex's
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
    )
    return "x" * (limit - inline_bytes(delivery) - headroom)


def inline_bytes(delivery: dict) -> int:
    envelope = delivery_model.confirmed_envelope(delivery)
    return len(delivery_model.inline_context(envelope).encode())


def fits_alone(delivery: dict) -> bool:
    """Whether Codex would show the delivery whole with nothing beside it."""
    return codex_harness_model.CodexHarness.fits_hook_context(
        delivery_model.inline_context(delivery_model.confirmed_envelope(delivery))
    )


@pytest.mark.parametrize("mode", ["inline", "pointer"])
def test_codex_stop_keeps_owed_reminders_alongside_offered_input(
    page_dir, task, capsys, mode
):
    """Codex Stop composes the input it hands over with owed reminders and sizes the
    combined output against `CodexHarness.fits_hook_context`, so an older owed
    answer is not dropped before the repeated Stop and combined output never
    exceeds Codex's spill limit."""
    begin(task, "provider")
    older_delivery = freeze_for(page_dir, comment(page_dir, "Older comment A"))
    delivery_model.receive(older_delivery, "codex-thread")
    new_text = "New comment B" if mode == "inline" else _near_codex_limit_text(page_dir)
    comment(page_dir, new_text)
    hook("Stop", "provider")
    reason = hook_context(capsys.readouterr().out)
    fits = codex_harness_model.CodexHarness.fits_hook_context
    assert fits(reason)
    assert "Leaf needs attention:" in reason
    assert older_delivery["id"] in reason
    if mode == "inline":
        inline = delivery_model.inline_delivery(reason)
        assert inline is not None
        envelope, after = inline
        assert envelope["batches"][0]["events"][0]["text"] == new_text
        assert older_delivery["id"] in after
    else:
        # The inline envelope fits on its own; only combining it with
        # the owed reminder pushes it past Codex's spill limit.
        delivery = delivery_model.read_delivery(pointed(reason))
        assert fits_alone(delivery)
        assert delivery_model.pointer_context(delivery) in reason


def test_codex_tool_hook_falls_back_to_pointer_when_renewal_pushes_inline_past_limit(
    page_dir, task, capsys
):
    """A near-limit inline delivery combined with a due status renewal falls back
    to its pointer so the whole PostToolUse context stays under Codex's spill
    limit."""
    begin(task, "provider")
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
    comment(page_dir, _near_codex_limit_text(page_dir))
    hook("PostToolUse", "provider")
    context = hook_context(capsys.readouterr().out)
    delivery = delivery_model.read_delivery(pointed(context))
    assert fits_alone(delivery)
    assert codex_harness_model.CodexHarness.fits_hook_context(context)
    assert delivery_model.pointer_context(delivery) in context
    [offer] = read_observations(page_dir, types=("hook_delivery",))
    assert (offer["harness"], offer["session"], offer["hook"]) == (
        "codex",
        "codex-thread",
        "PostToolUse",
    )
    assert offer["delivery"] == delivery["id"] and offer["reason"] == "context_limit"
    assert (
        offer["candidateBytes"]
        > offer["limitBytes"]
        >= offer["contextBytes"]
        == len(context.encode())
    )
    assert "working on thing" in context
