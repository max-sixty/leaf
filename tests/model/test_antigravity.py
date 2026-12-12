"""Antigravity harness lifecycle: hook normalization, PreInvocation
inline/pointer delivery, Stop continuation and cancellation,
ConversationService live turn & title polling, agentapi nudges with Desktop App
endpoint recovery, framed loopback cookie headers, and
`agy -p --json-schema` structured inference."""

import io
import json
import os
import subprocess
import urllib.error
import urllib.request
from email.message import Message
from types import SimpleNamespace

import pytest
from interact_support import (
    activity_reading,
    append_carried_log_record,
    record_claim,
    serving,
)

from leaf.agents import wake as wake_model
from leaf.agents.inference import antigravity as antigravity_inference
from leaf.agents.inference import base as inference_base
from leaf.agents.inference import dispatch as inference_dispatch
from leaf.base import loaded_copy as loaded_copy_model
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
    hooks_model.cmd_hook("antigravity", payload)
    out = capsys.readouterr().out
    assert out.strip(), f"expected JSON hook output for {payload}"
    return json.loads(out)


def test_pre_invocation_and_stop_full_turn_lifecycle(agy_claimed, capsys, monkeypatch):
    """`PreInvocation` opens the turn at invocation 0, injects pending input as a
    `systemMessage` step inline (or pointer above 48 KiB), delivers mid-turn input
    at invocation > 0 without reopening, `Stop` continues when input or obligations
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

    # 2. Mid-turn PreInvocation(1) with no new input -> empty `{}` and same turn.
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

    # 4. Stop(NO_TOOL_CALL) while obligations are unanswered -> continues turn with reason.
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
    assert out == {"decision": "allow"}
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
    assert out == {"decision": "allow"}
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

    class FakeResp:
        def __init__(self, body):
            self._body = json.dumps(body).encode()

        def read(self):
            return self._body

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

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
        return FakeResp(responses.pop(0))

    clock = 100.0
    monkeypatch.setattr(antigravity_model.time, "monotonic", lambda: clock)
    monkeypatch.setattr(
        urllib.request,
        "build_opener",
        lambda *_args: SimpleNamespace(open=desktop_open),
    )
    monkeypatch.setattr(
        antigravity_model, "_antigravity_conversations", antigravity_model.Slot()
    )
    antigravity_model._antigravity_no_conversation_service.clear()

    # A per-conversation Connect `not_found` 404 returns None without blacklisting
    # the Desktop App LS address for other conversations.
    assert missing_harness.session_name() is None
    assert ("127.0.0.1:58802", os.getpid()) not in (
        antigravity_model._antigravity_no_conversation_service
    )

    turn = harness.live_turn()
    assert turn == {
        "state": "busy",
        "since": "2026-11-28T10:00:00Z",
        "command": False,
    }
    # Interleaving another session in the same bucket does not evict `sid`.
    assert other_harness.session_name() == "Sibling conversation"
    assert harness.session_name() == "Build Antigravity plugin"
    assert fetched == [sid_missing, sid, sid_other]

    # Advance past REGISTRY_READ_S to expire the bucket and verify IDLE + summary fallback.
    clock += antigravity_model.REGISTRY_READ_S
    turn2 = harness.live_turn()
    assert turn2 == {
        "state": "idle",
        "since": "2026-11-28T10:05:00Z",
        "command": None,
    }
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
    from datetime import datetime

    from leaf.records import activity as activity_model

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
            antigravity_model, "_antigravity_conversations", antigravity_model.Slot()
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
    t1_start = {"turn": "t1", "ts": "2026-11-29T10:00:05+00:00"}
    t1_end = "2026-11-29T10:00:10+00:00"
    sessions_model.write_session(
        {
            "id": sid,
            "generation": "g1",
            "ended": None,
            "turn": "t1",
            "turn_opened": t1_open,
            "turn_closed": t1_end,
            "working_since": t1_open,
            "revision": 1,
            "provider": False,
            "lifetime": {"pid": os.getpid()},
        }
    )

    # First poll lands after turn_closed; `since` is T1's turn_opened (10:00:00).
    live1 = poll("RUN_STATE_RUNNING", "2026-11-29T10:00:12Z")
    assert live1 == {"state": "busy", "since": t1_open, "command": False}
    present_t1 = {
        "turn": "t1",
        "turn_closed": t1_end,
        "working_since": t1_open,
        "session_alive": True,
        "live_turn": live1,
    }
    assert activity_model.start_holds(
        t1_start, present_t1, ended=datetime.fromisoformat(t1_end)
    )

    # Later steps advance updateTime while still running; `since` stays fixed.
    live2 = poll("RUN_STATE_RUNNING", "2026-11-29T10:01:30Z")
    assert live2 == live1

    # Turn T2 opens without any reader having polled an idle gap in between:
    # `since` moves to T2's turn_opened, and T1's old start lapses, T2 having begun a
    # run of its own.
    t2_open = "2026-11-29T10:10:00+00:00"
    sessions_model.write_session(
        {
            "id": sid,
            "generation": "g1",
            "ended": None,
            "turn": "t2",
            "turn_opened": t2_open,
            "turn_closed": None,
            "working_since": t2_open,
            "revision": 2,
            "provider": False,
            "lifetime": {"pid": os.getpid()},
        }
    )
    live3 = poll("RUN_STATE_RUNNING", "2026-11-29T10:10:05Z")
    assert live3 == {"state": "busy", "since": t2_open, "command": False}
    present_t2 = {"turn": "t2", "turn_closed": None, "working_since": t2_open}
    assert not activity_model.start_holds(
        t1_start, {**present_t2, "live_turn": live3}, ended=None
    )

    # Antigravity goes IDLE: `since` is updateTime and starts lapse. With no summary
    # index to read, that says nothing of background work.
    live_idle = poll("RUN_STATE_IDLE", "2026-11-29T10:12:00Z")
    assert live_idle == {
        "state": "idle",
        "since": "2026-11-29T10:12:00Z",
        "command": None,
    }
    assert not activity_model.start_holds(
        t1_start, {**present_t2, "live_turn": live_idle}, ended=None
    )


def test_antigravity_summary_db_holds_background_work_and_backs_cli(
    agy_claimed, monkeypatch, tmp_path
):
    """Desktop App `GetConversation` drops to `RUN_STATE_IDLE` once the parent
    turn stops even while a background subagent, non-daemon command, or timer
    runs. `<app_data>/conversation_summaries.db` maps `not_fully_idle = 1` with
    an active child conversation to `busy` (subagent) and without one to
    `idle` + `command = True` (non-daemon command/timer), keeping the closed
    turn's start alive and suppressing premature wakes without making a bare
    background command read as `Turn.busy`. It never overrides cancellation and
    also supplies `live_turn()` and `session_name()` for `agy` CLI when
    `GetConversation` returns 404."""
    import sqlite3
    from datetime import datetime

    from leaf.commands import tasks as tasks_model
    from leaf.records import activity as activity_model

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
    todo = tasks_model.cmd_create(page_dir, "page", "Audit in subagent")
    tasks_model.cmd_status(page_dir, todo["id"], "running", "Subagent auditing code")
    sessions_model.close_session_turn(sid, background=True)
    rec = _session_record(sid)
    t1_open = rec["turn_opened"]
    t1_end = rec["turn_closed"]
    assert t1_open is not None and t1_end is not None

    rpc_response: dict = {
        "state": {
            "runState": "RUN_STATE_IDLE",
            "updateTime": "2026-12-03T23:24:40.430884Z",
        }
    }
    clock = [200.0]
    monkeypatch.setattr(antigravity_model.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(
        antigravity_model, "_antigravity_conversations", antigravity_model.Slot()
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

    # 1. Parent turn closed (`RUN_STATE_IDLE`), background subagent still running
    #    (`not_fully_idle=1` + active child): `busy` dated `turn_opened`, `start_holds`
    #    stays True, and no wake fires.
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
    assert live_sub == {"state": "busy", "since": t1_open, "command": False}
    assert activity_model.start_holds(
        {"turn": rec["turn"], "ts": t1_open},
        {**rec, "session_alive": True, "live_turn": live_sub},
        ended=datetime.fromisoformat(t1_end),
    )
    wake_model.wake_interrupted(page_dir, {"live_turn": live_sub, "listening": False})
    assert nudges == []

    # 2. Subagent finishes (`child.not_fully_idle=0`), but a non-daemon background
    #    command or timer still runs (`parent.not_fully_idle=1`, no active child):
    #    maps to `idle` + `command=True` (`Turn.busy` is False, `start_holds` stays
    #    True for the closed turn's start, and `wake_interrupted` does not wake for it).
    clock[0] += antigravity_model.REGISTRY_READ_S
    write_row(
        "child-subagent-1",
        "CASCADE_RUN_STATUS_IDLE",
        0,
        "2026-12-03 23:24:44+00:00",
        parent_id=sid,
    )
    live_cmd = harness.live_turn()
    assert live_cmd == {
        "state": "idle",
        "since": "2026-12-03T23:24:40.430884Z",
        "command": True,
    }
    assert activity_model.start_holds(
        {"turn": rec["turn"], "ts": t1_open},
        {**rec, "session_alive": True, "live_turn": live_cmd},
        ended=datetime.fromisoformat(t1_end),
    )
    wake_model.wake_interrupted(page_dir, {"live_turn": live_cmd, "listening": False})
    assert nudges == []

    # 3. User cancellation (`RUN_STATE_CANCELLING`) is never overridden by `not_fully_idle=1`.
    clock[0] += antigravity_model.REGISTRY_READ_S
    rpc_response["state"] = {
        "runState": "RUN_STATE_CANCELLING",
        "updateTime": "2026-12-03T23:24:45Z",
    }
    assert harness.live_turn() == {
        "state": "idle",
        "since": "2026-12-03T23:24:45Z",
        "command": False,
    }

    # 4. Background work finishes (`not_fully_idle=0`, `RUN_STATE_IDLE`):
    #    `live_turn()` flips to `idle` (`command=False`), start lapses, and
    #    `wake_interrupted` wakes for the stalled to-do.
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
    assert live_done == {
        "state": "idle",
        "since": "2026-12-03T23:25:08.340641Z",
        "command": False,
    }
    assert not activity_model.start_holds(
        {"turn": rec["turn"], "ts": t1_open},
        {**rec, "session_alive": True, "live_turn": live_done},
        ended=datetime.fromisoformat(t1_end),
    )
    wake_model.wake_interrupted(page_dir, {"live_turn": live_done, "listening": False})
    [nudge] = nudges
    assert nudge.startswith(
        f"leaf wake: {page_dir}: Leaf sees no work of yours going on for 1 active to-do: "
    )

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
        antigravity_model, "_fetch_antigravity_conversation", lambda _sid, _ep: None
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
            "working_since": None,
            "revision": 1,
            "provider": False,
            "lifetime": {"pid": os.getpid()},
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
    assert cli_harness.live_turn() == {
        "state": "busy",
        "since": cli_open,
        "command": False,
    }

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
        "command": True,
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
        "command": False,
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
        "command": False,
    }


def test_antigravity_generate_structured_output_and_rate_limit(monkeypatch, tmp_path):
    """`antigravity_generate` runs `agy -p --output-format json --json-schema`,
    strips session identity vars, validates output, and maps 429 to `RateLimited`."""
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
        seen.append((cmd, kwargs))
        return SimpleNamespace(
            returncode=0,
            stdout=json.dumps(
                {
                    "status": "SUCCESS",
                    "structured_output": {"title": "Short thread title"},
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
    cmd, kwargs = seen[0]
    assert "--json-schema" in cmd
    assert "ANTIGRAVITY_CONVERSATION_ID" not in kwargs["env"]

    # Wired into harness_generator for antigravity claims.
    gen = inference_dispatch.harness_generator(
        antigravity_model.AntigravityHarness("agy-1", "Antigravity")
    )
    assert gen is not None

    # Rate limit error maps to inference_base.RateLimited.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **kwargs: SimpleNamespace(
            returncode=1, stdout="", stderr="429 RESOURCE_EXHAUSTED"
        ),
    )
    with pytest.raises(inference_base.RateLimited):
        antigravity_inference.antigravity_generate(
            "Comment", tmp_path, schema=schema, instructions=""
        )

    # Long stderr (such as a model list after an invalid model error) keeps the
    # opening error line rather than only the tail.
    long_stderr = "invalid model selection: foo\nAvailable models:\n" + "\n".join(
        f"  Gemini 4 Model {i}" for i in range(40)
    )
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **kwargs: SimpleNamespace(
            returncode=1, stdout="", stderr=long_stderr
        ),
    )
    with pytest.raises(RuntimeError, match="invalid model selection: foo"):
        antigravity_inference.antigravity_generate(
            "Comment", tmp_path, schema=schema, instructions=""
        )


def test_framed_loopback_cookie_headers(page_dir):
    """Framed loopback arrivals (`iframe` / `frame` on `127.0.0.1` or `localhost`)
    set a `Partitioned` `SameSite=None; Secure` key cookie without requiring a
    sidecar endpoint record; top-level and non-loopback requests keep
    `SameSite=Strict`."""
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
            layer_identity={"generation": "layer-1"},
        )
        endpoint.set_cookie = True
        return endpoint

    # Top-level document navigation stays strict.
    ep_doc = make_endpoint({"Host": "127.0.0.1:41234", "Sec-Fetch-Dest": "document"})
    doc_headers = ep_doc._delivery_headers()
    assert "SameSite=Strict" in doc_headers["Set-Cookie"]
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

    # Framed non-loopback arrival keeps SameSite=Strict.
    ep_remote = make_endpoint(
        {"Host": "example.tail.ts.net:41234", "Sec-Fetch-Dest": "iframe"}
    )
    assert "SameSite=Strict" in ep_remote._delivery_headers()["Set-Cookie"]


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
    Also verifies `wake_pending_page` wakes Antigravity on turn close for a stalled
    to-do even when there is no new user input."""
    import threading
    import time

    from interact_support import STATED_TIMEOUT

    from leaf.base import detached as detached_model
    from leaf.base import service as service_model
    from leaf.commands import tasks as tasks_model
    from leaf.log import interaction_log as interaction_log_model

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
    todo = tasks_model.cmd_create(page_dir, "page", "Run follow-up")
    tasks_model.cmd_status(page_dir, todo["id"], "running", "Working on follow-up")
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
    # No new user input, only a stalled started to-do: wake_pending_page still wakes.
    assert wake_model.wake_pending_page(page_dir) is True
    assert done.wait(STATED_TIMEOUT)

    # Wait briefly for the daemon reaper to log and move `wake` to `backoff`.
    deadline = time.monotonic() + STATED_TIMEOUT
    while time.monotonic() < deadline:
        claim = service_model.page_claim(page_dir)
        if claim is not None and (claim.get("wake") or {}).get("state") == "backoff":
            break
        time.sleep(0.02)

    claim = service_model.page_claim(page_dir)
    assert claim is not None
    wake = claim["wake"]
    assert wake["state"] == "backoff"
    assert wake["attempts"] == 1
    assert wake["retry_at"] == 1000.0 + detached_model.retry_delay(1)
    failed = [
        rec
        for rec in interaction_log_model.read_interactions(page_dir)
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
        f"1 active to-do: {todo['id']} "
    )
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert claim["wake"]["state"] == "nudged"
    assert claim["wake"]["attempts"] == 1
    assert claim["wake"]["retry_at"] is None


