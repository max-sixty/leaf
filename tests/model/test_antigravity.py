"""Antigravity harness lifecycle: hook normalization, PreInvocation
inline/pointer delivery, Stop continuation and cancellation,
ConversationService live turn & title polling, agentapi nudges with Desktop App
endpoint recovery, framed loopback cookie headers, and
structured inference through `agy`."""

import io
import json
import os
import subprocess
import urllib.error
import urllib.request
from email.message import Message
from pathlib import Path
from types import SimpleNamespace

import pytest
from interact_support import (
    activity_reading,
    append_carried_log_record,
    record_claim,
    serving,
    wait_for,
)

from leaf.agents import wake as wake_model
from leaf.agents.inference import antigravity as antigravity_inference
from leaf.agents.inference import base as inference_base
from leaf.agents.inference import dispatch as inference_dispatch
from leaf.base import loaded_copy as loaded_copy_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as state_model
from leaf.base.harnesses import antigravity as antigravity_model
from leaf.commands import hooks as hooks_model
from leaf.pages import hosting as hosting_model


@pytest.fixture
def agy_claimed(page_dir, monkeypatch):
    """A page claimed by an Antigravity conversation whose hooks run this tree."""
    sid = "agy-session-1"
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", sid)
    record_claim(page_dir, id=sid, harness="antigravity", agent="Antigravity")
    serving(page_dir, 1)
    return page_dir, sid


def _session_record(sid: str) -> dict:
    rec = sessions_model.session_record(sid)
    assert rec is not None
    return rec


def _run_hook(payload: dict, capsys) -> dict:
    """What the hook handed Antigravity: nothing where it let the event go on."""
    hooks_model.cmd_hook("antigravity", payload)
    out = capsys.readouterr().out
    return json.loads(out) if out else {}


class _FakeJsonResponse:
    def __init__(self, body: dict):
        self._body = json.dumps(body).encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


def test_pre_invocation_and_stop_full_turn_lifecycle(agy_claimed, capsys, monkeypatch):
    """`PreInvocation` opens the turn at invocation 0, injects pending input as a
    `systemMessage` step inline (or pointer above 48 KiB), delivers mid-turn input
    at invocation > 0 without reopening, `Stop` continues when input or answers owed
    are pending and closes when settled, and `USER_CANCELED` closes without
    continuing."""
    page_dir, sid = agy_claimed
    # Close any initial turn.
    sessions_model.close_session_turn(sid)

    # 1. Idle PreInvocation(0) with pending comment -> opens turn and injects inline.
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Please check section 2."},
    )
    out = _run_hook(
        {
            "hookEventName": "PreInvocation",
            "conversationId": sid,
            "invocationNum": 0,
        },
        capsys,
    )
    steps = out.get("injectSteps")
    assert isinstance(steps, list) and len(steps) == 1
    msg = steps[0]["systemMessage"]["systemMessage"]
    assert comment["id"] in msg
    assert "Please check section 2." in msg
    rec = sessions_model.session_record(sid)
    assert rec is not None and rec["turn_closed"] is None
    first_turn = rec["turn"]

    # 2. Mid-turn PreInvocation(1) with no new input -> nothing, in the same turn.
    out = _run_hook(
        {
            "hookEventName": "PreInvocation",
            "conversationId": sid,
            "invocationNum": 1,
        },
        capsys,
    )
    assert out == {}
    assert _session_record(sid)["turn"] == first_turn

    # 3. Mid-turn PreInvocation(2) with a new comment -> delivers in same turn.
    comment2 = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Also update pricing."}
    )
    out = _run_hook(
        {
            "hookEventName": "PreInvocation",
            "conversationId": sid,
            "invocationNum": 2,
        },
        capsys,
    )
    assert comment2["id"] in out["injectSteps"][0]["systemMessage"]["systemMessage"]
    assert _session_record(sid)["turn"] == first_turn

    # 4. Stop(NO_TOOL_CALL) while answers are owed -> continues turn with reason.
    out = _run_hook(
        {
            "hookEventName": "Stop",
            "conversationId": sid,
            "terminationReason": "NO_TOOL_CALL",
        },
        capsys,
    )
    assert out["decision"] == "continue"
    assert out.get("reason")
    assert _session_record(sid)["turn_closed"] is None

    # 5. Stop(USER_CANCELED) -> Interrupt: closes turn without continuing.
    out = _run_hook(
        {
            "hookEventName": "Stop",
            "conversationId": sid,
            "terminationReason": "USER_CANCELED",
        },
        capsys,
    )
    assert out == {}
    assert _session_record(sid)["turn_closed"] is not None


def test_pre_invocation_uses_pointer_above_48kb_cap(agy_claimed, capsys):
    """A delivery exceeding Antigravity's 48 KiB step cap falls back to a pointer
    referencing the frozen delivery file rather than being silently truncated."""
    page_dir, sid = agy_claimed
    sessions_model.close_session_turn(sid)
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "x" * 52_000}
    )
    out = _run_hook(
        {
            "hookEventName": "PreInvocation",
            "conversationId": sid,
            "invocationNum": 0,
        },
        capsys,
    )
    msg = out["injectSteps"][0]["systemMessage"]["systemMessage"]
    limit = antigravity_model.AntigravityHarness.hook_context_bytes
    assert limit is not None
    assert len(msg.encode()) < limit
    assert "<leaf-delivery" in msg
    assert "delivery read" in msg


def test_stop_allow_nudges_pending_input_after_closing_turn(
    agy_claimed, capsys, monkeypatch
):
    """When Stop closes an idle turn and pending input arrived before close,
    Antigravity nudges the session if `input_wakes()` is true."""
    _page_dir, sid = agy_claimed
    nudged = []
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness, "input_wakes", lambda self: True
    )
    monkeypatch.setattr(wake_model, "wake_session", lambda s: nudged.append(s))
    # Open turn; with input_wakes() true, Stop allows closing and nudges pending input.
    sessions_model.open_session_turn(sid)
    out = _run_hook(
        {
            "hookEventName": "Stop",
            "conversationId": sid,
            "terminationReason": "NO_TOOL_CALL",
        },
        capsys,
    )
    assert out == {}
    assert _session_record(sid)["turn_closed"] is not None
    assert nudged == [sid]


