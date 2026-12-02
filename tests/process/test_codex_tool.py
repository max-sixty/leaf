"""Codex's and Antigravity's sandboxed agents run `leaf` through the `run` tool of the
MCP server Leaf's plugins declare (`bin/leaf mcp --harness <name>`, `mcp_tool.py`),
which the harness starts outside its sandbox."""

import json
import os
import shutil
import signal
import subprocess
import sys
import time

import pytest
from conftest import LEAF_COMMAND
from interact_support import ROOT, STATED_TIMEOUT

from leaf.base.machine import pid_alive

MANIFEST = ROOT / ".codex-plugin" / "plugin.json"
AGY_MCP_CONFIG = ROOT / "mcp_config.json"

# Stands in for Leaf's launcher: it says where it ran, for which thread, with which
# words and stdin.
STAND_IN = """#!/bin/sh
if [ "$1" = wait ]; then echo $$ > wait.pid; exec sleep 600; fi
printf '%s|%s|%s|%s|%s' "$PWD" "$CODEX_THREAD_ID" "$*" "$(cat)" "$CODEX_INTERNAL_ORIGINATOR_OVERRIDE"
echo refused >&2
exit 3
"""


def _start_mcp_with_stand_in(spawn, launcher, *, harness="codex", env=None):
    """Run `leaf.agents.mcp_tool` in a subprocess with `LAUNCHER` pointed at `launcher`."""
    program = (
        "from pathlib import Path; "
        "from leaf.agents import mcp_tool; "
        f"mcp_tool.LAUNCHER = Path({str(launcher)!r}); "
        f"mcp_tool.main({harness!r})"
    )
    process = spawn(
        [sys.executable, "-P", "-c", program],
        env=env,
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


@pytest.fixture
def server(tmp_path, monkeypatch, spawn):
    """The MCP server as Codex starts it, after the handshake, with a stand-in
    for Leaf behind the launcher."""
    launcher = tmp_path / "leaf"
    launcher.write_text(STAND_IN)
    launcher.chmod(0o700)
    monkeypatch.setenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "Codex Desktop")
    manifest = json.loads(MANIFEST.read_text())
    # MCP inherits its platform defaults plus the plugin's declared variables.
    # HOME and PATH are the only platform defaults this stand-in needs.
    forwarded = {"HOME", "PATH", *manifest["mcpServers"]["leaf"]["env_vars"]}
    # `spawn` ends it as Codex does, by closing the stdin it reads.
    return _start_mcp_with_stand_in(
        spawn,
        launcher,
        harness="codex",
        env={key: value for key, value in os.environ.items() if key in forwarded},
    )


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


def test_plugin_manifests_declare_mcp_through_bin_leaf():
    """Both Codex and Antigravity start Leaf's MCP server through `bin/leaf mcp`."""
    codex_mcp = json.loads(MANIFEST.read_text())["mcpServers"]["leaf"]
    assert codex_mcp["command"] == "./bin/leaf"
    assert codex_mcp["args"] == ["mcp", "--harness", "codex"]
    assert codex_mcp["startup_timeout_sec"] == 120

    agy_mcp = json.loads(AGY_MCP_CONFIG.read_text())["mcpServers"]["leaf"]
    assert agy_mcp["command"] == "/bin/sh"
    assert agy_mcp["args"] == [
        "${PLUGIN_ROOT}/bin/leaf",
        "mcp",
        "--harness",
        "antigravity",
    ]


@pytest.mark.parametrize(
    ("harness", "label"),
    [("codex", "Codex"), ("antigravity", "Antigravity")],
)
def test_leaf_mcp_command_serves_tools_list(spawn, harness, label):
    """`leaf mcp --harness <name>` answers `initialize` and `tools/list` directly."""
    process = spawn(
        [*LEAF_COMMAND, "mcp", "--harness", harness],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    session = Session(process)
    assert session.request(
        0, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}}
    )["capabilities"] == {"tools": {}}
    session.send({"method": "notifications/initialized"})
    [tool] = session.request(1, "tools/list", {})["tools"]
    assert tool["name"] == "run"
    assert label in tool["description"]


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


def test_sigterm_handler_ignores_duplicate_sigterm_before_exiting():
    """Codex sends SIGTERM to the server's process group (holding both `uv` and
    Python), so Python can receive both the group signal and `uv`'s forwarded copy.
    The first SIGTERM must switch SIGTERM to SIG_IGN before raising SystemExit so a
    second copy cannot interrupt `main`'s `finally` cleanup."""
    from leaf.agents import mcp_tool

    previous = signal.getsignal(signal.SIGTERM)
    try:
        with pytest.raises(SystemExit) as exited:
            mcp_tool._stop()
        assert exited.value.code == 0
        assert signal.getsignal(signal.SIGTERM) == signal.SIG_IGN
    finally:
        signal.signal(signal.SIGTERM, previous)


def test_a_call_ends_before_codex_gives_up_on_it(tmp_path, monkeypatch):
    """Codex abandons a call at its timeout and cancels nothing, so the server
    ends the command first and says so with whatever it printed."""
    from leaf.agents import mcp_tool

    launcher = tmp_path / "leaf"
    launcher.write_text(STAND_IN)
    launcher.chmod(0o700)
    monkeypatch.setattr(mcp_tool, "LAUNCHER", launcher)
    ended = mcp_tool.run(
        {"args": ["wait"], "cwd": str(tmp_path)}, None, 0.5, harness="codex"
    )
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
    launcher = tmp_path / "leaf"
    launcher.write_text(
        "#!/bin/sh\n"
        'printf \'%s|%s|%s|%s|%s\' "$PWD" "$ANTIGRAVITY_CONVERSATION_ID" '
        '"$ANTIGRAVITY_APP_DATA_DIR" "$ANTIGRAVITY_AGENT" "$*"\n'
    )
    launcher.chmod(0o700)
    session = _start_mcp_with_stand_in(
        spawn,
        launcher,
        harness="antigravity",
        env={**os.environ, "ANTIGRAVITY_AGENT": "1"},
    )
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
                    f"{tmp_path}|agy-conv-42|{tmp_path / 'app_data'}||page state page"
                ),
            }
        ],
        "isError": False,
    }


def test_mcp_run_refuses_missing_arguments_without_keyerror(tmp_path):
    """Missing `args` or `cwd` returns a clear exit-2 refusal rather than KeyError."""
    from leaf.agents import mcp_tool

    no_args = mcp_tool.run({"cwd": str(tmp_path)}, None, 1.0, harness="antigravity")
    assert no_args["isError"] is True
    assert "args must be a list of strings" in no_args["content"][0]["text"]
    assert no_args["content"][-1]["text"] == "exit status 2"

    no_cwd = mcp_tool.run({"args": ["page", "list"]}, None, 1.0, harness="antigravity")
    assert no_cwd["isError"] is True
    assert "cwd must be an absolute directory" in no_cwd["content"][0]["text"]
    assert no_cwd["content"][-1]["text"] == "exit status 2"
