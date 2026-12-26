"""The terminal side of a real Codex task, shared by the journey and evals.

App Server owns thread and turn identity. This client hears notifications from
all turns on the thread, including turns started by Leaf's adapter.
"""

import atexit
import itertools
import json
import os
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager
from pathlib import Path
from typing import TypedDict
from urllib.parse import urlsplit

import click

START_TIMEOUT = 20


class AppServerRequestRejected(RuntimeError):
    """The App Server definitively rejected a request before executing it."""


def _socket_path(endpoint: str) -> Path | None:
    parsed = urlsplit(endpoint)
    return Path(parsed.path) if parsed.scheme == "unix" else None


_ConnectionOptions = TypedDict(  # noqa: UP013
    "_ConnectionOptions",
    {
        "open_timeout": float,
        "close_timeout": float,
        "compression": None,
        "max_size": None,
        "max_queue": None,
    },
)


def app_server_connect(endpoint: str, *, open_timeout: float = START_TIMEOUT):
    """Open one connection to a local App Server, by socket or by loopback."""
    from websockets.sync.client import connect, unix_connect

    socket_path = _socket_path(endpoint)
    options: _ConnectionOptions = {
        "open_timeout": open_timeout,
        "close_timeout": 1,
        "compression": None,
        "max_size": None,
        "max_queue": None,
    }
    connection = (
        unix_connect(str(socket_path), uri="ws://localhost/rpc", **options)
        if socket_path is not None
        else connect(endpoint, **options)
    )
    return connection.__enter__()


def stop_app_server(process: subprocess.Popen) -> None:
    """Stop an App Server this process spawned, killing one that will not exit."""
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def _wait_for_app_server(path: Path, process: subprocess.Popen, log) -> None:
    deadline = time.monotonic() + START_TIMEOUT
    while time.monotonic() < deadline:
        if path.exists():
            return
        if process.poll() is not None:
            log.seek(0)
            detail = log.read().decode(errors="replace").strip()
            raise RuntimeError(detail or "Codex App Server exited before it was ready")
        time.sleep(0.05)
    raise RuntimeError("Codex App Server did not become ready")


_private_app_servers: set[subprocess.Popen] = set()


@atexit.register
def stop_private_app_servers() -> None:
    """Stop every App Server `private_app_server` started in this process."""
    for server in list(_private_app_servers):
        stop_app_server(server)