def test_antigravity_endpoint_and_nonblocking_nudge(monkeypatch, tmp_path):
    """A session records its endpoint from `ANTIGRAVITY_LS_ADDRESS` (including
    an empty CSRF token for `agy acp`), ignores dead endpoints, and `nudge`
    spawns `agentapi send-message` non-blocking (`Popen`)."""
    fake_exe = tmp_path / "agy-bin"
    fake_exe.write_text("#!/bin/sh\nexit 0\n")
    fake_exe.chmod(0o755)

    # Dead session returns no endpoint.
    sid_dead = "agy-dead-cli"
    antigravity_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid_dead, "antigravity"),
        {"address": "127.0.0.1:11111", "token": "", "pid": 999999},
    )
    assert antigravity_model.antigravity_endpoint(sid_dead) is None

    # CLI (`agy acp`) sets ANTIGRAVITY_LS_ADDRESS with an empty CSRF token (`""`);
    # record_endpoint must persist it rather than dropping the endpoint.
    sid_empty = "agy-cli-empty-csrf"
    monkeypatch.setenv("ANTIGRAVITY_LS_ADDRESS", "127.0.0.1:54321")
    monkeypatch.setenv("ANTIGRAVITY_CSRF_TOKEN", "")
    antigravity_model.AntigravityHarness(sid_empty, "Antigravity").record_endpoint(
        os.getpid()
    )
    ep_empty = antigravity_model.antigravity_endpoint(sid_empty)
    assert ep_empty is not None
    assert ep_empty["address"] == "127.0.0.1:54321"
    assert ep_empty["token"] == ""

    # Live session with CSRF token and agentapi exe records them and nudges non-blocking.
    sid = "agy-live-conv"
    monkeypatch.setenv("ANTIGRAVITY_LS_ADDRESS", "127.0.0.1:58802")
    monkeypatch.setenv("ANTIGRAVITY_CSRF_TOKEN", "live-tok")
    monkeypatch.setenv("ANTIGRAVITY_AGENTAPI_EXE", str(fake_exe))
    harness = antigravity_model.AntigravityHarness(sid, "Antigravity")
    harness.record_endpoint(os.getpid())
    assert harness.input_wakes() is True

    calls = []

    def fake_popen(cmd, **kwargs):
        calls.append((cmd, kwargs))
        return SimpleNamespace(pid=12345, returncode=0, communicate=lambda: (b"", b""))

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    assert harness.nudge(
        lambda: "/page has new input. “Please review”", title="Leaf: new input"
    )
    assert len(calls) == 1
    cmd, kwargs = calls[0]
    assert cmd[:6] == [
        str(fake_exe),
        "agentapi",
        "send-message",
        "--title",
        "Leaf: new input",
        sid,
    ]
    assert cmd[6] == "/page has new input. “Please review”"
    assert kwargs["start_new_session"] is True
    assert kwargs["env"]["ANTIGRAVITY_LS_ADDRESS"] == "127.0.0.1:58802"
    assert kwargs["env"]["ANTIGRAVITY_CSRF_TOKEN"] == "live-tok"


def test_antigravity_live_turn_and_session_name_and_cli_404_cache(monkeypatch):
    """Desktop App's `ConversationService/GetConversation` drives `live_turn()`
    and `session_name()`, caches multiple sessions per `REGISTRY_READ_S` bucket,
    keeps a per-conversation Connect `not_found` 404 from blacklisting the
    Desktop App LS, and negative-caches CLI's unimplemented 404 per LS address."""
    sid = "agy-live-1"
    sid_other = "agy-live-2"
    sid_missing = "agy-missing-1"
    for s in (sid, sid_other, sid_missing):
        antigravity_model.ANTIGRAVITY_ENDPOINT.write(
            state_model.session_file(s, "antigravity"),
            {"address": "127.0.0.1:58802", "token": "tok", "pid": os.getpid()},
        )
    harness = antigravity_model.AntigravityHarness(sid, "Antigravity")
    other_harness = antigravity_model.AntigravityHarness(sid_other, "Antigravity")
    missing_harness = antigravity_model.AntigravityHarness(sid_missing, "Antigravity")
    responses = [
        {
            "annotations": {"title": "Build Antigravity plugin"},
            "state": {
                "runState": "RUN_STATE_RUNNING",
                "updateTime": "2026-11-28T10:00:00Z",
            },
        },
        {
            "annotations": {"title": "Sibling conversation"},
            "state": {
                "runState": "RUN_STATE_IDLE",
                "updateTime": "2026-11-28T10:02:00Z",
            },
        },
        {
            "annotations": {},
            "state": {
                "summary": "Fallback summary title",
                "runState": "RUN_STATE_IDLE",
                "updateTime": "2026-11-28T10:05:00Z",
            },
        },
    ]

    fetched = []

    def desktop_open(req, timeout=None):
        conv_id = json.loads(req.data.decode("utf-8"))["conversationId"]
        fetched.append(conv_id)
        if conv_id == sid_missing:
            raise urllib.error.HTTPError(
                req.full_url,
                404,
                "Not Found",
                Message(),
                io.BytesIO(b'{"code":"not_found","message":"conversation not found"}'),
            )
        return _FakeJsonResponse(responses.pop(0))

    clock = 100.0
    monkeypatch.setattr(antigravity_model.time, "monotonic", lambda: clock)
    monkeypatch.setattr(
        urllib.request,
        "build_opener",
        lambda *_args: SimpleNamespace(open=desktop_open),
    )
    monkeypatch.setattr(
        antigravity_model,
        "_antigravity_conversations",
        antigravity_model.Slot(),
    )
    antigravity_model._antigravity_no_conversation_service.clear()

    # A per-conversation Connect `not_found` 404 returns None without blacklisting
    # the Desktop App LS address for other conversations.
    assert missing_harness.session_name() is None
    assert ("127.0.0.1:58802", os.getpid()) not in (
        antigravity_model._antigravity_no_conversation_service
    )

    turn = harness.live_turn()
    assert turn == {"state": "busy", "since": "2026-11-28T10:00:00Z"}
    # Interleaving another session in the same bucket does not evict `sid`.
    assert other_harness.session_name() == "Sibling conversation"
    assert harness.session_name() == "Build Antigravity plugin"
    assert fetched == [sid_missing, sid, sid_other]

    # Advance past REGISTRY_READ_S to expire the bucket and verify IDLE + summary fallback.
    clock += antigravity_model.REGISTRY_READ_S
    turn2 = harness.live_turn()
    assert turn2 == {"state": "idle", "since": "2026-11-28T10:05:00Z"}
    assert harness.session_name() == "Fallback summary title"

    # CLI 404 negative cache: second call skips opener.open completely.
    sid_cli = "agy-cli-404"
    antigravity_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid_cli, "antigravity"),
        {"address": "127.0.0.1:59999", "token": "tok", "pid": os.getpid()},
    )
    attempts = []

    def fail_404(req, timeout=None):
        attempts.append(req.full_url)
        raise urllib.error.HTTPError(
            req.full_url, 404, "Not Found", Message(), io.BytesIO()
        )

    monkeypatch.setattr(
        urllib.request,
        "build_opener",
        lambda *_args: SimpleNamespace(open=fail_404),
    )
    cli_harness = antigravity_model.AntigravityHarness(sid_cli, "Antigravity")
    assert cli_harness.live_turn() is None
    assert cli_harness.session_name() is None
    assert len(attempts) == 1