def test_antigravity_background_work_holds_a_start_until_it_ends(
    agy_claimed, monkeypatch, capsys
):
    """Antigravity's Stop says in `fullyIdle` whether background work runs on past
    the turn, and each command or subagent opens a turn as it ends (measured at
    1.5.11). So a to-do its turn left to that work reads running between turns and
    through each turn a report opens, whose prompt doesn't name it. The last subagent
    can end after the turn its report opened has closed, with no turn to follow: the
    page's server polls the conversation's record (`wake_interrupted`), and once that
    says nothing runs the session is woken, once, with what it left."""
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
        "fullyIdle": False,
    }

    live = "busy"

    def live_turn(_harness=None) -> dict:
        # `busy` is dated by the latest turn's opening.
        since = (
            _session_record(sid)["turn_opened"]
            if live == "busy"
            else datetime.now().astimezone().isoformat()
        )
        return {"state": live, "since": since, "command": False}

    nudges = []
    for name, stub in (
        ("live_turn", live_turn),
        ("input_wakes", lambda self: True),
        ("nudge", lambda self, line, **kw: nudges.append(line()) or True),
    ):
        monkeypatch.setattr(antigravity_model.AntigravityHarness, name, stub)

    hooks_model.cmd_hook("antigravity", prompt)
    todo = tasks_model.cmd_create(page_dir, "page", "Background check")["id"]
    tasks_model.cmd_status(page_dir, todo, "running", "Two subagents checking the PR")
    hooks_model.cmd_hook("antigravity", stop)
    capsys.readouterr()

    # The first subagent's report opens a turn, which ends while the second runs and
    # says what it is doing.
    hooks_model.cmd_hook("antigravity", prompt)
    assert todo not in capsys.readouterr().out
    hooks_model.cmd_hook("antigravity", stop)
    tasks_model.cmd_status(page_dir, todo, "running", "Reading the diff")
    assert nudges == []

    live = "idle"
    for _poll in range(2):
        wake_model.wake_interrupted(
            page_dir, {"live_turn": live_turn(), "listening": False}
        )
    [nudge] = nudges
    assert nudge.startswith(
        f"leaf wake: {page_dir}: Leaf sees no work of yours going on for 1 active "
        f"to-do: {todo} "
    )

    # The turn that wake opens reads the work as ended, until the agent starts it again.
    live = "busy"
    hooks_model.cmd_hook("antigravity", prompt)
    assert todo in capsys.readouterr().out
    [standing] = activity_reading(page_dir)["todos"]
    assert (standing["state"], standing["reason"]) == ("stalled", "stopped")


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
    """`AntigravityHarness.lifetime()` and `machine.sandbox_remedy()` test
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
        assert harness.lifetime() == {"pid": os.getpid()}

    # Unreachable Language Server (sandbox blocks loopback): `lifetime()` refuses
    # and `sandbox_remedy()` both name `BypassSandbox: true` on `run_command`.
    monkeypatch.setenv("ANTIGRAVITY_LS_ADDRESS", f"127.0.0.1:{port}")
    remedy = machine_model.sandbox_remedy()
    assert remedy is not None
    assert "BypassSandbox: true" in remedy
    assert "run_command" in remedy
    with pytest.raises(Refused, match=r"BypassSandbox: true"):
        harness.lifetime()
