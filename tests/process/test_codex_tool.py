"""Codex's and Antigravity's sandboxed agents run `leaf` through the `run` tool of the
MCP server Leaf's plugins declare (`mcp_tool.py`), which the harness starts outside
its sandbox."""

import json
import os
import shutil
import signal
import subprocess
import sys
import time

import pytest
from interact_support import ROOT, STATED_TIMEOUT

from leaf.base.machine import pid_alive

SERVER = ROOT / "src" / "leaf" / "agents" / "mcp_tool.py"
MANIFEST = ROOT / ".codex-plugin" / "plugin.json"

# Stands in for Leaf's launcher: it says where it ran, for which thread, with which
# words and stdin.
STAND_IN = """#!/bin/sh
if [ "$1" = wait ]; then echo $$ > wait.pid; exec sleep 600; fi
printf '%s|%s|%s|%s|%s' "$PWD" "$CODEX_THREAD_ID" "$*" "$(cat)" "$CODEX_INTERNAL_ORIGINATOR_OVERRIDE"
echo refused >&2
exit 3
"""


def stand_in_plugin(root):
    """A plugin root holding the MCP server and its manifest, with the stand-in as
    its launcher, so the server runs the stand-in where it would run Leaf."""
    for part in (SERVER, MANIFEST):
        copy = root / part.relative_to(ROOT)
        copy.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(part, copy)
    launcher = root / "bin" / "leaf"
    launcher.parent.mkdir()
    launcher.write_text(STAND_IN)
    launcher.chmod(0o700)
    return root / SERVER.relative_to(ROOT)


@pytest.fixture
def server(tmp_path, monkeypatch, spawn):
    """The MCP server as Codex starts it, after the handshake, with a stand-in
    for Leaf behind the launcher."""
    plugin_server = stand_in_plugin(tmp_path / "plugin")
    monkeypatch.setenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "Codex Desktop")
    manifest = json.loads(MANIFEST.read_text())
    # MCP inherits its platform defaults plus the plugin's declared variables.
    # HOME and PATH are the only platform defaults this stand-in needs.
    forwarded = {"HOME", "PATH", *manifest["mcpServers"]["leaf"]["env_vars"]}
    # `spawn` ends it as Codex does, by closing the stdin it reads.
    process = spawn(
        [sys.executable, "-I", str(plugin_server)],
        env={key: value for key, value in os.environ.items() if key in forwarded},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    session = Session(process)
    assert session.request(
        0, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}}
    )["capabilities"] == {"tools": {}}
    session.send({"method": "notifications/initialized"})
    return session


class Session:
    def __init__(self, process):
        self.process = process

    def send(self, message: dict) -> None:
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        self.process.stdin.flush()

    def receive(self) -> dict:
        return json.loads(self.process.stdout.readline())

    def request(self, id: int, method: str, params: dict) -> dict:
        self.send({"id": id, "method": method, "params": params})
        answer = self.receive()
        assert answer["id"] == id
        return answer["result"]

    def call(
        self,
        id: int,
        arguments: dict,
        thread: str = "codex-thread",
    ) -> None:
        meta = {"threadId": thread}
        self.send(
            {
                "id": id,
                "method": "tools/call",
                "params": {"name": "run", "arguments": arguments, "_meta": meta},
            }
        )


def test_a_call_runs_leaf_where_and_for_whom_codex_says(server, tmp_path):
    """Codex states the thread only in the call's `_meta`, and the server's own
    directory and stdin are not the agent's, so the call carries each to the
    command. Its output and exit status come back apart."""
    server.call(
        1, {"args": ["page", "claim", "page"], "cwd": str(tmp_path), "stdin": "text"}
    )
    answer = server.receive()
    assert answer["id"] == 1
    assert answer["result"] == {
        "content": [
            {
                "type": "text",
                "text": f"{tmp_path}|codex-thread|page claim page|text|Codex Desktop",
            },
            {"type": "text", "text": "refused\n"},
            {"type": "text", "text": "exit status 3"},
        ],
        "isError": True,
    }


def test_a_call_that_hangs_holds_up_no_other_and_ends_with_the_server(server, tmp_path):
    """A command that runs on, such as a `leaf wait` that finds no input, leaves
    later calls answered, and ends when Codex closes the server rather than holding
    the session's wait after it."""
    server.call(1, {"args": ["wait"], "cwd": str(tmp_path)})
    server.call(2, {"args": ["page", "check"], "cwd": str(tmp_path)})
    assert server.receive()["id"] == 2
    waiting = _written_pid(tmp_path / "wait.pid")
    server.process.stdin.close()
    server.process.wait(timeout=STATED_TIMEOUT)
    deadline = time.monotonic() + STATED_TIMEOUT
    while pid_alive(waiting):
        assert time.monotonic() < deadline, "the call's command outlived the server"
        time.sleep(0.05)