def test_antigravity_live_turn_dates_busy_from_turn_opened(monkeypatch):
    """`state.updateTime` advances on every Antigravity step while `runState` stays
    `RUN_STATE_RUNNING`. `live_turn()` dates `busy` from `turn_opened`, so it holds
    still across a subagent wait, and keeps `idle` dated from `updateTime`. A start
    in the run of work its turn's close left going holds through that wait, and one
    from a run that has ended holds in no later turn."""

    sid = "agy-busy-pin"
    antigravity_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid, "antigravity"),
        {"address": "127.0.0.1:58803", "token": "tok", "pid": os.getpid()},
    )
    harness = antigravity_model.AntigravityHarness(sid, "Antigravity")

    current_response: dict = {}

    def poll(run_state: str, update_time: str) -> dict | None:
        current_response["state"] = {"runState": run_state, "updateTime": update_time}
        monkeypatch.setattr(
            antigravity_model,
            "_antigravity_conversations",
            antigravity_model.Slot(),
        )
        return harness.live_turn()

    monkeypatch.setattr(
        antigravity_model,
        "_fetch_antigravity_conversation",
        lambda _sid, _ep: dict(current_response),
    )

    # T1 opens at 10:00:00, writes a start at 10:00:05, closes at 10:00:10 while a
    # subagent stays active (`RUN_STATE_RUNNING` with updateTime advancing to 10:00:12).
    t1_open = "2026-11-29T10:00:00+00:00"
    t1_end = "2026-11-29T10:00:10+00:00"
    sessions_model.write_session(
        {
            "id": sid,
            "generation": "g1",
            "ended": None,
            "turn": "t1",
            "turn_opened": t1_open,
            "turn_closed": t1_end,
            "began": t1_open,
            "revision": 1,
            "provider": False,
            "owner": {"pid": os.getpid()},
        }
    )

    # First poll lands after turn_closed; `since` is T1's turn_opened (10:00:00).
    live1 = poll("RUN_STATE_RUNNING", "2026-11-29T10:00:12Z")
    assert live1 == {"state": "busy", "since": t1_open}

    # Later steps advance updateTime while still running; `since` stays fixed.
    live2 = poll("RUN_STATE_RUNNING", "2026-11-29T10:01:30Z")
    assert live2 == live1

    # Turn T2 opens without any reader having polled an idle gap in between:
    # `since` moves to T2's turn_opened.
    t2_open = "2026-11-29T10:10:00+00:00"
    sessions_model.write_session(
        {
            "id": sid,
            "generation": "g1",
            "ended": None,
            "turn": "t2",
            "turn_opened": t2_open,
            "turn_closed": None,
            "began": t1_open,
            "revision": 2,
            "provider": False,
            "owner": {"pid": os.getpid()},
        }
    )
    live3 = poll("RUN_STATE_RUNNING", "2026-11-29T10:10:05Z")
    assert live3 == {"state": "busy", "since": t2_open}

    # Antigravity goes IDLE: `since` is updateTime.
    live_idle = poll("RUN_STATE_IDLE", "2026-11-29T10:12:00Z")
    assert live_idle == {"state": "idle", "since": "2026-11-29T10:12:00Z"}


