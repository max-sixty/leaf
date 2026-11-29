"""The MCP server Leaf's Codex and Antigravity plugins declare, whose one tool, `run`,
runs a `leaf` command outside the harness's sandbox.

Codex and Antigravity sandboxes refuse what a `leaf` command needs: writes to the
state home, ports or loopback RPCs, and Chrome for render checks. A plugin's MCP
server is the harness's own child, outside the sandbox, so `.codex-plugin/plugin.json`
and `mcp_config.json` declare this one, and a sandboxed refusal names its tool
(`machine.sandbox_remedy`).

Both harnesses start a plugin's MCP servers with every session, whether or not it
calls them, so every session with Leaf installed pays this program's start and keeps
it running. It is therefore a standalone stdlib program on the system's Python
(`python3 -I`), speaking MCP's stdio transport (one JSON-RPC message per line) itself:
it answers `tools/list` in ~20 ms and holds ~17 MB. The `leaf` command it runs goes
through this install's launcher, so it runs this tree, and `uv` is paid only by a
call.

Each harness passes the active conversation's id in the call's `_meta`:
- Codex (`--harness codex`, the default): `_meta.threadId` → `CODEX_THREAD_ID`.
- Antigravity (`--harness antigravity`): `_meta["antigravity.google/conversation_id"]`
  → `ANTIGRAVITY_CONVERSATION_ID` (and derives `ANTIGRAVITY_APP_DATA_DIR` from
  `_meta["antigravity.google/artifacts_dir"]` when under `<app_data>/brain/<id>`).

Each call runs on a thread of its own, so a long command holds up no other. The server
ends a call's process group before the harness's tool timeout so the agent reads the
command's output and why it ended, and ends every call's group as it exits."""

from __future__ import annotations

import contextlib
import json
import os
import signal
import subprocess
import sys
import threading
from pathlib import Path

# This isolated script starts before the managed package exists.
ROOT = Path(__file__).resolve().parents[3]
LAUNCHER = ROOT / "bin" / "leaf"
# Seconds before the harness gives up on a call that the server ends it, so the agent
# reads the command's output and why it ended rather than the harness's timeout.
MARGIN = 10
# Default tool timeout for harnesses whose manifest carries no per-server timeout.
DEFAULT_TIMEOUT = 300
# Seconds a command ended at its deadline has to exit before it is killed.
GRACE = 5


def tool_schema(harness: str) -> dict:
    label = "Antigravity" if harness == "antigravity" else "Codex"
    return {
        "name": "run",
        "description": (
            f"Run a `leaf` command outside {label}'s sandbox, which refuses what Leaf "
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
_running: set = set()


def send(message: dict) -> None:
    with _write:
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        sys.stdout.flush()


def session_env(harness: str, meta: dict) -> dict[str, str]:
    """Harness identity variables extracted from an MCP `tools/call` `_meta`."""
    if harness == "antigravity":
        extra: dict[str, str] = {}
        if conv := meta.get("antigravity.google/conversation_id"):
            extra["ANTIGRAVITY_CONVERSATION_ID"] = str(conv)
        if artifacts := meta.get("antigravity.google/artifacts_dir"):
            path = Path(str(artifacts))
            if path.parent.name == "brain":
                extra["ANTIGRAVITY_APP_DATA_DIR"] = str(path.parent.parent)
        return extra
    if thread := meta.get("threadId"):
        return {"CODEX_THREAD_ID": str(thread)}
    return {}


def run(
    arguments: dict,
    extra_env: dict[str, str] | None,
    deadline: float,
    *,
    harness: str = "codex",
) -> dict:
    """The tool's result for one call's `arguments`, run with `extra_env`."""
    words, cwd = arguments["args"], arguments["cwd"]
    if not (isinstance(words, list) and all(isinstance(w, str) for w in words)):
        return text_result([f"args must be a list of strings, not {words!r}"], 2)
    if not os.path.isabs(cwd):
        return text_result([f"cwd must be an absolute directory, not {cwd!r}"], 2)
    environment = dict(os.environ)
    if harness == "antigravity":
        # Commands here run outside Antigravity's terminal sandbox; clear the
        # shell-sandbox marker so an unrelated permission error doesn't advise
        # rerunning inside this same MCP tool.
        environment.pop("ANTIGRAVITY_AGENT", None)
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
    label = "Antigravity" if harness == "antigravity" else "Codex"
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
                f"before {label}'s tool timeout\n"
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
            params["arguments"],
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


def parse_harness(argv: list[str]) -> str:
    if (
        len(argv) >= 2
        and argv[0] == "--harness"
        and argv[1] in ("codex", "antigravity")
    ):
        return argv[1]
    return "codex"


def main(argv: list[str] | None = None) -> None:
    harness = parse_harness(sys.argv[1:] if argv is None else argv)
    if harness == "codex":
        manifest = json.loads((ROOT / ".codex-plugin" / "plugin.json").read_text())
        deadline = manifest["mcpServers"]["leaf"]["tool_timeout_sec"] - MARGIN
    else:
        deadline = DEFAULT_TIMEOUT - MARGIN
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        serve(deadline, harness)
    finally:
        for process in list(_running):
            end(process)


if __name__ == "__main__":
    main()