def test_a_call_ends_before_codex_gives_up_on_it(tmp_path, monkeypatch):
    """Codex abandons a call at its timeout and cancels nothing, so the server
    ends the command first and says so with whatever it printed."""
    from leaf.agents import mcp_tool

    launcher = tmp_path / "leaf"
    launcher.write_text(STAND_IN)
    launcher.chmod(0o700)
    monkeypatch.setattr(mcp_tool, "LAUNCHER", launcher)
    ended = mcp_tool.run({"args": ["wait"], "cwd": str(tmp_path)}, None, 0.5)
    assert ended["isError"]
    assert "leaf ended this command after 0.5 s" in ended["content"][0]["text"]
    assert ended["content"][-1]["text"] == f"exit status {-signal.SIGTERM}"


def _written_pid(path) -> int:
    deadline = time.monotonic() + STATED_TIMEOUT
    while not (text := path.read_text() if path.exists() else ""):
        assert time.monotonic() < deadline, f"nothing wrote {path}"
        time.sleep(0.05)
    return int(text)


@pytest.mark.skipif(not shutil.which("sandbox-exec"), reason="macOS's sandbox")
def test_a_codex_sandbox_refusal_names_the_tool(tmp_path, monkeypatch):
    """Where Codex's sandbox refuses a `leaf` command what it needs, the refusal
    tells the agent to rerun it with the tool. The sandbox refuses writes to uv's
    cache too, which the launcher must not need there."""
    monkeypatch.setenv("CODEX_SANDBOX", "seatbelt")
    page = tmp_path / "page"
    uv_cache = subprocess.run(
        ["uv", "cache", "dir"], capture_output=True, text=True, check=True
    ).stdout.strip()
    profile = (
        "(version 1)(allow default)(deny file-write*"
        f' (subpath "{os.path.realpath(tmp_path)}")'
        f' (subpath "{os.path.realpath(uv_cache)}"))'
    )
    refused = subprocess.run(
        ["sandbox-exec", "-p", profile, ROOT / "bin" / "leaf", "page", "init", page],
        capture_output=True,
        text=True,
        check=False,
    )
    assert refused.returncode == 1
    assert "rerun it with the `run` tool of the `leaf` MCP server" in refused.stdout


def test_antigravity_mcp_mode_propagates_conversation_id_and_app_data_dir(
    tmp_path, spawn
):
    """In `--harness antigravity` mode, `mcp_tool.py` reads the conversation id and
    artifacts directory from Antigravity's `_meta` keys, propagates
    `ANTIGRAVITY_CONVERSATION_ID` and derived `ANTIGRAVITY_APP_DATA_DIR`, and clears
    `ANTIGRAVITY_AGENT` since commands run outside the terminal sandbox."""
    plugin_server = stand_in_plugin(tmp_path / "plugin")
    launcher = tmp_path / "plugin" / "bin" / "leaf"
    launcher.write_text(
        "#!/bin/sh\n"
        'printf \'%s|%s|%s|%s\' "$PWD" "$ANTIGRAVITY_CONVERSATION_ID" '
        '"$ANTIGRAVITY_APP_DATA_DIR" "$*"\n'
    )
    launcher.chmod(0o700)
    process = spawn(
        [sys.executable, "-I", str(plugin_server), "--harness", "antigravity"],
        env=dict(os.environ),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    session = Session(process)
    assert session.request(
        0, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}}
    )["capabilities"] == {"tools": {}}
    session.send({"method": "notifications/initialized"})
    artifacts = tmp_path / "app_data" / "brain" / "agy-conv-42"
    session.send(
        {
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "run",
                "arguments": {"args": ["page", "state", "page"], "cwd": str(tmp_path)},
                "_meta": {
                    "antigravity.google/conversation_id": "agy-conv-42",
                    "antigravity.google/artifacts_dir": str(artifacts),
                },
            },
        }
    )
    answer = session.receive()
    assert answer["id"] == 1
    assert answer["result"] == {
        "content": [
            {
                "type": "text",
                "text": (
                    f"{tmp_path}|agy-conv-42|{tmp_path / 'app_data'}|page state page"
                ),
            }
        ],
        "isError": False,
    }