def test_antigravity_summary_db_holds_background_work_and_backs_cli(
    agy_claimed, monkeypatch, tmp_path
):
    """Desktop App `GetConversation` drops to `RUN_STATE_IDLE` once the parent
    turn stops even while a worker, non-daemon command, or timer runs.
    `<app_data>/conversation_summaries.db` maps `not_fully_idle = 1` with an active
    child conversation, a worker, to `busy` and anything else to `idle`,
    so a bare background command doesn't read as `Turn.busy`. None of it moves the
    closed turn's start, and the server's poll of an `idle` record nudges for no
    running check, which only the harness's Stop gives. It never overrides
    cancellation and also supplies `live_turn()` and `session_name()` for `agy` CLI
    when `GetConversation` returns 404."""
    import sqlite3

    from leaf.commands import tasks as tasks_model

    page_dir, sid = agy_claimed
    app_data = tmp_path / "agy data #1"
    app_data.mkdir()
    db_path = app_data / "conversation_summaries.db"

    def write_row(
        conv_id: str,
        status: str,
        not_fully_idle: int,
        last_modified_time: str,
        title: str = "",
        parent_id: str = "",
    ) -> None:
        conn = sqlite3.connect(db_path)
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS conversation_summaries (
                    conversation_id TEXT PRIMARY KEY,
                    title TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT '',
                    parent_conversation_id TEXT NOT NULL DEFAULT '',
                    not_fully_idle NUMERIC NOT NULL DEFAULT 0,
                    last_modified_time DATETIME NOT NULL
                )
                """
            )
            conn.execute(
                """
                INSERT OR REPLACE INTO conversation_summaries
                    (conversation_id, title, status, parent_conversation_id,
                     not_fully_idle, last_modified_time)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (conv_id, title, status, parent_id, not_fully_idle, last_modified_time),
            )
            conn.commit()
        finally:
            conn.close()

    fake_exe = tmp_path / "language_server"
    fake_exe.write_text("#!/bin/sh\nexit 0\n")
    fake_exe.chmod(0o755)
    antigravity_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid, "antigravity"),
        {
            "address": "127.0.0.1:58804",
            "token": "tok",
            "pid": os.getpid(),
            "exe": str(fake_exe),
            "app_data": str(app_data),
        },
    )

    hooks_model.cmd_hook(
        "antigravity",
        {"hookEventName": "PreInvocation", "conversationId": sid, "invocationNum": 0},
    )
    own_task = tasks_model.cmd_create(page_dir, "page", "Audit in subagent")
    tasks_model.cmd_status(
        page_dir, own_task["id"], "running", "Subagent auditing code"
    )
    sessions_model.close_session_turn(sid)
    rec = _session_record(sid)
    t1_open = rec["turn_opened"]
    assert t1_open is not None and rec["turn_closed"] is not None

    rpc_response: dict = {
        "state": {
            "runState": "RUN_STATE_IDLE",
            "updateTime": "2026-12-03T23:24:40.430884Z",
        }
    }
    clock = [200.0]
    monkeypatch.setattr(antigravity_model.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(
        antigravity_model,
        "_antigravity_conversations",
        antigravity_model.Slot(),
    )
    monkeypatch.setattr(
        antigravity_model, "_antigravity_summaries", antigravity_model.Slot()
    )
    antigravity_model._antigravity_no_conversation_service.clear()
    monkeypatch.setattr(
        antigravity_model,
        "_fetch_antigravity_conversation",
        lambda _sid, _ep: dict(rpc_response),
    )

    nudges: list[str] = []
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness,
        "nudge",
        lambda self, line, **kw: nudges.append(line()) or True,
    )

    harness = antigravity_model.AntigravityHarness(sid, "Antigravity")

    # 1. Parent turn closed (`RUN_STATE_IDLE`), worker still running
    #    (`not_fully_idle=1` + active child): `busy` dated `turn_opened`, which the
    #    server's poll doesn't wake for.
    write_row(
        sid,
        "CASCADE_RUN_STATUS_IDLE",
        1,
        "2026-12-03 23:24:40.430884+00:00",
        "Desktop session",
    )
    write_row(
        "child-subagent-1",
        "CASCADE_RUN_STATUS_RUNNING",
        1,
        "2026-12-03 23:24:42+00:00",
        parent_id=sid,
    )
    live_sub = harness.live_turn()
    assert live_sub == {"state": "busy", "since": t1_open}
    wake_model.wake_interrupted(page_dir, {"live_turn": live_sub, "listening": False})
    assert nudges == []

    # 2. Subagent finishes (`child.not_fully_idle=0`), but a non-daemon background
    #    command or timer still runs (`parent.not_fully_idle=1`, no active child):
    #    maps to `idle`, and the poll nudges for nothing.
    clock[0] += antigravity_model.REGISTRY_READ_S
    write_row(
        "child-subagent-1",
        "CASCADE_RUN_STATUS_IDLE",
        0,
        "2026-12-03 23:24:44+00:00",
        parent_id=sid,
    )
    live_cmd = harness.live_turn()
    assert live_cmd == {"state": "idle", "since": "2026-12-03T23:24:40.430884Z"}
    wake_model.wake_interrupted(page_dir, {"live_turn": live_cmd, "listening": False})
    assert nudges == []

    # 3. User cancellation (`RUN_STATE_CANCELLING`) is never overridden by `not_fully_idle=1`.
    clock[0] += antigravity_model.REGISTRY_READ_S
    rpc_response["state"] = {
        "runState": "RUN_STATE_CANCELLING",
        "updateTime": "2026-12-03T23:24:45Z",
    }
    assert harness.live_turn() == {"state": "idle", "since": "2026-12-03T23:24:45Z"}

    # 4. Background work finishes (`not_fully_idle=0`, `RUN_STATE_IDLE`): the task
    #    still reads running, and nothing is nudged.
    clock[0] += antigravity_model.REGISTRY_READ_S
    rpc_response["state"] = {
        "runState": "RUN_STATE_IDLE",
        "updateTime": "2026-12-03T23:25:08.340641Z",
    }
    write_row(
        sid,
        "CASCADE_RUN_STATUS_IDLE",
        0,
        "2026-12-03 23:25:08.340641+00:00",
        "Desktop session",
    )
    live_done = harness.live_turn()
    assert live_done == {"state": "idle", "since": "2026-12-03T23:25:08.340641Z"}
    wake_model.wake_interrupted(page_dir, {"live_turn": live_done, "listening": False})
    assert nudges == []
    [standing] = activity_reading(page_dir)["own_tasks"]
    assert standing["state"] == "running"

    # 5. `agy` CLI (`GetConversation` returns None / 404): `conversation_summaries.db`
    #    supplies `live_turn()` and `session_name()`, ignoring Go's zero timestamp.
    sid_cli = "agy-cli-summary"
    antigravity_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid_cli, "antigravity"),
        {
            "address": "127.0.0.1:59998",
            "token": "",
            "pid": os.getpid(),
            "app_data": str(app_data),
        },
    )
    monkeypatch.setattr(
        antigravity_model,
        "_fetch_antigravity_conversation",
        lambda _sid, _ep: None,
    )
    cli_harness = antigravity_model.AntigravityHarness(sid_cli, "Antigravity")

    # Brand-new conversation with Go zero time and no recorded turn_opened -> None.
    write_row(
        sid_cli,
        "CASCADE_RUN_STATUS_RUNNING",
        1,
        "0001-01-01 00:00:00+00:00",
        "CLI investigation",
    )
    clock[0] += antigravity_model.REGISTRY_READ_S
    assert cli_harness.live_turn() is None
    assert cli_harness.session_name() == "CLI investigation"

    # Once a turn opens, active child keeps `busy` while a bare background command
    # maps to `idle` + `command=True`.
    cli_open = "2026-12-03T23:25:30+00:00"
    sessions_model.write_session(
        {
            "id": sid_cli,
            "generation": "g1",
            "ended": None,
            "turn": "t1",
            "turn_opened": cli_open,
            "turn_closed": "2026-12-03T23:25:35+00:00",
            "began": cli_open,
            "revision": 1,
            "provider": False,
            "owner": {"pid": os.getpid()},
        }
    )
    clock[0] += antigravity_model.REGISTRY_READ_S
    write_row(
        sid_cli,
        "CASCADE_RUN_STATUS_IDLE",
        1,
        "2026-12-03 23:25:35.5+00:00",
        "CLI investigation",
    )
    write_row(
        "cli-child-1",
        "CASCADE_RUN_STATUS_RUNNING",
        1,
        "2026-12-03 23:25:35.5+00:00",
        parent_id=sid_cli,
    )
    assert cli_harness.live_turn() == {"state": "busy", "since": cli_open}

    clock[0] += antigravity_model.REGISTRY_READ_S
    write_row(
        "cli-child-1",
        "CASCADE_RUN_STATUS_IDLE",
        0,
        "2026-12-03 23:25:36+00:00",
        parent_id=sid_cli,
    )
    assert cli_harness.live_turn() == {
        "state": "idle",
        "since": "2026-12-03T23:25:35.5+00:00",
    }

    # CLI cancellation (`CASCADE_RUN_STATUS_CANCELING`, single-L) returns `idle`
    # with `command=False` even while `not_fully_idle=1`.
    clock[0] += antigravity_model.REGISTRY_READ_S
    write_row(
        sid_cli,
        "CASCADE_RUN_STATUS_CANCELING",
        1,
        "2026-12-03 23:25:38+00:00",
        "CLI investigation",
    )
    assert cli_harness.live_turn() == {
        "state": "idle",
        "since": "2026-12-03T23:25:38+00:00",
    }

    # Fully idle CLI row normalizes SQLite timestamp to RFC 3339.
    clock[0] += antigravity_model.REGISTRY_READ_S
    write_row(
        sid_cli,
        "CASCADE_RUN_STATUS_IDLE",
        0,
        "2026-12-03 23:25:40.811812+00:00",
        "CLI investigation",
    )
    assert cli_harness.live_turn() == {
        "state": "idle",
        "since": "2026-12-03T23:25:40.811812+00:00",
    }


