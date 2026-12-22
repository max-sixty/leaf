"""Codex's App Server as Leaf's clients drive it: a connection to a private server
and the handshake it opens with, a request's wait, the connection's buffering, a
private server's lifetime, and the start of a delivery's turn, which adopts the turn
App Server names only against the session epoch it read before asking."""

import json
import os
import signal
import subprocess
import sys
import threading

import psutil
import pytest
from interact_support import STATED_TIMEOUT

from leaf.agents import app_server as app_server_model
from leaf.agents import codex as codex_model
from leaf.agents import codex_dialog as codex_dialog_model
from leaf.base import sessions as sessions_model


def test_a_request_waits_for_its_answer_however_long_it_takes():
    """A full-history resume of a long task takes tens of seconds on a loaded
    machine, so a request sets no bound of its own on its answer."""

    class Slow:
        """Answers later than any bound a reader could set."""

        def send(self, _data):
            pass

        def recv(self, timeout=None):
            if timeout is not None:
                raise TimeoutError
            return json.dumps({"id": 1, "result": {"thread": {"id": "codex-thread"}}})

    answer = app_server_model.app_server_request(Slow(), "thread/resume", 1, {})
    assert answer == {"thread": {"id": "codex-thread"}}


@pytest.mark.parametrize("answer", [None, {}, {"thread": {"status": "active"}}])
def test_a_shared_server_that_answers_badly_says_no_dialog_is_open(
    monkeypatch, app_server, socket_dir, answer
):
    """A Codex task's adapter asks the server Codex's terminals share about a dialog
    between delivering the user's comments, so a server that never answers, or answers
    in a shape Leaf doesn't know, neither holds the adapter nor ends it."""

    def handle(socket):
        for raw in socket:
            request = json.loads(raw)
            if request["method"] == "initialize":
                socket.send(json.dumps({"id": request["id"], "result": {}}))
            elif "id" in request and answer is not None:
                socket.send(json.dumps({"id": request["id"], "result": answer}))

    control = socket_dir / "app-server-control"
    control.mkdir()
    app_server(handle, control / "app-server-control.sock")
    monkeypatch.setenv("CODEX_HOME", str(socket_dir))
    monkeypatch.setattr(codex_dialog_model, "SILENCE_S", 0.2 if answer is None else 5)
    dialog = codex_dialog_model.CodexDialog("codex-thread")
    assert dialog.shown() is False
    dialog.close()


@pytest.mark.parametrize(
    "ending",
    [
        "sys.exit(0)",
        "from pathlib import Path; from leaf.serving.server_lifetime import exit_serving; exit_serving(0, Path('.'), 'disabled')",
    ],
)
def test_a_private_app_server_stops_when_its_process_exits(tmp_path, ending):
    """A page server's title request holds its App Server on a daemon thread, which
    never unwinds when the page server exits, whether by an exit or by ending itself
    at once, as it does when its service ends; the server, in a session of its own,
    would run on with no socket anyone can find."""
    program = tmp_path / "fake-codex"
    pid_file = tmp_path / "server.pid"
    program.write_text(
        f"""#!{sys.executable}
import os, signal, socket, sys
open({str(pid_file)!r}, "w").write(str(os.getpid()))
server = socket.socket(socket.AF_UNIX)
server.bind(sys.argv[3].removeprefix("unix://"))
server.listen()
signal.pause()
"""
    )
    program.chmod(0o755)
    holder = f"""
import sys, threading, time
from leaf.agents.app_server import private_app_server
ready = threading.Event()
def hold():
    with private_app_server({str(program)!r}):
        ready.set()
        time.sleep(600)
threading.Thread(target=hold, daemon=True).start()
assert ready.wait(20)
{ending}
"""
    try:
        subprocess.run(
            [sys.executable, "-c", holder], check=True, timeout=STATED_TIMEOUT
        )
        pid = int(pid_file.read_text())
        assert not psutil.pid_exists(pid)
    finally:
        if pid_file.exists() and psutil.pid_exists(pid := int(pid_file.read_text())):
            os.kill(pid, signal.SIGTERM)


