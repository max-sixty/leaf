"""Antigravity harness lifecycle: hook normalization, PreInvocation
inline/pointer delivery, Stop continuation and cancellation,
ConversationService live turn & title polling, agentapi nudges with Desktop App
endpoint recovery, Desktop App sidecar framing headers, and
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
    append_carried_log_record,
    record_claim,
    serving,
)

from leaf.agents import inference
from leaf.base import harness as harness_model
from leaf.base import state as state_model
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model


@pytest.fixture
def agy_claimed(page_dir, monkeypatch):
    """A page claimed by an Antigravity conversation whose hooks run this tree."""
    sid = "agy-session-1"
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", sid)
    record_claim(page_dir, id=sid, harness="antigravity", agent="Antigravity")
    serving(page_dir, 1)
    session_model.cmd_waiting(page_dir)
    return page_dir, sid


def _session_record(sid: str) -> dict:
    rec = state_model.session_record(sid)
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
    state_model.close_session_turn(sid)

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
    rec = state_model.session_record(sid)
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
    state_model.close_session_turn(sid)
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
    limit = harness_model.AntigravityHarness.hook_context_bytes
    assert limit is not None
    assert len(msg.encode()) < limit
    assert "<leaf-delivery" in msg
    assert "delivery read" in msg


def test_stop_allow_nudges_pending_input_after_closing_turn(
    agy_claimed, capsys, monkeypatch
):
    """When Stop closes an idle turn and pending input arrived before close,
    Antigravity nudges the session if `input_wakes()` is true."""
    page_dir, sid = agy_claimed
    nudged = []
    monkeypatch.setattr(
        harness_model.AntigravityHarness, "input_wakes", lambda self: True
    )
    monkeypatch.setattr(session_model, "nudge_pending", lambda s: nudged.append(s))
    # Open turn, then mark page idle so Stop allows closing.
    state_model.open_session_turn(sid)
    session_model.cmd_idle(page_dir)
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


def test_antigravity_endpoint_matching_app_and_nonblocking_nudge(monkeypatch, tmp_path):
    """A session records its own endpoint from env, or inherits the Desktop App
    sidecar's `ANTIGRAVITY_APP_ENDPOINT` only when its language server PID matches.
    A dead session never falls back to an unrelated App endpoint, and `nudge`
    spawns `agentapi send-message` non-blocking (`Popen`)."""
    fake_exe = tmp_path / "agy-bin"
    fake_exe.write_text("#!/bin/sh\nexit 0\n")
    fake_exe.chmod(0o755)
    # Live Desktop App endpoint (current PID stands in for live LS).
    harness_model.ANTIGRAVITY_APP_ENDPOINT.write(
        state_model.state_home() / "antigravity-app.json",
        {
            "address": "127.0.0.1:58802",
            "token": "fresh-tok",
            "pid": os.getpid(),
            "exe": str(fake_exe),
        },
    )

    # Dead session never falls back to the running Desktop App's endpoint.
    sid_dead = "agy-dead-cli"
    harness_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid_dead, "antigravity"),
        {"address": "127.0.0.1:11111", "token": "", "pid": 999999},
    )
    assert harness_model.antigravity_endpoint(sid_dead) is None

    # Sandboxed Desktop App session (no ANTIGRAVITY_LS_ADDRESS in env) inherits
    # the App endpoint when its language server PID matches.
    sid = "agy-mcp-conv"
    monkeypatch.delenv("ANTIGRAVITY_LS_ADDRESS", raising=False)
    harness = harness_model.AntigravityHarness(sid, "Antigravity")
    harness.record_endpoint(os.getpid())
    ep = harness_model.antigravity_endpoint(sid)
    assert ep is not None
    assert ep["address"] == "127.0.0.1:58802"
    assert ep["token"] == "fresh-tok"

    # CLI (`agy acp`) sets ANTIGRAVITY_LS_ADDRESS with an empty CSRF token (`""`);
    # record_endpoint must persist it rather than dropping the endpoint.
    sid_empty = "agy-cli-empty-csrf"
    monkeypatch.setenv("ANTIGRAVITY_LS_ADDRESS", "127.0.0.1:54321")
    monkeypatch.setenv("ANTIGRAVITY_CSRF_TOKEN", "")
    harness_model.AntigravityHarness(sid_empty, "Antigravity").record_endpoint(
        os.getpid()
    )
    ep_empty = harness_model.antigravity_endpoint(sid_empty)
    assert ep_empty is not None
    assert ep_empty["address"] == "127.0.0.1:54321"
    assert ep_empty["token"] == ""

    assert harness.input_wakes() is True

    calls = []

    def fake_popen(cmd, **kwargs):
        calls.append((cmd, kwargs))
        return SimpleNamespace(pid=12345)

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    assert harness.nudge(tmp_path, lambda: "“Please review”") is True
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
    assert "“Please review”" in cmd[6]
    assert kwargs["start_new_session"] is True
    assert kwargs["env"]["ANTIGRAVITY_LS_ADDRESS"] == "127.0.0.1:58802"
    assert kwargs["env"]["ANTIGRAVITY_CSRF_TOKEN"] == "fresh-tok"


def test_antigravity_live_turn_and_session_name_and_cli_404_cache(monkeypatch):
    """Desktop App's `ConversationService/GetConversation` drives `live_turn()`
    and `session_name()`; CLI's HTTP 404 is negative-cached per LS address."""
    sid = "agy-live-1"
    harness_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid, "antigravity"),
        {"address": "127.0.0.1:58802", "token": "tok", "pid": os.getpid()},
    )
    harness = harness_model.AntigravityHarness(sid, "Antigravity")
    responses = [
        {
            "annotations": {"title": "Build Antigravity plugin"},
            "state": {
                "runState": "RUN_STATE_RUNNING",
                "updateTime": "2026-11-28T10:00:00Z",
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

    monkeypatch.setattr(
        urllib.request,
        "build_opener",
        lambda *_args: SimpleNamespace(
            open=lambda req, timeout=None: FakeResp(responses.pop(0))
        ),
    )
    monkeypatch.setattr(
        harness_model, "_antigravity_conversations", harness_model.Slot()
    )
    harness_model._antigravity_no_conversation_service.clear()

    turn = harness.live_turn()
    assert turn == {
        "state": "busy",
        "since": "2026-11-28T10:00:00Z",
        "command": False,
    }
    assert harness.session_name() == "Build Antigravity plugin"

    # Expire cache and verify IDLE + summary fallback.
    monkeypatch.setattr(
        harness_model, "_antigravity_conversations", harness_model.Slot()
    )
    turn2 = harness.live_turn()
    assert turn2 == {
        "state": "idle",
        "since": "2026-11-28T10:05:00Z",
        "command": False,
    }
    assert harness.session_name() == "Fallback summary title"

    # CLI 404 negative cache: second call skips opener.open completely.
    sid_cli = "agy-cli-404"
    harness_model.ANTIGRAVITY_ENDPOINT.write(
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
    cli_harness = harness_model.AntigravityHarness(sid_cli, "Antigravity")
    assert cli_harness.live_turn() is None
    assert cli_harness.session_name() is None
    assert len(attempts) == 1


def test_antigravity_live_turn_pins_busy_since_across_steps_and_subagent_wait(
    monkeypatch,
):
    """`state.updateTime` advances on every Antigravity step while `runState` stays
    `RUN_STATE_RUNNING`. `live_turn()` pins `since` to the start of the unbroken
    running span so `activity.start_holds` keeps a closed turn's start across a
    subagent wait and follow-up turns, lapses once `RUN_STATE_IDLE` appears, and
    never clamps back before an observed idle break."""
    from datetime import datetime

    from leaf.records import activity as activity_model

    sid = "agy-busy-pin"
    harness_model.ANTIGRAVITY_ENDPOINT.write(
        state_model.session_file(sid, "antigravity"),
        {"address": "127.0.0.1:58803", "token": "tok", "pid": os.getpid()},
    )
    harness = harness_model.AntigravityHarness(sid, "Antigravity")

    current_response: dict = {}

    def poll(run_state: str, update_time: str) -> dict | None:
        current_response["state"] = {"runState": run_state, "updateTime": update_time}
        monkeypatch.setattr(
            harness_model, "_antigravity_conversations", harness_model.Slot()
        )
        return harness.live_turn()

    monkeypatch.setattr(
        harness_model,
        "_fetch_antigravity_conversation",
        lambda _sid, _ep: dict(current_response),
    )

    # T1 opens at 10:00:00, writes a start at 10:00:05, closes at 10:00:10 while a
    # subagent stays active (`RUN_STATE_RUNNING` with updateTime advancing to 10:00:12).
    t1_open = "2026-11-29T10:00:00+00:00"
    t1_start = {"turn": "t1", "ts": "2026-11-29T10:00:05+00:00"}
    t1_end = "2026-11-29T10:00:10+00:00"
    state_model.write_session(
        {
            "id": sid,
            "generation": "g1",
            "ended": None,
            "turn": "t1",
            "turn_opened": t1_open,
            "turn_closed": t1_end,
            "revision": 1,
            "provider": False,
            "lifetime": {"pid": os.getpid()},
        }
    )

    # First poll lands after turn_closed; `since` clamps to turn_opened (10:00:00).
    live1 = poll("RUN_STATE_RUNNING", "2026-11-29T10:00:12Z")
    assert live1 == {"state": "busy", "since": t1_open, "command": False}
    present_t1 = {"turn": "t1", "live_turn": live1}
    assert activity_model.start_holds(
        t1_start, present_t1, ended=datetime.fromisoformat(t1_end)
    )

    # Later steps advance updateTime while still running; `since` stays pinned.
    live2 = poll("RUN_STATE_RUNNING", "2026-11-29T10:01:30Z")
    assert live2 == live1

    # Turn T2 opens while T1's subagent is still running (no IDLE break): `since`
    # stays pinned at T1's start, so T1's start still holds across T2.
    t2_open = "2026-11-29T10:02:00+00:00"
    state_model.write_session(
        {
            "id": sid,
            "generation": "g1",
            "ended": None,
            "turn": "t2",
            "turn_opened": t2_open,
            "turn_closed": None,
            "revision": 2,
            "provider": False,
            "lifetime": {"pid": os.getpid()},
        }
    )
    live3 = poll("RUN_STATE_RUNNING", "2026-11-29T10:02:15Z")
    assert live3 == live1
    assert activity_model.start_holds(
        t1_start, {"turn": "t2", "live_turn": live3}, ended=None
    )

    # Subagent finishes and Antigravity goes IDLE: T1's start lapses.
    live_idle = poll("RUN_STATE_IDLE", "2026-11-29T10:05:00Z")
    assert live_idle == {
        "state": "idle",
        "since": "2026-11-29T10:05:00Z",
        "command": False,
    }
    assert not activity_model.start_holds(
        t1_start, {"turn": "t2", "live_turn": live_idle}, ended=None
    )

    # A new turn T3 opens AFTER the idle break: `since` moves to T3's turn_opened,
    # keeping T1's old start lapsed.
    t3_open = "2026-11-29T10:10:00+00:00"
    state_model.write_session(
        {
            "id": sid,
            "generation": "g1",
            "ended": None,
            "turn": "t3",
            "turn_opened": t3_open,
            "turn_closed": None,
            "revision": 3,
            "provider": False,
            "lifetime": {"pid": os.getpid()},
        }
    )
    live4 = poll("RUN_STATE_RUNNING", "2026-11-29T10:10:05Z")
    assert live4 == {"state": "busy", "since": t3_open, "command": False}
    assert not activity_model.start_holds(
        t1_start, {"turn": "t3", "live_turn": live4}, ended=None
    )

    # Interrupted turn (turn_opened before idle) followed by RUNNING before the next
    # PreInvocation hook must NOT clamp `since` back before the observed idle break.
    poll("RUN_STATE_IDLE", "2026-11-29T10:12:00Z")
    live5 = poll("RUN_STATE_RUNNING", "2026-11-29T10:15:00Z")
    assert live5 == {
        "state": "busy",
        "since": "2026-11-29T10:15:00Z",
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
    result = inference.antigravity_generate(
        "Comment text",
        tmp_path,
        schema=schema,
        instructions="Return a concise title.",
    )
    assert result["value"] == {"title": "Short thread title"}
    assert result["model"] == inference.ANTIGRAVITY_MODEL
    assert result["usage"] == {"inputTokens": 110, "outputTokens": 9}
    assert isinstance(result["durationMs"], int)
    cmd, kwargs = seen[0]
    assert "--json-schema" in cmd
    assert "ANTIGRAVITY_CONVERSATION_ID" not in kwargs["env"]

    # Wired into harness_generator for antigravity claims.
    gen = inference.harness_generator(
        harness_model.AntigravityHarness("agy-1", "Antigravity")
    )
    assert gen is not None

    # Rate limit error maps to inference.RateLimited.
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **kwargs: SimpleNamespace(
            returncode=1, stdout="", stderr="429 RESOURCE_EXHAUSTED"
        ),
    )
    with pytest.raises(inference.RateLimited):
        inference.antigravity_generate(
            "Comment", tmp_path, schema=schema, instructions=""
        )


def test_antigravity_sidecar_framing_headers(page_dir):
    """When Antigravity Desktop App's sidecar is live, framed requests admit only
    the exact origins published in `antigravity-app@65.json` (`frame_ancestors`),
    never `*`, and framed loopback arrivals set a `Partitioned` `SameSite=None;
    Secure` cookie; top-level and non-sidecar requests keep `frame-ancestors 'self'`
    and `SameSite=Strict`."""
    from starlette.requests import Request

    from leaf.base.server import running_server
    from leaf.serving.http import PageEndpoint

    serving(page_dir, 41234)
    service = running_server(page_dir)
    assert service is not None
    server = SimpleNamespace(server_id=service["server_id"])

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

    # Without a live Antigravity Desktop App endpoint, framed requests stay strict.
    ep_no_app = make_endpoint({"Host": "127.0.0.1:41234", "Sec-Fetch-Dest": "iframe"})
    assert ep_no_app._frame_ancestors() == "frame-ancestors 'self'"
    assert "SameSite=Strict" in ep_no_app._delivery_headers()["Set-Cookie"]

    # Register a live Desktop App sidecar endpoint with exact origins plus
    # rejected wildcard/malformed entries.
    harness_model.ANTIGRAVITY_APP_ENDPOINT.write(
        state_model.state_home() / "antigravity-app.json",
        {
            "address": "127.0.0.1:58802",
            "token": "tok",
            "pid": os.getpid(),
            "frame_ancestors": [
                "http://127.0.0.1:58912",
                "vscode-file://vscode-app",
                "*",
                "http:",
                "https:",
                "file:",
                "file://",
                "https://*.evil.test",
            ],
        },
    )

    # Top-level document navigation stays strict.
    ep_doc = make_endpoint({"Host": "127.0.0.1:41234", "Sec-Fetch-Dest": "document"})
    assert ep_doc._frame_ancestors() == "frame-ancestors 'self'"
    assert "SameSite=Strict" in ep_doc._delivery_headers()["Set-Cookie"]

    # Framed loopback arrival gets exact sidecar origins (no `*`) + Partitioned cookie.
    ep_iframe = make_endpoint({"Host": "127.0.0.1:41234", "Sec-Fetch-Dest": "iframe"})
    assert (
        ep_iframe._frame_ancestors()
        == "frame-ancestors 'self' http://127.0.0.1:58912 vscode-file://vscode-app"
    )
    assert (
        "SameSite=None; Secure; Partitioned"
        in ep_iframe._delivery_headers()["Set-Cookie"]
    )

    # Framed non-loopback arrival admits the exact origins but keeps SameSite=Strict.
    ep_remote = make_endpoint(
        {"Host": "example.tail.ts.net:41234", "Sec-Fetch-Dest": "iframe"}
    )
    assert (
        ep_remote._frame_ancestors()
        == "frame-ancestors 'self' http://127.0.0.1:58912 vscode-file://vscode-app"
    )
    assert "SameSite=Strict" in ep_remote._delivery_headers()["Set-Cookie"]


def test_antigravity_in_place_install_provenance_and_loaded_copy(
    page_dir, tmp_path, monkeypatch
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
    monkeypatch.setattr(layer_model, "PLUGIN_ROOT", plugin)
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
    monkeypatch.setattr(state_model, "PLUGIN_ROOT", plugin)
    copy = state_model.LoadedCopy()
    try:
        assert copy.replaced() is False
        assert copy.successor(None) is None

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
        assert copy.successor(None) == plugin
    finally:
        copy.close()

    # 4. Removing `.venv` inside a non-git copy (Claude Code GC) does not trigger `replaced`.
    claude_copy = (
        tmp_path / ".claude" / "plugins" / "cache" / "leaf" / "leaf" / "97f3316d7084"
    )
    (claude_copy / ".venv").mkdir(parents=True)
    monkeypatch.setattr(state_model, "PLUGIN_ROOT", claude_copy)
    cc_copy = state_model.LoadedCopy()
    try:
        shutil.rmtree(claude_copy / ".venv")
        assert cc_copy.replaced() is False
    finally:
        cc_copy.close()