def test_antigravity_generate_runs_its_own_agent_and_maps_failures(
    monkeypatch, tmp_path
):
    """`antigravity_generate` runs `agy` as an agent that lists no tools and leaves out
    the default ones, whose system prompt holds the instructions and the schema, and
    hands it the request on stdin, never in its arguments. What `agy` then offers the
    model is `agy`'s to say (`AGENT_HEAD`). It strips session identity vars, validates the
    answer, maps 429 to `RateLimited`, and sends no request to an `agy` that doesn't say
    it can run the agent."""
    schema = {
        "type": "object",
        "properties": {"title": {"type": "string"}},
        "required": ["title"],
        "additionalProperties": False,
    }
    monkeypatch.setattr(
        "shutil.which", lambda name: "/usr/local/bin/agy" if name == "agy" else None
    )
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", "parent-conv")
    seen = []

    def fake_run(cmd, **kwargs):
        if "--version" in cmd:
            return SimpleNamespace(returncode=0, stdout="1.5.25\n", stderr="")
        [agent] = Path(kwargs["cwd"]).rglob("*.md")
        seen.append((cmd, kwargs, agent.parent.name, agent.read_text()))
        return SimpleNamespace(
            returncode=0,
            stdout=json.dumps(
                {
                    "status": "SUCCESS",
                    "response": '{"title": "Short thread title"}\n',
                    "usage": {"input_tokens": 110, "output_tokens": 9},
                }
            ),
            stderr="",
        )

    monkeypatch.setattr(subprocess, "run", fake_run)
    result = antigravity_inference.antigravity_generate(
        "Comment text",
        tmp_path,
        schema=schema,
        instructions="Return a concise title.",
    )
    assert result["value"] == {"title": "Short thread title"}
    assert result["model"] == antigravity_inference.ANTIGRAVITY_MODEL
    assert result["usage"] == {"inputTokens": 110, "outputTokens": 9}
    assert isinstance(result["durationMs"], int)
    [(cmd, kwargs, agent, definition)] = seen
    assert cmd[cmd.index("--agent") + 1] == agent
    _, head, system = definition.split("---\n", 2)
    assert "tools: []\nexcludeDefaultComponents: true\n" in head
    assert system == inference_base.answering("Return a concise title.", schema)
    assert kwargs["input"] == "Comment text"
    assert not [argument for argument in cmd if "Comment text" in argument]
    assert "ANTIGRAVITY_CONVERSATION_ID" not in kwargs["env"]

    # Wired into harness_generator for antigravity claims.
    gen = inference_dispatch.harness_generator(
        antigravity_model.AntigravityHarness("agy-1", "Antigravity")
    )
    assert gen is not None

    def failing(stderr, version="1.5.25", exited=0):
        def run(cmd, **kwargs):
            if "--version" in cmd:
                return SimpleNamespace(
                    returncode=exited, stdout=f"{version}\n", stderr=""
                )
            return SimpleNamespace(returncode=1, stdout="", stderr=stderr)

        return run

    # An `agy` too old for the agent, or whose version can't be read, gets no request.
    for version, exited in (
        ("1.3.3", 0),
        ("1.2.30-rc1", 0),
        ("", 0),
        ("command failed", 0),
        ("1.5.25", 1),
    ):
        monkeypatch.setattr(
            subprocess, "run", failing("asked anyway", version=version, exited=exited)
        )
        with pytest.raises(RuntimeError, match=r"needs agy 1\.3\.4 or later"):
            antigravity_inference.antigravity_generate(
                "Comment", tmp_path, schema=schema, instructions=""
            )
    # A suffix on a new enough version is no reason to refuse it.
    monkeypatch.setattr(subprocess, "run", failing("asked", version="1.6.0-beta.2"))
    with pytest.raises(RuntimeError, match="without an answer: asked"):
        antigravity_inference.antigravity_generate(
            "Comment", tmp_path, schema=schema, instructions=""
        )

    # A stalled `agy` fails the same way whichever call stalls.
    def stalled(cmd, **kwargs):
        raise subprocess.TimeoutExpired(cmd, kwargs["timeout"])

    monkeypatch.setattr(subprocess, "run", stalled)
    with pytest.raises(TimeoutError, match="no structured answer within"):
        antigravity_inference.antigravity_generate(
            "Comment", tmp_path, schema=schema, instructions=""
        )

    # Rate limit error maps to inference_base.RateLimited.
    monkeypatch.setattr(subprocess, "run", failing("429 RESOURCE_EXHAUSTED"))
    with pytest.raises(inference_base.RateLimited):
        antigravity_inference.antigravity_generate(
            "Comment", tmp_path, schema=schema, instructions=""
        )

    # Long stderr (such as a model list after an invalid model error) keeps the
    # opening error line rather than only the tail.
    long_stderr = "invalid model selection: foo\nAvailable models:\n" + "\n".join(
        f"  Gemini 4 Model {i}" for i in range(40)
    )
    monkeypatch.setattr(subprocess, "run", failing(long_stderr))
    with pytest.raises(RuntimeError, match="invalid model selection: foo"):
        antigravity_inference.antigravity_generate(
            "Comment", tmp_path, schema=schema, instructions=""
        )


def test_framed_loopback_cookie_headers(page_dir):
    """Framed loopback arrivals (`iframe` / `frame` on `127.0.0.1` or `localhost`)
    set a `Partitioned` `SameSite=None; Secure` key cookie without requiring a
    sidecar endpoint record; top-level and non-loopback requests keep
    `SameSite=Lax`."""
    from starlette.requests import Request

    from leaf.serving.http import PageEndpoint

    server = SimpleNamespace(server_id="srv-1")

    def make_endpoint(headers: dict[str, str]) -> PageEndpoint:
        raw_headers = [
            (name.lower().encode(), value.encode()) for name, value in headers.items()
        ]
        request = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/",
                "query_string": b"",
                "headers": raw_headers,
            }
        )
        endpoint = PageEndpoint(
            request,
            server,
            page_dir=page_dir,
            token="page-secret",
        )
        endpoint.set_cookie = True
        return endpoint

    # Top-level document navigation stays Lax.
    ep_doc = make_endpoint({"Host": "127.0.0.1:41234", "Sec-Fetch-Dest": "document"})
    doc_headers = ep_doc._delivery_headers()
    assert "SameSite=Lax" in doc_headers["Set-Cookie"]
    assert doc_headers["X-Content-Type-Options"] == "nosniff"

    # Framed loopback arrivals get a Partitioned cookie without any sidecar file.
    for host in ("127.0.0.1:41234", "localhost:41234"):
        for dest in ("iframe", "frame"):
            ep_framed = make_endpoint({"Host": host, "Sec-Fetch-Dest": dest})
            framed_headers = ep_framed._delivery_headers()
            assert (
                "HttpOnly; SameSite=None; Secure; Partitioned"
                in framed_headers["Set-Cookie"]
            )

    # Framed non-loopback arrival keeps SameSite=Lax.
    ep_remote = make_endpoint(
        {"Host": "example.tail.ts.net:41234", "Sec-Fetch-Dest": "iframe"}
    )
    assert "SameSite=Lax" in ep_remote._delivery_headers()["Set-Cookie"]


