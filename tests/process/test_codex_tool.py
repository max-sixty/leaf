"""Codex's sandboxed agents run `leaf` through the `run` tool of the
MCP server Leaf's plugin declares (`bin/leaf mcp`, `server/agents/mcp.ts`),
which Codex starts outside its sandbox. Server protocol, timeout, and
process-group behavior are covered in `server/agents/mcp.test.ts`."""

import json
import os
import shutil
import subprocess

import pytest
from interact_support import ROOT

MANIFEST = ROOT / ".codex-plugin" / "plugin.json"


def test_codex_manifest_declares_mcp_through_bin_leaf():
    """Codex starts Leaf's MCP server through `bin/leaf mcp`."""
    codex_mcp = json.loads(MANIFEST.read_text())["mcpServers"]["leaf"]
    assert codex_mcp["command"] == "./bin/leaf"
    assert codex_mcp["args"] == ["mcp"]
    assert codex_mcp["startup_timeout_sec"] == 120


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