@contextmanager
def private_app_server(
    executable: str,
    *,
    env: dict[str, str] | None = None,
    arguments: tuple[str, ...] = (),
    cwd: str | None = None,
    log_path: Path | None = None,
) -> Generator[tuple[str, subprocess.Popen]]:
    """Run one App Server on a Unix socket only this user can reach."""
    if log_path is not None:
        log_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="leaf-codex-", dir="/tmp") as directory:
        path = Path(directory) / "app-server.sock"
        endpoint = f"unix://{path}"
        with log_path.open("a+b") if log_path else tempfile.TemporaryFile() as log:
            server = subprocess.Popen(
                [executable, "app-server", "--listen", endpoint, *arguments],
                env=os.environ if env is None else env,
                cwd=cwd,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            _private_app_servers.add(server)
            try:
                _wait_for_app_server(path, server, log)
                yield endpoint, server
            finally:
                stop_app_server(server)
                _private_app_servers.discard(server)


def app_server_request(
    socket,
    method: str,
    request_id: int,
    params: dict,
    on_notification=None,
    *,
    silence: float | None = None,
) -> dict:
    """Make one request on an App Server connection and return its result."""
    socket.send(json.dumps({"method": method, "id": request_id, "params": params}))
    while True:
        message = json.loads(socket.recv(timeout=silence))
        if message.get("id") == request_id and "method" not in message:
            if error := message.get("error"):
                raise AppServerRequestRejected(
                    error.get("message") or json.dumps(error)
                )
            return message.get("result") or {}
        if on_notification is not None:
            on_notification(message)


def app_server_handshake(
    socket,
    request_id: int,
    name: str,
    title: str,
    on_notification=None,
    *,
    silence: float | None = None,
) -> None:
    """Complete the exchange every Leaf App Server connection opens with."""
    app_server_request(
        socket,
        "initialize",
        request_id,
        {
            "clientInfo": {"name": name, "title": title, "version": "0"},
            "capabilities": {"requestAttestation": False},
        },
        on_notification,
        silence=silence,
    )
    socket.send(json.dumps({"method": "initialized", "params": {}}))


class Task:
    """The task's terminal: one App Server connection that opens the task, types the
    user's turns, and hears every turn the task runs, Leaf's included, since every
    client of a thread receives what it says. Final-answer identities are retained
    separately from turn completion: the journey checks delivery before the answer,
    while evals also wait for the turn to complete."""

    def __init__(
        self, endpoint: str, on_message: Callable[[dict], None] | None = None
    ) -> None:
        self.on_message = on_message
        self.socket = app_server_connect(endpoint)
        self.ids = itertools.count()
        self.thread = ""
        self.started: list[str] = []
        self.running: set[str] = set()
        self.final_answers: set[str] = set()
        self.commands: list[str] = []
        self.hooks: list[dict] = []
        self.running_commands: dict[str, str] = {}
        self.on_final: Callable[[str], None] | None = None
        app_server_handshake(
            self.socket, next(self.ids), "leaf_dev", "leaf-dev", self._hear
        )

    def owns(self, message: dict) -> bool:
        """Whether a notification belongs to this thread or is server-wide."""
        params = message.get("params") or {}
        source = params.get("threadId") or params.get("run", {}).get("threadId")
        return not self.thread or not source or source == self.thread

    def _hear(self, message: dict) -> None:
        if self.on_message is not None:
            self.on_message(message)
        method, params = message.get("method"), message.get("params") or {}
        if not self.owns(message):
            return
        if method in {"hook/started", "hook/completed"}:
            self.hooks.append(message)
        if method == "turn/started":
            self.started.append(params["turn"]["id"])
            self.running.add(params["turn"]["id"])
        elif method == "turn/completed":
            self.running.discard(params["turn"]["id"])
        elif method in {"item/started", "item/completed"}:
            item = params["item"]
            if item["type"] == "commandExecution":
                if method == "item/started":
                    self.running_commands[item["id"]] = item["command"]
                else:
                    self.running_commands.pop(item["id"], None)
                    self.commands.append(item["command"])
            elif (
                method == "item/completed"
                and item["type"] == "agentMessage"
                and item.get("phase") == "final_answer"
            ):
                self.final_answers.add(params["turnId"])
                if self.on_final is not None:
                    self.on_final(params["turnId"])

    def request(self, method: str, params: dict) -> dict:
        return app_server_request(
            self.socket, method, next(self.ids), params, self._hear
        )

    def receive(self, seconds: float) -> None:
        """Hear at most one notification, preserving the driver's chance to act."""
        try:
            raw = self.socket.recv(timeout=seconds)
        except TimeoutError:
            return
        self._hear(json.loads(raw))

    def listen(self, seconds: float) -> None:
        """Hear whatever the task says for `seconds`."""
        deadline = time.monotonic() + seconds
        while (left := deadline - time.monotonic()) > 0:
            self.receive(left)

    def say(self, text: str, output_schema: dict | None = None) -> str:
        """Type one user turn and return its id. `output_schema` holds the turn's
        final answer to that JSON Schema."""
        params = {"threadId": self.thread, "input": [{"type": "text", "text": text}]}
        if output_schema is not None:
            params["outputSchema"] = output_schema
        started = self.request("turn/start", params)
        return started["turn"]["id"]


def trust_plugin_hooks(task: Task, cwd: Path) -> None:
    """Trust the installed Leaf plugin's hooks, which Codex otherwise lists and
    never runs. Installation belongs to `sandbox.install_codex_plugin`."""
    hooks = [
        hook
        for hook in task.request("hooks/list", {"cwds": [str(cwd)]})["data"][0]["hooks"]
        if hook["pluginId"] == "leaf@leaf"
    ]
    if not hooks:
        raise click.ClickException("Codex lists no hooks for the installed Leaf plugin")
    task.request(
        "config/batchWrite",
        {
            "edits": [
                {
                    "keyPath": "hooks.state",
                    "mergeStrategy": "upsert",
                    "value": {
                        hook["key"]: {"trusted_hash": hook["currentHash"]}
                        for hook in hooks
                    },
                }
            ],
            "reloadUserConfig": True,
        },
    )


def queue_to_server(root: Path, executable: str) -> str:
    """A `codex` under `root` that runs the real `executable`, sending `codex queue`
    to the first App Server it starts, as the desktop app's chats take their queue,
    and return its path, for the task to find first on its PATH.

    The caller starts the task's server through the wrapper before anything else
    does, so the first server is the task's; a later one, such as the server that
    infers a thread's title, leaves the route alone. The server's endpoint is kept
    in a file beside the wrapper rather than in the environment, since Codex starts
    a plugin's MCP server, through which a sandboxed task runs `leaf`, with only the
    variables the plugin names. A session resumed under the same `root` writes the
    wrapper again and routes to its own server."""
    directory = root / "bin"
    directory.mkdir(exist_ok=True)
    wrapper = directory / "codex"
    endpoint = directory / "endpoint"
    endpoint.unlink(missing_ok=True)
    wrapper.write_text(
        f"#!{sys.executable}\n"
        "import os, sys\n"
        "from pathlib import Path\n"
        "arguments = sys.argv[1:]\n"
        f"endpoint = Path({str(endpoint)!r})\n"
        "if arguments[0] == 'app-server' and not endpoint.exists():\n"
        "    endpoint.write_text(arguments[arguments.index('--listen') + 1])\n"
        "elif arguments[0] == 'queue':\n"
        "    arguments += ['--remote', endpoint.read_text()]\n"
        f"os.execv({executable!r}, [{executable!r}, *arguments])\n"
    )
    wrapper.chmod(0o700)
    return str(wrapper)