def test_antigravity_in_place_install_provenance_and_loaded_copy(
    page_dir, tmp_path, monkeypatch, installed_copy
):
    """Antigravity installs without `.git` into a fixed `plugins/leaf` directory
    and updates it in place. `payload_provenance` dates it by `installed` without
    inventing `commit: "leaf"`, `other_serving_leaf` distinguishes copies at the
    same path by `installed`, and `LoadedCopy` watches `PLUGIN_ROOT`'s directory
    identity so running page servers follow atomic directory replacements (while
    Claude Code GC removing `.venv` inside a non-git copy does not false-trigger)."""
    import shutil

    from leaf.base import server as server_model
    from leaf.records.authored_checks.source import source_advice
    from leaf.records.revisioning import activate_source
    from leaf.source import layer as layer_model

    plugin = tmp_path / ".gemini" / "config" / "plugins" / "leaf"
    (plugin / ".antigravity-plugin").mkdir(parents=True)
    (plugin / ".antigravity-plugin" / "plugin.json").write_text('{"name":"leaf"}\n')
    (plugin / "src" / "leaf" / "source").mkdir(parents=True)
    (plugin / "src" / "leaf" / "source" / "layer.py").write_text("# v1\n")
    (plugin / ".venv").mkdir()

    # 1. Provenance omits `commit` and formats `installed <ts>`.
    monkeypatch.setattr(state_model, "PLUGIN_ROOT", plugin)
    prov = layer_model.payload_provenance(include_path=True, root=plugin)
    assert "commit" not in prov
    assert prov["path"] == str(plugin)
    assert prov["dirty"] is False
    assert "installed" in prov
    assert layer_model.provenance_label(prov) == f"installed {prov['installed']}"

    # 2. `other_serving_leaf` matches same install timestamp and flags a different one.
    (page_dir / "index.html").write_text(
        "<!doctype html><html><head><title>T</title></head><body><p>Hi</p></body></html>"
    )
    activate_source(page_dir)
    serving(page_dir, 41235)
    svc = server_model.read_service(page_dir)
    assert svc is not None
    monkeypatch.setattr(layer_model, "running_leaf", lambda: dict(prov))

    server_model.write_service(page_dir, {**svc, "runtime": dict(prov)})
    assert layer_model.other_serving_leaf(page_dir) is None

    older = {**prov, "installed": "2026-11-28T10:00:00-08:00"}
    server_model.write_service(page_dir, {**svc, "runtime": older})
    assert layer_model.other_serving_leaf(page_dir) == older
    from leaf.records.authored_checks.source import check_source

    notes = [
        f
        for f in source_advice(page_dir, check_source(page_dir, []))
        if f.code == "another-leaf-serving"
    ]
    assert len(notes) == 1
    assert "(installed 2026-11-28T10:00:00-08:00)" in str(notes[0])

    # 3. `LoadedCopy` detects atomic directory replacement in place.
    installed_copy(plugin)
    copy = loaded_copy_model.LoadedCopy()
    assert copy.replaced() is False

    # Simulate atomic directory replacement (`agy plugin install` / `sync-agy`).
    replacement = tmp_path / ".gemini" / "config" / "plugins" / ".leaf.new"
    (replacement / ".antigravity-plugin").mkdir(parents=True)
    (replacement / ".antigravity-plugin" / "plugin.json").write_text(
        '{"name":"leaf"}\n'
    )
    backup = tmp_path / ".gemini" / "config" / "plugins" / ".leaf.old"
    plugin.rename(backup)
    replacement.rename(plugin)
    shutil.rmtree(backup)

    assert copy.replaced() is True

    # 4. Removing `.venv` inside a non-git copy (Claude Code GC) does not trigger `replaced`.
    claude_copy = (
        tmp_path / ".claude" / "plugins" / "cache" / "leaf" / "leaf" / "97f3316d7084"
    )
    (claude_copy / ".venv").mkdir(parents=True)
    installed_copy(claude_copy)
    cc_copy = loaded_copy_model.LoadedCopy()
    shutil.rmtree(claude_copy / ".venv")
    assert cc_copy.replaced() is False


def test_antigravity_failed_nudge_logs_and_backs_off(
    agy_claimed, monkeypatch, tmp_path
):
    """When detached `agentapi send-message` exits non-zero (e.g. HTTP 401 invalid
    CSRF token), `wake_page()` logs `wake_failed` to `observations.jsonl` and
    transitions `claim["wake"]` into exponential `backoff` so immediate polls do
    not retry-storm while a retry at `retry_at` succeeds.
    Also verifies `wake_pending_page` wakes Antigravity on turn close for a due
    task even when there is no new user input."""
    import threading

    from interact_support import STATED_TIMEOUT

    from leaf.base import detached as detached_model
    from leaf.base import service as service_model
    from leaf.commands import tasks as tasks_model
    from leaf.log import observation_log as observation_log_model

    page_dir, sid = agy_claimed
    fake_exe = tmp_path / "language_server"
    fake_exe.write_text("#!/bin/sh\nexit 0\n")
    fake_exe.chmod(0o755)
    antigravity_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid, "antigravity"),
        {
            "address": "127.0.0.1:58802",
            "token": "revoked-tok",
            "pid": os.getpid(),
            "exe": str(fake_exe),
        },
    )
    hooks_model.cmd_hook(
        "antigravity",
        {"hookEventName": "PreInvocation", "conversationId": sid, "invocationNum": 0},
    )
    own_task = tasks_model.cmd_create(page_dir, "page", "Run follow-up")
    sessions_model.close_session_turn(sid)

    done = threading.Event()
    now = [1000.0]
    monkeypatch.setattr(wake_model.time, "time", lambda: now[0])

    class FailingProc:
        returncode = 1

        def communicate(self):
            done.set()
            return b"", b"unauthenticated: invalid CSRF token\n"

    monkeypatch.setattr(subprocess, "Popen", lambda *a, **kw: FailingProc())
    # No new user input, only a due task: wake_pending_page still wakes.
    assert wake_model.wake_pending_page(page_dir) is True
    assert done.wait(STATED_TIMEOUT)

    # The daemon reaper logs the failure and moves `wake` to `backoff`.
    claim = wait_for(
        lambda: service_model.page_claim(page_dir),
        lambda claim: (
            claim is not None and (claim.get("wake") or {}).get("state") == "backoff"
        ),
        failure="the reaper never moved the failed wake to backoff",
    )
    wake = claim["wake"]
    assert wake["attempts"] == 1
    assert wake["retry_at"] == 1000.0 + detached_model.retry_delay(1)
    failed = [
        rec
        for rec in observation_log_model.read_observations(page_dir)
        if rec.get("type") == "wake_failed"
    ]
    assert len(failed) == 1
    assert failed[0]["harness"] == "antigravity"
    assert failed[0]["returncode"] == 1
    assert "invalid CSRF token" in failed[0]["detail"]

    # Before `retry_at`, another poll is suppressed (no 2s retry storm).
    retried = []

    class OkProc:
        returncode = 0

        def communicate(self):
            return b"", b""

    def ok_popen(cmd, **kw):
        retried.append(cmd)
        return OkProc()

    monkeypatch.setattr(subprocess, "Popen", ok_popen)
    now[0] = wake["retry_at"] - 1.0
    assert wake_model.wake_pending_page(page_dir) is False
    assert retried == []

    # At `retry_at`, retry succeeds and transitions back to `nudged`.
    now[0] = wake["retry_at"]
    assert wake_model.wake_pending_page(page_dir) is True
    assert len(retried) == 1
    assert retried[0][4] == "Leaf: reminder"
    assert retried[0][6].startswith(
        f"leaf wake: {page_dir}: Leaf sees no work of yours going on for "
        f"1 waiting task: {own_task['id']} "
    )
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert claim["wake"]["state"] == "nudged"
    assert claim["wake"]["attempts"] == 1
    assert claim["wake"]["retry_at"] is None


