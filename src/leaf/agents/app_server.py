"""Leaf's client side of a Codex App Server: a connection to a local server, the
request every client makes on one, the read of a turn to its end, and a private
server this process starts and stops.

Three programs talk to an App Server through this module: the leaf.page website's
container (`worker/leaf_website`), which runs its hosted agent's turns on one; a page
server asking a model for a widget's completion (`inference/codex.py`); and the developer
commands that drive a real Codex task (`leaf_dev`).
"""

import atexit
import json
import os
import subprocess
import tempfile
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import TypedDict
from urllib.parse import urlsplit

from leaf.base.json_block import json_value
from leaf.base.refusals import Refused

START_TIMEOUT = 20


class AppServerRequestRejected(RuntimeError):
    """The App Server definitively rejected a request before executing it."""


def _socket_path(endpoint: str) -> Path | None:
    """The socket a `unix://` endpoint names, or None for a loopback `ws://` one."""
    parsed = urlsplit(endpoint)
    return Path(parsed.path) if parsed.scheme == "unix" else None


# The functional form keeps schema fields out of vulture's variable scan.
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
        # App Server completion items include complete command output. A page read can
        # therefore exceed websockets' 1 MiB message default even though the local
        # protocol and the command both completed normally.
        "max_size": None,
        # A follower folds each notification before receiving the next, so a burst
        # of them can wait here. A bounded queue pauses socket reads once it fills,
        # and the keepalive pongs behind the burst then go unread until the ping
        # timeout closes a connection whose server answered. The App Server is
        # local and trusted, so its backlog is buffered without bound instead.
        "max_queue": None,
    }
    connection = (
        unix_connect(str(socket_path), uri="ws://localhost/rpc", **options)
        if socket_path is not None
        else connect(endpoint, **options)
    )
    # Website delivery transfers this connection to its turn-following thread, so its
    # owner closes it explicitly rather than retaining the context manager here. Enter
    # it before transfer: this is a no-op in websockets 15-16 and the supported direct
    # connection path in 17, without splitting Leaf by dependency version.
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
            raise Refused(detail or "Codex App Server exited before it was ready")
        time.sleep(0.05)
    raise Refused("Codex App Server did not become ready")


@contextmanager
def private_app_server(
    executable: str,
    *,
    env: dict[str, str] | None = None,
    arguments: tuple[str, ...] = (),
    cwd: str | None = None,
    log_path: Path | None = None,
) -> Generator[tuple[str, subprocess.Popen]]:
    """Run one App Server on a Unix socket only this user can reach, and yield its
    endpoint and process until the block ends or this process exits. The server stops
    at either boundary.

    An eval may supply an isolated child environment without mutating this process,
    and a caller `arguments` that follow `app-server` on its command line. The website
    sets its working directory and keeps a log; other callers use a temporary log.

    The server runs in a session of its own and never exits by itself, and a block
    on a daemon thread, as a widget's completion in a page server is, never reaches its
    `finally` when the process exits. So each running server is also stopped at
    exit (`stop_private_app_servers`), on a SIGTERM or SIGHUP in a process that
    turns them into an exit (`leases.release_on_termination`), and as a page server
    ends itself (`server_lifetime.exit_serving`). A SIGKILL leaves one running.
    """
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


_private_app_servers: set[subprocess.Popen] = set()


@atexit.register
def stop_private_app_servers() -> None:
    """Stop every App Server `private_app_server` started in this process."""
    for server in list(_private_app_servers):
        stop_app_server(server)


def app_server_request(
    socket,
    method: str,
    request_id: int,
    params: dict,
    on_notification=None,
    *,
    silence: float | None = None,
) -> dict:
    """Make one request on an App Server connection and return its result.

    A notification read while waiting is not a stray: App Server sends a turn's own
    `turn/started` behind the response that started it, and dropping it would lose
    the binding a caller is watching for. `on_notification` receives each one, in
    arrival order.

    A request waits for its answer however long it takes, as a full-history resume
    of a long task can take tens of seconds. The connection's close ends the wait:
    App Server's exit, or the websocket's keepalive once App Server stops answering
    its pings. So does `silence`, the seconds a caller gives each next message,
    which raises `TimeoutError`.
    """
    socket.send(json.dumps({"method": method, "id": request_id, "params": params}))
    while True:
        message = json.loads(socket.recv(timeout=silence))
        if message.get("id") == request_id and "method" not in message:
            if error := message.get("error"):
                raise AppServerRequestRejected(
                    error.get("message") or json_value(error)
                )
            return message.get("result") or {}
        if on_notification is not None:
            on_notification(message)


def follow_turn(
    socket,
    thread_id: str,
    *,
    turn_id: str | None = None,
    buffered=(),
    deadline: float | None = None,
    silence: float | None = None,
    on_notification=None,
) -> dict:
    """Read one thread's notifications until a turn of it ends, and return that turn.

    The turn is `turn_id`, or without one whichever of the thread's turns ends
    first. Notifications a request read while it waited (`buffered`, as
    `app_server_request` hands them over) come first, in order. Each notification of
    the thread reaches `on_notification`, the turn's completion included.

    `deadline` (`time.monotonic`) bounds the whole wait and `silence` the wait for
    each next notification, and past either this raises `TimeoutError`. A dropped
    connection raises from the socket.
    """
    pending = list(buffered)
    while True:
        if pending:
            message = pending.pop(0)
        else:
            waits = [] if deadline is None else [deadline - time.monotonic()]
            if silence is not None:
                waits.append(silence)
            timeout = min(waits, default=None)
            if timeout is not None and timeout <= 0:
                raise TimeoutError("the Codex turn did not end in time")
            message = json.loads(socket.recv(timeout=timeout))
        params = message.get("params") or {}
        if params.get("threadId") != thread_id:
            continue
        if on_notification is not None:
            on_notification(message)
        if message.get("method") == "turn/completed" and turn_id in (
            None,
            params["turn"]["id"],
        ):
            return params["turn"]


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
        _initialize_params(name, title),
        on_notification,
        silence=silence,
    )
    socket.send(json.dumps({"method": "initialized", "params": {}}))


def _initialize_params(name: str, title: str) -> dict:
    """Name the Leaf client one connection introduces itself as."""
    return {
        "clientInfo": {"name": name, "title": title, "version": "0"},
        "capabilities": {"requestAttestation": False},
    }
