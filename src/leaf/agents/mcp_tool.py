"""The MCP server Leaf's Codex plugin declares, whose one tool, `run`, runs a
`leaf` command outside Codex's sandbox.

Codex's sandbox refuses what a `leaf` command needs: writes to the state home,
ports or loopback RPCs, and Chrome for render checks. A plugin's MCP server is
the harness's own child, outside the sandbox, so `.codex-plugin/plugin.json`
declares `bin/leaf mcp`, and a sandboxed refusal names its tool
(`machine.sandbox_remedy`).

Codex starts a plugin's MCP servers with every session, whether or not it calls
them, so every session with Leaf installed pays this process's start and keeps
it running. Routing through `bin/leaf` (`uv run`) costs ~58 MB RSS (~28 MB of
which is the resident `uv` parent) and ~50–110 ms to answer `tools/list`
depending on load, compared to ~19 MB and ~24 ms on Homebrew Python (or ~93 ms
on macOS system Python 3.9) for a standalone stdlib script. The maintainer chose
to route through `bin/leaf`, Leaf's one launcher, over a standalone stdlib script.

The server speaks MCP's stdio transport (one JSON-RPC message per line) directly.
Each call strips all sandbox markers (`machine.SANDBOX_REMEDIES`) and runs
through this install's `bin/leaf` launcher so it runs this tree and picks up
in-place updates.

Each call runs on a thread of its own, so a long command holds up no other. The
server ends a call's process group before Codex's tool timeout so the agent
reads the command's output and why it ended, and ends every call's group as it
exits. Because Codex sends SIGTERM to the server's process group (holding both
`uv` and Python), the SIGTERM handler ignores further SIGTERMs immediately so
`uv`'s forwarded copy cannot interrupt the `finally` cleanup before running
child groups are ended."""

from __future__ import annotations

import contextlib
import json
import os
import signal
import subprocess
import sys
import threading

from leaf.base.machine import SANDBOX_REMEDIES
from leaf.base.output_streams import STDERR_APART
from leaf.base.state import PLUGIN_ROOT, launcher

LAUNCHER = launcher()

# Seconds before Codex gives up on a call that the server ends it, so the agent
# reads the command's output and why it ended rather than Codex's timeout.
MARGIN = 10
# Seconds a command ended at its deadline has to exit before it is killed.
GRACE = 5

TOOL_SCHEMA = {
    "name": "run",
    "description": (
        "Run a `leaf` command outside Codex's sandbox, which refuses what Leaf "
        "needs. Returns its stdout, its stderr and, when it fails, its exit status."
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


def run(
    arguments: dict,
    extra_env: dict[str, str] | None,
    deadline: float,
) -> dict:
    """The tool's result for one call's `arguments`, run with `extra_env`."""
    if not isinstance(arguments, dict):
        return text_result([f"arguments must be an object, not {arguments!r}"], 2)
    words, cwd = arguments.get("args"), arguments.get("cwd")
    if not (isinstance(words, list) and all(isinstance(w, str) for w in words)):
        return text_result([f"args must be a list of strings, not {words!r}"], 2)
    if not (isinstance(cwd, str) and os.path.isabs(cwd)):
        return text_result([f"cwd must be an absolute directory, not {cwd!r}"], 2)
    environment = {
        key: value for key, value in os.environ.items() if key not in SANDBOX_REMEDIES
    }
    # The result holds both streams, so a refusal needs saying on only one of them.
    environment[STDERR_APART] = "0"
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
                "before Codex's tool timeout\n"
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


def call(request: dict, deadline: float) -> None:
    params = request["params"]
    thread = (params.get("_meta") or {}).get("threadId")
    extra_env = {"CODEX_THREAD_ID": str(thread)} if thread else None
    try:
        result = run(params.get("arguments"), extra_env, deadline)
    except Exception as error:
        result = text_result([f"{type(error).__name__}: {error}"], 1)
    send({"id": request["id"], "result": result})


def answer(request: dict) -> dict:
    method = request["method"]
    if method == "initialize":
        return {
            "protocolVersion": request["params"]["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "leaf", "version": "0"},
        }
    if method == "tools/list":
        return {"tools": [TOOL_SCHEMA]}
    if method == "ping":
        return {}
    raise LookupError(method)


def serve(deadline: float) -> None:
    for line in sys.stdin:
        request = json.loads(line)
        if "id" not in request:
            continue
        if request.get("method") == "tools/call":
            threading.Thread(target=call, args=(request, deadline), daemon=True).start()
            continue
        try:
            send({"id": request["id"], "result": answer(request)})
        except Exception as error:
            code = -32601 if isinstance(error, LookupError) else -32603
            send({"id": request["id"], "error": {"code": code, "message": repr(error)}})


def _stop(*_args) -> None:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    sys.exit(0)


def main() -> None:
    manifest = json.loads((PLUGIN_ROOT / ".codex-plugin" / "plugin.json").read_text())
    deadline = float(manifest["mcpServers"]["leaf"]["tool_timeout_sec"]) - MARGIN
    signal.signal(signal.SIGTERM, _stop)
    try:
        serve(deadline)
    finally:
        for process in list(_running):
            end(process)
