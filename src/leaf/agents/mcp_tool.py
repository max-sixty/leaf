"""The MCP server Leaf's Codex and Antigravity plugins declare, whose one tool, `run`,
runs a `leaf` command outside the harness's sandbox.

Codex and Antigravity sandboxes refuse what a `leaf` command needs: writes to the
state home, ports or loopback RPCs, and Chrome for render checks. A plugin's MCP
server is the harness's own child, outside the sandbox, so `.codex-plugin/plugin.json`
and `mcp_config.json` declare `bin/leaf mcp --harness <name>`, and a sandboxed refusal
names its tool (`machine.sandbox_remedy`).

Both harnesses start a plugin's MCP servers with every session, whether or not it
calls them, so every session with Leaf installed pays this process's start and keeps
it running. Routing through `bin/leaf` (`uv run`) costs ~58 MB RSS (~28 MB of which
is the resident `uv` parent) and ~50–110 ms to answer `tools/list` depending on load,
compared to ~19 MB and ~24 ms on Homebrew Python (or ~93 ms on macOS system Python
3.9) for a standalone stdlib script. The maintainer chose the single `bin/leaf`
entrypoint over stdlib-only isolation so `leaf.base.harness` owns every harness's
metadata, timeout, and `_meta` mapping and `bin/leaf` remains the only launcher.

The server speaks MCP's stdio transport (one JSON-RPC message per line) directly.
Each call strips all sandbox markers (`machine.SANDBOX_REMEDIES`) and runs through
this install's `bin/leaf` launcher so it runs this tree and picks up in-place updates
on Codex and Antigravity.

Each call runs on a thread of its own, so a long command holds up no other. The server
ends a call's process group before the harness's tool timeout so the agent reads the
command's output and why it ended, and ends every call's group as it exits. Because
Codex sends SIGTERM to the server's process group (holding both `uv` and Python), the
SIGTERM handler ignores further SIGTERMs immediately so `uv`'s forwarded copy cannot
interrupt the `finally` cleanup before running child groups are ended."""

from __future__ import annotations

import contextlib
import json
import os
import signal
import subprocess
import sys
import threading

from leaf.base.harness import HOOK_HARNESSES
from leaf.base.machine import SANDBOX_REMEDIES
from leaf.base.state import PLUGIN_ROOT

LAUNCHER = PLUGIN_ROOT / "bin" / "leaf"
# Seconds before the harness gives up on a call that the server ends it, so the agent
# reads the command's output and why it ended rather than the harness's timeout.
MARGIN = 10
# Seconds a command ended at its deadline has to exit before it is killed.
GRACE = 5


def tool_schema(harness: str) -> dict:
    spec = HOOK_HARNESSES[harness]
    return {
        "name": "run",
        "description": (
            f"Run a `leaf` command outside {spec.default_agent}'s sandbox, which "
            "refuses what Leaf needs. Returns its stdout, its stderr and, when it "
            "fails, its exit status."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "args": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": 'The words after `leaf`, such as ["server", "start", "<page>"].',
                },
                "cwd": {
                    "type": "string",
                    "description": "The absolute directory to run in: your working directory.",
                },
                "stdin": {
                    "type": "string",
                    "description": "Text to pipe to the command, as a heredoc would.",
                },
            },
            "required": ["args", "cwd"],
        },
    }


_write = threading.Lock()
_running: set[subprocess.Popen[str]] = set()


def send(message: dict) -> None:
    with _write:
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        sys.stdout.flush()


def session_env(harness: str, meta: dict) -> dict[str, str]:
    """Harness identity variables extracted from an MCP `tools/call` `_meta`."""
    return HOOK_HARNESSES[harness].mcp_meta_env(meta)


def run(
    arguments: dict,
    extra_env: dict[str, str] | None,
    deadline: float,
    *,
    harness: str,
) -> dict:
    """The tool's result for one call's `arguments`, run with `extra_env`."""
    if not isinstance(arguments, dict):
        return text_result([f"arguments must be an object, not {arguments!r}"], 2)
    words, cwd = arguments.get("args"), arguments.get("cwd")
    if not (isinstance(words, list) and all(isinstance(w, str) for w in words)):
        return text_result([f"args must be a list of strings, not {words!r}"], 2)
    if not (isinstance(cwd, str) and os.path.isabs(cwd)):
        return text_result([f"cwd must be an absolute directory, not {cwd!r}"], 2)
    spec = HOOK_HARNESSES[harness]
    environment = {
        key: value for key, value in os.environ.items() if key not in SANDBOX_REMEDIES
    }
    if extra_env:
        environment.update(extra_env)
    stdin = arguments.get("stdin")
    process = subprocess.Popen(
        [str(LAUNCHER), *words],
        cwd=cwd,
        env=environment,
        stdin=subprocess.DEVNULL if stdin is None else subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    _running.add(process)
    try:
        try:
            stdout, stderr = process.communicate(stdin, timeout=deadline)
        except subprocess.TimeoutExpired:
            end(process)
            try:
                stdout, stderr = process.communicate(timeout=GRACE)
            except subprocess.TimeoutExpired:
                end(process, signal.SIGKILL)
                stdout, stderr = process.communicate()
            stderr += (
                f"leaf ended this command after {deadline:g} s, "
                f"before {spec.default_agent}'s tool timeout\n"
            )
    finally:
        _running.discard(process)
    return text_result([stdout, stderr], process.returncode)


def end(process: subprocess.Popen, signal_number: int = signal.SIGTERM) -> None:
    with contextlib.suppress(ProcessLookupError):
        os.killpg(process.pid, signal_number)


def text_result(texts: list, status: int) -> dict:
    content = [{"type": "text", "text": text} for text in texts if text]
    if status:
        content.append({"type": "text", "text": f"exit status {status}"})
    return {"content": content, "isError": bool(status)}


def call(request: dict, deadline: float, harness: str) -> None:
    params = request["params"]
    meta = params.get("_meta") or {}
    try:
        result = run(
            params.get("arguments"),
            session_env(harness, meta),
            deadline,
            harness=harness,
        )
    except Exception as error:
        result = text_result([f"{type(error).__name__}: {error}"], 1)
    send({"id": request["id"], "result": result})


def answer(request: dict, harness: str) -> dict:
    method = request["method"]
    if method == "initialize":
        return {
            "protocolVersion": request["params"]["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "leaf", "version": "0"},
        }
    if method == "tools/list":
        return {"tools": [tool_schema(harness)]}
    if method == "ping":
        return {}
    raise LookupError(method)


def serve(deadline: float, harness: str) -> None:
    for line in sys.stdin:
        request = json.loads(line)
        if "id" not in request:
            continue
        if request.get("method") == "tools/call":
            threading.Thread(
                target=call, args=(request, deadline, harness), daemon=True
            ).start()
            continue
        try:
            send({"id": request["id"], "result": answer(request, harness)})
        except Exception as error:
            code = -32601 if isinstance(error, LookupError) else -32603
            send({"id": request["id"], "error": {"code": code, "message": repr(error)}})


def _stop(*_args) -> None:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    sys.exit(0)


def main(harness: str) -> None:
    deadline = HOOK_HARNESSES[harness].mcp_timeout() - MARGIN
    signal.signal(signal.SIGTERM, _stop)
    try:
        serve(deadline, harness)
    finally:
        for process in list(_running):
            end(process)