def test_a_connection_opens_on_a_private_socket_with_the_leaf_handshake(
    socket_dir, app_server
):
    """A private App Server listens on a Unix socket only its user can reach
    (`private_app_server`). A connection opens there without offering compression,
    and opens with the exchange every Leaf client makes, which the stand-in holds
    to Codex's schema."""
    received = []
    headers = []
    handshaken = threading.Event()

    def handle(socket):
        headers.append(socket.request.headers)
        initialize = json.loads(socket.recv())
        received.append(initialize)
        socket.send(json.dumps({"id": initialize["id"], "result": {}}))
        received.append(json.loads(socket.recv()))
        handshaken.set()

    endpoint = app_server(handle, socket_dir / "app-server.sock")
    assert endpoint.startswith("unix://")
    with app_server_model.app_server_connect(endpoint) as socket:
        app_server_model.app_server_handshake(socket, 0, "test", "test")
        assert handshaken.wait(STATED_TIMEOUT), "the handshake never reached the server"
    assert [message["method"] for message in received] == ["initialize", "initialized"]
    assert "Sec-WebSocket-Extensions" not in headers[0]


def test_a_backlog_of_notifications_leaves_keepalive_pongs_readable(app_server):
    # The follower folds each notification before receiving the next, so a burst of
    # them waits in the connection's queue. A bounded queue pauses socket reads when
    # it fills, and the pongs behind the burst then go unread until the keepalive
    # closes a connection whose server answered.
    notifications = 64
    sent = threading.Event()

    def handle(socket):
        for raw in socket:
            request = json.loads(raw)
            if request.get("method") != "initialize":
                continue
            socket.send(json.dumps({"id": request["id"], "result": {}}))
            for _ in range(notifications):
                socket.send(
                    json.dumps(
                        {
                            "method": "thread/status/changed",
                            "params": {
                                "threadId": "codex-thread",
                                "status": {"type": "idle"},
                            },
                        }
                    )
                )
            sent.set()

    with app_server_model.app_server_connect(app_server(handle)) as socket:
        app_server_model.app_server_handshake(
            socket, 0, "test", "test", lambda _m: None
        )
        assert sent.wait(STATED_TIMEOUT)
        assert socket.ping().wait(STATED_TIMEOUT / 4)
        received = [json.loads(socket.recv()) for _ in range(notifications)]
    assert {message["method"] for message in received} == {"thread/status/changed"}


def test_provider_start_cannot_reopen_a_completed_named_turn(claimed):
    sessions_model.prompt_turn("s1", "completed")
    sessions_model.close_session_turn("s1", "completed")
    expected = sessions_model.session_record("s1")
    assert sessions_model.start_session_turn("s1", "completed", expected) is None
    assert sessions_model.session_record("s1") == expected


def test_provider_start_accepts_its_own_synchronous_prompt(claimed):
    expected = sessions_model.session_record("s1")
    published = sessions_model.prompt_turn("s1", "returned-turn")
    assert (
        sessions_model.start_session_turn("s1", "returned-turn", expected) == published
    )
    assert sessions_model.session_record("s1") == published
    sessions_model.prompt_turn("s1", "competing-turn")
    competing = sessions_model.session_record("s1")
    assert sessions_model.start_session_turn("s1", "returned-turn", expected) is None
    assert sessions_model.session_record("s1") == competing
    sessions_model.end_session("s1")
    sessions_model.prompt_turn("s1", "returned-turn")
    assert sessions_model.start_session_turn("s1", "returned-turn", expected) is None


def test_a_delivery_start_a_newer_session_epoch_overtakes_is_uncertain(claimed):
    """A delivery's start adopts the turn App Server names against the session
    epoch read just before the request. A new generation that opens a turn of the
    same id while the request is out keeps its record, and the start reports that
    it may have left a turn running rather than claim that turn."""
    payload = {"id": "aaaaaaaaaaaaaaaa", "batches": []}
    winner = []

    def send(method, params, *, overtaken):
        assert (method, params["clientUserMessageId"]) == ("turn/start", payload["id"])
        if overtaken:
            sessions_model.end_session("s1")
            sessions_model.prompt_turn("s1", "same-turn")
            winner.append(sessions_model.session_record("s1"))
        return {"turn": {"id": "same-turn"}}

    admitted = codex_model.start_app_server_delivery(
        lambda method, params: send(method, params, overtaken=False), "s1", payload
    )
    assert admitted["turn"] == "same-turn"
    with pytest.raises(
        codex_model.AppServerDeliveryUncertain, match="newer session epoch"
    ):
        codex_model.start_app_server_delivery(
            lambda method, params: send(method, params, overtaken=True), "s1", payload
        )
    assert sessions_model.session_record("s1") == winner[0]
