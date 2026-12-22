"""Codex inference provider: ephemeral App Server threads with native JSON Schema
output constraints (`outputSchema`).

A request can't write a file, because its thread is read-only (`_open_thread`). Leaf
turns off each tool Codex has a setting for (`CODEX_CONFIG`), but Codex still offers the
model the ones its model catalog gives it. In codex-cli 0.177.4, Luna gets `exec`, which
runs JavaScript and reaches `apply_patch`, the MCP-resource tools and a clock, and `wait`,
which follows an `exec` call. Every thread also gets the account's configured developer
instructions and the `AGENTS.md` in the user's Codex home, which no App Server setting
leaves out.

Each call site imports the App Server transport (`app_server.py`) itself, since
importing it registers an exit handler, which a process that asks Codex nothing has
no use for.
"""

import shutil
import time
from collections.abc import Callable
from pathlib import Path

from leaf.agents.inference import base
from leaf.base.harness import scrubbed_environment

# Disable tools, plugins, hooks and project instructions. With tools, a title
# request sometimes acted on the quoted message; hooks retitled the user’s
# terminal tab. Luna accepts `none` effort but not `minimal` (codex-cli 0.160); an
# unavailable host model fails the request.
CODEX_MODEL = "gpt-6-luna"
APP_SERVER_EFFORT = "none"
CODEX_CONFIG = {
    "features": {
        feature: False
        for feature in (
            "apps",
            "browser_use",
            "computer_use",
            "goals",
            "image_generation",
            "in_app_browser",
            "memories",
            "multi_agent",
            "plugins",
            "skill_mcp_dependency_install",
            "skill_search",
            "tool_suggest",
            "workspace_dependencies",
            "hooks",
            "shell_tool",
            "sleep_tool",
            "unified_exec",
            "view_image",
        )
    },
    "skills": {"include_instructions": False, "max_context_tokens": 1},
    "web_search": "disabled",
    # Leaves out `request_user_input_async` too.
    "tools": {"experimental_request_user_input": {"enabled": False}},
    "agents": {"enabled": False},
    "project_doc_max_bytes": 0,
    "model_reasoning_effort": APP_SERVER_EFFORT,
}
# A private server acts on these features as it starts, before a thread can turn them
# off: it syncs the user's plugin marketplaces, which is unrelated network and filesystem
# work, and picks the host that runs `exec`. With that host off, each `exec` call fails.
CODEX_SERVER_ARGUMENTS = ("--disable", "plugins", "--disable", "code_mode_host")


def _open_thread(socket, page_dir: Path, instructions: str) -> str:
    """Open the ephemeral thread one request is asked on, on Luna, over a new
    connection to an App Server, run in the page directory, and return its id."""
    from leaf.agents.app_server import app_server_handshake, app_server_request

    app_server_handshake(socket, 0, "leaf-inference", "Leaf inference")
    # A thread starts every MCP server the user configured, its project's included,
    # and an override replacing the table leaves them configured, so each is turned
    # off by name, read from the directory the thread runs in.
    configured = app_server_request(socket, "config/read", 1, {"cwd": str(page_dir)})
    servers = configured["config"].get("mcp_servers") or {}
    thread = app_server_request(
        socket,
        "thread/start",
        2,
        {
            "model": CODEX_MODEL,
            "cwd": str(page_dir),
            "ephemeral": True,
            "approvalPolicy": "never",
            # With no approval to ask for, Codex refuses a patch on a read-only thread
            # before it starts a sandbox, so this holds where Codex can't start one, as
            # in the website's container.
            "sandbox": "read-only",
            "baseInstructions": instructions,
            "config": {
                **CODEX_CONFIG,
                "mcp_servers": {name: {"enabled": False} for name in servers},
            },
        },
    )
    return thread["thread"]["id"]


def _ask(socket, thread_id: str, request: str, schema: dict, deadline: float) -> dict:
    """Ask for structured JSON in one turn on the thread `_open_thread` opened, and
    read the answer by `deadline` (`time.monotonic`)."""
    from leaf.agents.app_server import app_server_request, follow_turn

    # A thread that took longer to open than the request waits asks nothing.
    if time.monotonic() >= deadline:
        raise TimeoutError(f"no structured answer within {base.TIMEOUT} s")
    buffered: list[dict] = []
    started = app_server_request(
        socket,
        "turn/start",
        3,
        {
            "threadId": thread_id,
            "input": [{"type": "text", "text": request}],
            "effort": APP_SERVER_EFFORT,
            "outputSchema": schema,
        },
        buffered.append,
    )
    answer = usage = None

    def hear(message: dict) -> None:
        nonlocal answer, usage
        params = message["params"]
        if message["method"] == "item/completed":
            if params["item"]["type"] == "agentMessage":
                answer = params["item"]["text"]
        elif message["method"] == "thread/tokenUsage/updated":
            usage = params["tokenUsage"]["last"]

    turn = follow_turn(
        socket,
        thread_id,
        turn_id=started["turn"]["id"],
        buffered=buffered,
        deadline=deadline,
        on_notification=hear,
    )
    if turn["status"] != "completed" or answer is None:
        limited = rate_limited(turn.get("error") or {})
        raise (base.RateLimited if limited else RuntimeError)(
            f"the inference turn ended {turn['status']}: {turn.get('error')}"
        )
    return {
        "value": base.answered(answer, schema, "Codex"),
        "usage": {
            "inputTokens": usage and usage["inputTokens"],
            "outputTokens": usage and usage["outputTokens"],
        },
    }


def rate_limited(error: dict) -> bool:
    """Whether Codex's `error` says the model refused a request for its rate limit. Each
    variant of `codexErrorInfo` that has an HTTP status carries it as `httpStatusCode`."""
    info = error.get("codexErrorInfo")
    return isinstance(info, dict) and any(
        variant.get("httpStatusCode") == 429 for variant in info.values()
    )


def app_server_generate(endpoint: str) -> Callable[..., dict]:
    """A structured request as an ephemeral thread on the App Server at
    `endpoint`, run in the page directory."""
    from leaf.agents.app_server import app_server_connect

    def generate(
        request: str,
        page_dir: Path,
        *,
        schema: dict,
        instructions: str,
    ) -> dict:
        started = time.monotonic()
        socket = app_server_connect(endpoint)
        try:
            thread_id = _open_thread(socket, page_dir, instructions)
            reading = _ask(socket, thread_id, request, schema, started + base.TIMEOUT)
        finally:
            socket.close()
        return {
            **reading,
            "model": CODEX_MODEL,
            "durationMs": round((time.monotonic() - started) * 1000),
        }

    return generate


def codex_generate(
    request: str,
    page_dir: Path,
    *,
    schema: dict,
    instructions: str,
) -> dict:
    """Ask Codex on demand; no server remains idle between requests."""
    from leaf.agents.app_server import private_app_server

    started = time.monotonic()
    executable = shutil.which("codex")
    if executable is None:
        raise FileNotFoundError("no `codex` on PATH")
    with private_app_server(
        executable,
        env=scrubbed_environment(),
        arguments=CODEX_SERVER_ARGUMENTS,
    ) as (endpoint, _process):
        reading = app_server_generate(endpoint)(
            request, page_dir, schema=schema, instructions=instructions
        )
    return {**reading, "durationMs": round((time.monotonic() - started) * 1000)}