def test_antigravity_asks_once_what_carries_a_started_to_do(
    agy_claimed, monkeypatch, capsys
):
    """Antigravity's Stop asks once what carries a task its turn left marked running
    (`activity.marked_running`) and records that it did, so neither the nudge Leaf may
    send once the turn closes (`hooks.py`, `wake.wake_session`) nor a later turn's
    close asks again, while each prompt lists the task. Its `fullyIdle`, and a record
    that later says nothing runs, move nothing: the task reads running until the
    agent says otherwise. A turn that closes with no Stop to ask, as a cancel closes
    one, starts no other for the check: the next prompt lists the task, and that
    turn's Stop asks."""
    from datetime import datetime

    from leaf.commands import tasks as tasks_model

    page_dir, sid = agy_claimed
    prompt = {
        "hookEventName": "PreInvocation",
        "conversationId": sid,
        "invocationNum": 0,
    }
    stop = {
        "hookEventName": "Stop",
        "conversationId": sid,
        "terminationReason": "NO_TOOL_CALL",
        "fullyIdle": True,
    }
    idle = {"state": "idle", "since": datetime.now().astimezone().isoformat()}
    nudges = []
    for name, stub in (
        ("live_turn", lambda self: dict(idle)),
        ("input_wakes", lambda self: True),
        ("nudge", lambda self, line, **kw: nudges.append(line()) or True),
    ):
        monkeypatch.setattr(antigravity_model.AntigravityHarness, name, stub)

    def standing(own_task: str) -> str:
        [found] = [
            item
            for item in activity_reading(page_dir)["own_tasks"]
            if item["id"] == own_task
        ]
        return found["state"]

    hooks_model.cmd_hook("antigravity", prompt)
    own_task = tasks_model.cmd_create(page_dir, "page", "Background check")["id"]
    tasks_model.cmd_status(
        page_dir, own_task, "running", "Two subagents checking the PR"
    )
    hooks_model.cmd_hook("antigravity", stop)
    assert (
        f"your turn left 1 item marked running: {own_task}" in capsys.readouterr().out
    )
    hooks_model.cmd_hook("antigravity", {**stop, "continuationActive": True})
    capsys.readouterr()
    wake_model.wake_interrupted(page_dir, {"live_turn": idle, "listening": False})
    assert nudges == []
    assert standing(own_task) == "running"

    hooks_model.cmd_hook("antigravity", prompt)
    assert (
        f"1 item you marked running reads On it until you answer or settle it: {own_task}"
        in capsys.readouterr().out
    )
    hooks_model.cmd_hook("antigravity", stop)
    assert "your turn left" not in capsys.readouterr().out

    # The user cancels a turn that restarted the task: nothing wakes for it, and the
    # next turn's Stop asks.
    tasks_model.cmd_status(page_dir, own_task, "later")
    hooks_model.cmd_hook("antigravity", prompt)
    capsys.readouterr()
    tasks_model.cmd_status(page_dir, own_task, "running", "Rechecking the PR")
    hooks_model.cmd_hook("antigravity", {**stop, "terminationReason": "USER_CANCELED"})
    capsys.readouterr()
    wake_model.wake_interrupted(page_dir, {"live_turn": idle, "listening": False})
    assert nudges == []
    hooks_model.cmd_hook("antigravity", prompt)
    capsys.readouterr()
    hooks_model.cmd_hook("antigravity", stop)
    assert (
        f"your turn left 1 item marked running: {own_task}" in capsys.readouterr().out
    )
    assert standing(own_task) == "running"


def test_started_server_includes_sidecar_url_only_in_antigravity_desktop_app(
    page_dir, monkeypatch
):
    """`started_server` adds `sidecar_url` only when running in Antigravity Desktop
    App with a live sidecar registered for this session's Language Server PID, and
    omits it in `agy` CLI or other harnesses."""
    from leaf.base import findings as findings_model
    from leaf.base.harnesses.claude_code import ClaudeCodeHarness

    url = "http://127.0.0.1:4321/?key=k"
    desktop_pid = os.getpid()
    antigravity_model.ANTIGRAVITY_APP.write(
        state_model.state_home() / "antigravity-app.json",
        {"pid": desktop_pid},
    )

    agy = antigravity_model.AntigravityHarness(
        session="agy-desktop", agent="Antigravity"
    )
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness,
        "process_pid",
        classmethod(lambda cls: desktop_pid),
    )
    findings_model.hold()
    desktop_out = hosting_model.started_server(page_dir, url, harness=agy)
    notes = findings_model.release()
    assert desktop_out["sidecar_url"] == "sidecar://leaf/leaf/"
    assert [n.code for n in notes if n.code == "sidecar-handoff"] == ["sidecar-handoff"]

    # `agy` CLI has a different PID even when Desktop App is open on the same machine.
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness,
        "process_pid",
        classmethod(lambda cls: desktop_pid + 1),
    )
    findings_model.hold()
    cli_out = hosting_model.started_server(page_dir, url, harness=agy)
    cli_notes = findings_model.release()
    assert "sidecar_url" not in cli_out
    assert not [n for n in cli_notes if n.code == "sidecar-handoff"]

    # Other harnesses and bare CLI omit `sidecar_url`.
    claude = ClaudeCodeHarness(session="cc-1", agent="Claude")
    assert "sidecar_url" not in hosting_model.started_server(
        page_dir, url, harness=claude
    )
    monkeypatch.delenv("ANTIGRAVITY_CONVERSATION_ID", raising=False)
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    assert "sidecar_url" not in hosting_model.started_server(page_dir, url)


def test_antigravity_sandbox_check_probes_ls_reachability(monkeypatch):
    """`AntigravityHarness.owner()` and `machine.sandbox_remedy()` test
    whether `ANTIGRAVITY_LS_ADDRESS` is reachable over loopback rather than
    blaming `ANTIGRAVITY_AGENT` unconditionally."""
    import socket

    from leaf.base import machine as machine_model
    from leaf.base.refusals import Refused

    monkeypatch.setenv("ANTIGRAVITY_AGENT", "1")
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness,
        "process_pid",
        classmethod(lambda cls: os.getpid()),
    )
    harness = antigravity_model.AntigravityHarness("agy-sandbox-probe", "Antigravity")

    # Reachable Language Server (unsandboxed or BypassSandbox=true): succeeds
    # and `sandbox_remedy()` stays None so unrelated failures keep their cause.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(4)
        port = listener.getsockname()[1]
        monkeypatch.setenv("ANTIGRAVITY_LS_ADDRESS", f"127.0.0.1:{port}")
        assert machine_model.sandbox_remedy() is None
        assert harness.owner() == {"antigravity": os.getpid()}

    # Unreachable Language Server (sandbox blocks loopback): `lifetime()` refuses
    # and `sandbox_remedy()` both name `BypassSandbox: true` on `run_command`.
    monkeypatch.setenv("ANTIGRAVITY_LS_ADDRESS", f"127.0.0.1:{port}")
    remedy = machine_model.sandbox_remedy()
    assert remedy is not None
    assert "BypassSandbox: true" in remedy
    assert "run_command" in remedy
    with pytest.raises(Refused, match=r"BypassSandbox: true"):
        harness.owner()


