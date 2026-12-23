"""Structured model requests: what each harness's session answers, and how one that
answers nothing fails."""

import json
import os
import subprocess

import pytest
from interact_support import ROOT, STATED_TIMEOUT
from jsonschema import ValidationError

from leaf.agents import completions
from leaf.agents.inference import base as inference_base
from leaf.agents.inference import claude_code as claude_code_inference
from leaf.agents.inference import codex as codex_inference
from leaf.base import state as cleanup_model
from leaf_dev.claude_code_module import claude_code_module


def answering_app_server(app_server, answer: str) -> tuple[str, list[dict]]:
    """An App Server that answers each turn with `answer`."""
    received = []

    def handle(socket):
        for raw in socket:
            message = json.loads(raw)
            received.append(message)
            method = message.get("method")
            if method == "initialize":
                socket.send(json.dumps({"id": message["id"], "result": {}}))
            elif method == "config/read":
                servers = {"docs": {"command": "docs-server", "enabled": True}}
                config = {"config": {"mcp_servers": servers}}
                socket.send(json.dumps({"id": message["id"], "result": config}))
            elif method == "thread/start":
                thread = {"thread": {"id": "thread"}}
                socket.send(json.dumps({"id": message["id"], "result": thread}))
            elif method == "turn/start":
                socket.send(
                    json.dumps({"id": message["id"], "result": {"turn": {"id": "t"}}})
                )
                completed = {"id": "t", "items": [], "status": "completed"}
                item = {"id": "answer", "type": "agentMessage", "text": answer}
                socket.send(
                    json.dumps(
                        {
                            "method": "item/completed",
                            "params": {
                                "threadId": "thread",
                                "turnId": "t",
                                "item": item,
                                "completedAtMs": 0,
                            },
                        }
                    )
                )
                socket.send(
                    json.dumps(
                        {
                            "method": "turn/completed",
                            "params": {"threadId": "thread", "turn": completed},
                        }
                    )
                )

    return app_server(handle), received


def test_a_claude_code_completion_that_gets_no_answer_says_why(page_dir, monkeypatch):
    """A provider's refusal says its status; a session whose module answers nothing, as one whose Claude Code
    process isn't running, fails the request at its deadline, and a reply after
    that finds nothing to answer, so no request is left either way."""
    generate = claude_code_inference.claude_code_generator("s1")
    limited = {"failed": "api-error", "status": 429, "error": "rate_limit"}
    with (
        claude_code_module("s1", limited),
        pytest.raises(RuntimeError, match="HTTP 429"),
    ):
        generate("Pick", page_dir, schema={"type": "string"}, instructions="")

    requests = cleanup_model.session_file("s1", "completion.*")
    monkeypatch.setattr(inference_base, "TIMEOUT", 0.2)
    monkeypatch.setattr(completions, "GRACE_S", 0.1)
    with pytest.raises(TimeoutError):
        generate("Pick", page_dir, schema={"type": "string"}, instructions="")
    assert list(requests.parent.glob(requests.name)) == []
    completions.replied(
        "s1", {"basis": {"kind": "completion", "completion": "a" * 32}, "text": "{}"}
    )
    assert list(requests.parent.glob(requests.name)) == []


def test_shared_inference_checks_structured_results(page_dir, app_server):
    """Every harness is asked through one contract, with the host's model and caller's
    schema; an answer outside that schema must not reach the caller."""
    schema = {
        "type": "object",
        "properties": {"choice": {"type": "integer"}},
        "required": ["choice"],
        "additionalProperties": False,
    }
    endpoint, received = answering_app_server(app_server, '{"choice": 7}')
    with claude_code_module("s1", '{"choice": 7}'):
        for generate in (
            claude_code_inference.claude_code_generator("s1"),
            codex_inference.app_server_generate(endpoint),
        ):
            result = generate(
                "Pick an item",
                page_dir,
                schema=schema,
                instructions="Choose one item",
            )
            assert result["value"] == {"choice": 7}
            assert result["model"] in {"haiku", codex_inference.CODEX_MODEL}
            assert set(result["usage"]) == {"inputTokens", "outputTokens"}
            with pytest.raises(ValidationError):
                generate(
                    "Pick an item",
                    page_dir,
                    schema={"type": "string"},
                    instructions="Choose one item",
                )
    start = next(m for m in received if m.get("method") == "thread/start")
    assert start["params"]["model"] == codex_inference.CODEX_MODEL
    assert start["params"]["baseInstructions"] == "Choose one item"
    assert start["params"]["config"]["features"]["shell_tool"] is False
    assert start["params"]["config"]["mcp_servers"] == {"docs": {"enabled": False}}


def test_codex_knows_each_setting_a_request_turns_off(tmp_path):
    """Codex ignores a setting that it has dropped, so a tool Leaf turned off would come
    back. Told to read its config strictly, the Codex that `package.json` pins refuses one
    it doesn't know."""

    def assignments(settings: dict, prefix: str = ""):
        for name, value in settings.items():
            if isinstance(value, dict):
                yield from assignments(value, f"{prefix}{name}.")
            else:
                yield from ("-c", f"{prefix}{name}={json.dumps(value)}")

    checked = subprocess.run(
        [
            ROOT / "node_modules" / ".bin" / "codex",
            "app-server",
            *codex_inference.CODEX_SERVER_ARGUMENTS,
            "--strict-config",
            "--print-startup-config",
            *assignments(codex_inference.CODEX_CONFIG),
        ],
        env={**os.environ, "CODEX_HOME": str(tmp_path)},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert checked.returncode == 0, checked.stderr
