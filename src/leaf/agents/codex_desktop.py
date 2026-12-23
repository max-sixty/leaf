"""Starts a delivery's turn in a chat the Codex desktop app holds, with no message in the
user's name, through the app's private router at `$CODEX_HOME/ipc/ipc.sock`. Some builds
of the app don't offer the router (`notes/codex-integration.md`), and there the adapter
queues every delivery.

The app runs its chats on an App Server child it speaks to over stdio, so no other
process can connect to that server. `codex app-server proxy` and the local daemon reach
a separate server, which can't start a turn in a chat the app holds. Rejected: running
the app on a server that Leaf can also reach, which works only for an app launched with
`CODEX_APP_SERVER_WS_URL` set (`notes/codex-integration.md`).

Leaf asks the router which client owns the chat, then asks that owner to run the
`turn/start` that every delivery turn takes (`codex.app_server_turn_start_params`). If a
turn is running, the start steers into it and answers with that turn's id. A chat has an
owner from when a window opens it until the app quits. A chat the app only resumed for a
queued message has none. An owner answers within milliseconds, while the router can take
ten seconds to report that there is none, since it waits on any client that doesn't
reply. So `OWNER_TIMEOUT` reads silence as no owner.

The same input must never run twice. A failure to reach the router or find the owner
raises `DesktopUnavailable`, and the adapter queues the delivery instead. So does an
answer in `REFUSALS`, which the app gives before the owner runs the request. Any other
answer, a lost or unreadable one included, may follow a started turn, even the owner's
own `thread-follower-start-turn-timeout`. The adapter then settles the start from the
chat's transcript (`codex_adapter.Offers`).

An app update can change this protocol. Each request names the version that the app's
own table gives its method, and the router answers a version it doesn't know with
`no-client-found`, as it does for a chat with no owner. So if a build has the router,
yet input for a chat that a window shows arrives as queued messages, reread the method
table in the app's `app.asar`, beside `thread-follower-start-turn`.
"""

import json
import socket
import time
import uuid
from collections.abc import Generator
from contextlib import ExitStack, contextmanager

from leaf.agents.app_server import START_TIMEOUT, AppServerRequestRejected
from leaf.agents.codex import start_app_server_delivery
from leaf.base.harnesses.codex import codex_home

OWNER_TIMEOUT = 1
REFUSALS = {"no-client-found", "no-handler-for-request", "request-version-mismatch"}


class DesktopUnavailable(RuntimeError):
    """The app started no turn for the delivery, so the queue may carry it."""


def _text(message: dict, *keys: str) -> str:
    value = message
    for key in keys:
        value = value.get(key) if isinstance(value, dict) else None
    if not isinstance(value, str) or not value:
        raise ValueError(f"the app's router answered without {'.'.join(keys)}")
    return value


class _Router:
    def __init__(self, connection: socket.socket):
        self.connection = connection
        self.stream = connection.makefile("rb")
        self.client = "initializing-client"

    def _read(self) -> dict:
        header = self.stream.read(4)
        if len(header) < 4:
            raise ConnectionError("the app closed its router connection")
        message = json.loads(self.stream.read(int.from_bytes(header, "little")))
        if not isinstance(message, dict):
            raise ValueError(f"the app's router sent a {type(message).__name__} frame")
        return message

    def request(
        self,
        method: str,
        version: int,
        params: dict,
        timeout: float,
        target: str | None = None,
    ) -> dict:
        """Make one request and return its answer, reading past the app's broadcasts and
        the discovery requests that other clients make. Leaving those unanswered delays
        only another client's no-owner answer, while this connection lasts."""
        request_id = str(uuid.uuid4())
        data = json.dumps(
            {
                "type": "request",
                "requestId": request_id,
                "sourceClientId": self.client,
                "version": version,
                "method": method,
                "params": params,
                "targetClientId": target,
                "timeoutMs": round(timeout * 1000),
            }
        ).encode()
        deadline = time.monotonic() + timeout
        self.connection.settimeout(timeout)
        self.connection.sendall(len(data).to_bytes(4, "little") + data)
        while True:
            self.connection.settimeout(max(deadline - time.monotonic(), 0.001))
            message = self._read()
            if (
                message.get("type") == "response"
                and message.get("requestId") == request_id
            ):
                return message

    def owner(self, thread_id: str) -> str:
        """Join as a client and return the client that owns `thread_id`."""
        answer = self.request("initialize", 0, {"clientType": "leaf"}, OWNER_TIMEOUT)
        self.client = _text(answer, "result", "clientId")
        try:
            answer = self.request(
                "thread-owner-discovery",
                1,
                {"hostId": "local", "conversationId": thread_id},
                OWNER_TIMEOUT,
            )
        except TimeoutError as error:
            raise DesktopUnavailable(
                f"the app named no owner of this chat within {OWNER_TIMEOUT} s"
            ) from error
        if answer.get("resultType") != "success":
            raise DesktopUnavailable(
                f"the app named no owner of this chat: {answer.get('error')}"
            )
        return _text(answer, "handledByClientId")

    def start(self, owner: str, thread_id: str, request: dict) -> dict:
        answer = self.request(
            "thread-follower-start-turn",
            2,
            {
                "conversationId": thread_id,
                "turnStart": {"request": request, "context": {}},
            },
            START_TIMEOUT,
            owner,
        )
        if answer.get("resultType") == "success":
            result = answer.get("result")
            started = result.get("result") if isinstance(result, dict) else None
            return started if isinstance(started, dict) else {}
        if answer.get("error") in REFUSALS:
            raise AppServerRequestRejected(answer["error"])
        raise RuntimeError(f"the app answered the start with {answer.get('error')!r}")


@contextmanager
def _router() -> Generator[_Router]:
    with socket.socket(socket.AF_UNIX) as connection:
        connection.settimeout(OWNER_TIMEOUT)
        connection.connect(str(codex_home() / "ipc" / "ipc.sock"))
        router = _Router(connection)
        with router.stream:
            yield router


def start_desktop_delivery(session_id: str, payload: dict) -> str:
    """Start `payload`'s turn in the desktop chat `session_id` and return the turn's id.

    Raise `DesktopUnavailable` where the app can't, leaving the delivery for the queue,
    and `codex.AppServerDeliveryUncertain` where a turn may have started."""
    with ExitStack() as stack:
        try:
            router = stack.enter_context(_router())
            owner = router.owner(session_id)
        except (OSError, ValueError) as error:
            raise DesktopUnavailable(f"the app's router failed: {error!r}") from error
        try:
            admitted = start_app_server_delivery(
                lambda _method, params: router.start(owner, session_id, params),
                session_id,
                payload,
            )
        except AppServerRequestRejected as error:
            raise DesktopUnavailable(f"the app refused the start: {error}") from error
    return admitted["turn"]