def test_antigravity_session_liveness_tracks_archive_and_deletion(
    tmp_path, monkeypatch, dead_pid
):
    """In Antigravity Desktop App one shared `language_server` hosts every
    conversation, so `claim_is_active` ends once `GetConversation` reports the
    conversation archived or deleted (`not_found`), restores on unarchive, and
    keeps `agy` CLI (404 UNIMPLEMENTED) and transient loopback errors alive
    while their process lives."""
    live_pid = os.getpid()
    clock = [300.0]
    monkeypatch.setattr(antigravity_model.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(
        antigravity_model,
        "_antigravity_conversations",
        antigravity_model.Slot(),
    )
    antigravity_model._antigravity_no_conversation_service.clear()

    def register(name: str, sid: str, address: str, pid: int = live_pid):
        page = tmp_path / name
        page.mkdir()
        antigravity_model.ANTIGRAVITY_ENDPOINT.write(
            state_model.session_file(sid, "antigravity"),
            {"address": address, "token": "tok", "pid": pid},
        )
        record_claim(
            page, id=sid, harness="antigravity", agent="Antigravity", antigravity=pid
        )
        return page

    live_page = register("live", "agy-live", "127.0.0.1:58810")
    deleted_page = register("deleted", "agy-deleted", "127.0.0.1:58810")
    cli_page = register("cli", "agy-cli", "127.0.0.1:58811")
    flaky_page = register("flaky", "agy-flaky", "127.0.0.1:58812")
    dead_page = register("dead", "agy-dead", "127.0.0.1:58810", pid=dead_pid)

    archived = False

    def fake_open(req, timeout=None):
        sid = json.loads(req.data.decode("utf-8"))["conversationId"]
        if sid == "agy-live":
            annotations = {"title": "Active task", "archived": archived}
            return _FakeJsonResponse({"annotations": annotations, "state": {}})
        if sid == "agy-deleted":
            body = json.dumps({"code": "not_found", "message": "gone"}).encode("utf-8")
            raise urllib.error.HTTPError(
                req.full_url, 404, "Not Found", Message(), io.BytesIO(body)
            )
        if sid == "agy-cli":
            raise urllib.error.HTTPError(
                req.full_url, 404, "Not Found", Message(), io.BytesIO()
            )
        raise urllib.error.URLError("temporary loopback reset")

    monkeypatch.setattr(
        urllib.request,
        "build_opener",
        lambda *_args: SimpleNamespace(open=fake_open),
    )

    # 1. Dead LS PID ends liveness.
    assert not service_model.claim_is_active(service_model.page_claim(dead_page))

    # 2. Unarchived Desktop App conversation is live; deleted conversation is dead.
    assert service_model.claim_is_active(service_model.page_claim(live_page))
    assert not service_model.claim_is_active(service_model.page_claim(deleted_page))

    # 3. Archiving in Desktop App ends liveness while the shared LS PID stays alive
    #    (and confirms the deleted conversation's 404 did not block this LS address);
    #    unarchiving restores liveness on the next poll bucket.
    archived = True
    clock[0] += antigravity_model.REGISTRY_READ_S
    assert not service_model.claim_is_active(service_model.page_claim(live_page))
    archived = False
    clock[0] += antigravity_model.REGISTRY_READ_S
    assert service_model.claim_is_active(service_model.page_claim(live_page))

    # 4. `agy` CLI 404 UNIMPLEMENTED and transient loopback errors keep liveness
    #    while their process lives.
    assert service_model.claim_is_active(service_model.page_claim(cli_page))
    assert service_model.claim_is_active(service_model.page_claim(flaky_page))


def test_follow_copy_wakes_idle_antigravity_session_for_unreadable_page(
    agy_claimed, tmp_path, monkeypatch
):
    """When `vendoring.follow_copy` hits an unreadable page held by an idle
    Antigravity session, `wake.queue_waking` nudges it directly with the queued
    notice (reading only session and claim files) and clears the queue."""
    from interact_support import HELD_LEASES, vendored_at_another_protocol

    from leaf.agents import agent_queue as agent_queue_model
    from leaf.base import leases as leases_model
    from leaf.log import event_log as event_log_model
    from leaf.pages import vendoring as vendoring_model

    page_dir, sid = agy_claimed
    # The fixture's fake server lease has no process watching `service.json`, so
    # release it once `follow_copy`'s restart stops that server.
    monkeypatch.setattr(
        hosting_model.time,
        "sleep",
        lambda _seconds: (
            leases_model.release_lease(HELD_LEASES.pop()) if HELD_LEASES else None
        ),
    )
    fake_exe = tmp_path / "language_server"
    fake_exe.write_text("#!/bin/sh\nexit 0\n")
    fake_exe.chmod(0o755)
    antigravity_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid, "antigravity"),
        {
            "address": "127.0.0.1:58803",
            "token": "tok",
            "pid": os.getpid(),
            "exe": str(fake_exe),
        },
    )
    sessions_model.record_hook_seen(sid)
    event_log_model.append_event(
        page_dir,
        {"kind": "unknown_past_kind", "author": "page", "attention": False},
    )
    vendored_at_another_protocol(page_dir)
    sessions_model.close_session_turn(sid)

    sent = []

    def ok_popen(cmd, **kw):
        sent.append(cmd)
        return SimpleNamespace()

    monkeypatch.setattr(subprocess, "Popen", ok_popen)
    vendoring_model.follow_copy(page_dir, "fixture-server")

    assert len(sent) == 1
    assert sent[0][1:6] == ["agentapi", "send-message", "--title", "Leaf: notice", sid]
    assert sent[0][6].startswith("leaf wake: ")
    assert "unknown_past_kind" in sent[0][6]
    assert agent_queue_model.waking(sid) == []


def test_wake_queued_runs_at_stop_and_respects_watch_nudged_and_input_wakes(
    agy_claimed, monkeypatch, capsys
):
    """A waking line queued mid-turn waits until `Stop` closes the turn and
    `wake_session` nudges it. `wake_queued` skips when a live watch holds the
    session lease, when a page claim already stands `nudged` for the same turn
    ending, or when `Harness.input_wakes` is false."""
    from leaf.agents import agent_queue as agent_queue_model
    from leaf.base import leases as leases_model
    from leaf.records import transaction as transaction_model

    page_dir, sid = agy_claimed
    nudged = []
    can_wake = [True]
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness,
        "input_wakes",
        lambda self: can_wake[0],
    )
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness,
        "nudge",
        lambda self, line, **kw: nudged.append((kw["title"], line())) or True,
    )

    # Mid-turn: `queue_waking` holds off; `Stop` closes the turn and wakes via `wake_session`.
    notice = f"{page_dir}: server stays stopped"
    assert wake_model.queue_waking(sid, [notice]) is False
    assert nudged == []
    hooks_model.cmd_hook(
        "antigravity",
        {
            "hookEventName": "Stop",
            "conversationId": sid,
            "terminationReason": "NO_TOOL_CALL",
        },
    )
    capsys.readouterr()
    assert nudged == [("Leaf: notice", f"leaf wake: {notice}")]
    assert agent_queue_model.waking(sid) == []

    # Live watch lease suppresses `queue_waking`.
    lease_path = leases_model.waiter_lease_path(None, sid)
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease is not None
    try:
        assert wake_model.queue_waking(sid, [notice]) is False
        assert agent_queue_model.waking(sid) == [notice]
    finally:
        leases_model.release_lease(lease)

    # `input_wakes() == False` leaves lines queued without dropping them.
    can_wake[0] = False
    assert wake_model.wake_queued(sid) is False
    assert agent_queue_model.waking(sid) == [notice]
    can_wake[0] = True

    # A page claim already `nudged` for this turn ending lets the incoming turn's
    # prompt hook carry the queued line instead of double-nudging.
    with transaction_model.PageTransaction(page_dir) as txn:
        claim = txn.active_claim
        assert claim is not None
        mark = wake_model.turn_ending(claim)
        txn.update_wake(wake_model.mark_nudged(claim.get("wake"), mark))
    assert wake_model.wake_queued(sid) is False
    assert agent_queue_model.waking(sid) == [notice]
