"""How the follower tracks a running hosted turn: its stream and records, stopping it,
and releasing the page's claim and status however the turn ends."""

import json
import os
import threading
from contextlib import ExitStack

import pytest
from interact_support import (
    STATED_TIMEOUT,
    activity_reading,
    handed_over,
    owed_answers,
    page_state,
)
from interact_support import append_carried_log_record as append_event

from leaf.agents.app_server import AppServerRequestRejected
from leaf.agents.delivery import answer_addresses, inline_context
from leaf.agents.thread import post_answer, post_reply
from leaf.base.event_reader import read_events
from leaf.base.sessions import session_record
from leaf.records import revisioning
from leaf.records.event_contracts import hand_over
from leaf_website import server as website_server
from process.website_server import (
    accept_in_turn,
    answer_as_the_agent,
    hosted_follower,
)


def test_a_turn_that_will_not_stop_leaves_the_thread_rather_than_the_user(
    page_dir, monkeypatch
):
    """A dispatch holds the user's request open, so it does not wait forever.

    The turn being stopped belongs to a container that is already gone. If App
    Server does not report it ended, this start raises, the Worker fails the
    message as one the agent could not be started for, and the thread is left to
    whichever container start meets it next.
    """
    append_event(page_dir, {"kind": "comment", "author": "user", "text": "hello"})
    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(website_server, "TURN_ABORT_WAIT", 0.0)
    sent = []

    class Socket:
        def recv(self, timeout):
            raise TimeoutError

    def send(socket, method, params, pending=None):
        sent.append(method)
        return {}

    monkeypatch.setattr(harness, "_send", send)

    with pytest.raises(RuntimeError, match="did not stop"):
        harness._end_unfollowed_turn(Socket(), "hosted-thread", [], "user-event")

    assert sent == ["turn/interrupt"]


def test_an_interrupt_refused_by_an_idle_thread_is_recorded_not_raised(
    page_dir, monkeypatch, capsys
):
    """Losing the race to a turn's own ending is not a fault.

    The follower interrupts whatever its turn may still be doing, and App Server
    refuses when that turn has already finished. Raising there would replace the
    ending the follower is in the middle of accounting for with this one.
    """
    harness = website_server.WebsiteCodexHarness("codex")

    class Socket:
        closed = False

        def close(self):
            self.closed = True

    socket = Socket()
    monkeypatch.setattr(website_server, "app_server_connect", lambda _endpoint: socket)
    monkeypatch.setattr(
        website_server, "app_server_handshake", lambda *args, **kwargs: None
    )
    monkeypatch.setattr(
        harness,
        "_send",
        lambda *args, **kwargs: (_ for _ in ()).throw(
            AppServerRequestRejected("no active turn to interrupt")
        ),
    )

    harness._interrupt("hosted-thread", "app-server-turn", eventId="user-event")

    [record] = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert record["event"] == "turn_interrupt_failed"
    assert record["detail"] == "no active turn to interrupt"
    assert record["turnId"] == "app-server-turn"
    assert socket.closed


def test_a_turn_whose_stream_drops_is_stopped_and_its_move_given_a_failure_answer(
    page_dir, monkeypatch
):
    """A follower that stops ends its turn and answers for it.

    The connection is the only thing Leaf loses; the provider turn goes on
    running, answering into nobody, and its pickup of this move stops every other
    writer from failing it. So the follower that took the move is the one that
    has to close both: `turn/interrupt` for the turn, and the failure answer that tells
    the user to send again — which the move's own pickup would otherwise refuse,
    leaving the page showing a message picked up by a turn that is gone.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(
        harness, "_send", lambda *a, **k: {"turn": {"id": "app-server-turn"}}
    )

    class LostSocket:
        def recv(self, timeout):
            raise OSError("connection lost")

        def close(self):
            pass

    follow = harness._start_turn(
        LostSocket(),
        page_dir,
        "hosted-thread",
        type("Process", (), {"pid": os.getpid()})(),
    )
    interrupts = []
    monkeypatch.setattr(
        harness,
        "_interrupt",
        lambda thread_id, turn_id, **fields: interrupts.append((thread_id, turn_id)),
    )
    harness._hold_waiter(page_dir, "hosted-thread")
    follow.follow()
    events = read_events(page_dir)
    activity = activity_reading(page_dir)

    assert interrupts == [("hosted-thread", "app-server-turn")]
    [reply] = [event for event in events if event["kind"] == "reply"]
    assert (reply["responds"], reply["failure"]) == (comment["id"], "turn_failed")
    assert reply["text"] == website_server.FAILURE_ANSWERS["turn_failed"]
    claim_record = website_server.page_claim(page_dir)
    assert claim_record is not None
    assert claim_record["turn_closed"] is not None
    assert activity["state"] != "running"
    assert activity["answers"] == []


def test_closing_the_harness_waits_for_each_turn_to_fail_its_move(
    page_dir, monkeypatch
):
    """A container stops in the middle of a turn, as a deploy stops one. Stopping App
    Server drops the turn's connection, and its follower then fails the move. The
    server's stop publishes the page once the harness has closed (`close_on_signal`),
    so `close` returns only once the failure answer is on the page."""
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(
        harness, "_send", lambda *a, **k: {"turn": {"id": "app-server-turn"}}
    )
    monkeypatch.setattr(harness, "_interrupt", lambda *a, **k: None)
    stopped = threading.Event()
    harness.server_resources.callback(stopped.set)

    class AppServerConnection:
        def recv(self, timeout):
            stopped.wait()
            raise OSError("connection lost")

        def close(self):
            pass

    turn = harness._start_turn(
        AppServerConnection(),
        page_dir,
        "hosted-thread",
        type("Process", (), {"pid": os.getpid()})(),
    )
    harness._hold_waiter(page_dir, "hosted-thread")
    with harness.lock:  # as `attach` holds it
        harness._follow(turn, ExitStack())
    harness.close()

    [reply] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert (reply["responds"], reply["failure"]) == (comment["id"], "turn_failed")


def test_notifications_before_start_response_reach_the_turn_follower(
    page_dir, monkeypatch
):
    # A real delivery, because the follower reads it back by id when it accounts for
    # the turn, and a made-up id is refused there rather than at the send.
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    payload = prepared.payload
    messages = iter(
        [
            json.dumps({"id": 0, "result": {}}),
            json.dumps({"id": 1, "result": {"thread": {"id": "hosted-thread"}}}),
            json.dumps(
                {
                    "method": "item/started",
                    "params": {
                        "threadId": "hosted-thread",
                        "turnId": "initial-turn",
                        "startedAtMs": 900,
                        "item": {
                            "id": "delivery",
                            "type": "functionCallOutput",
                            "name": "leaf_delivery",
                            "output": inline_context(payload),
                        },
                    },
                }
            ),
            json.dumps(
                {
                    "method": "turn/completed",
                    "params": {
                        "threadId": "hosted-thread",
                        "turn": {
                            "id": "initial-turn",
                            "status": "completed",
                            "items": [],
                        },
                    },
                }
            ),
            json.dumps({"id": 2, "result": {"turn": {"id": "initial-turn"}}}),
        ]
    )

    class Socket:
        closed = False

        def send(self, message):
            pass

        def recv(self, timeout=None):
            return next(messages)

        def close(self):
            self.closed = True

    socket = Socket()
    monkeypatch.setattr(website_server, "app_server_connect", lambda endpoint: socket)
    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(harness, "_hold_waiter", lambda *args: None)
    monkeypatch.setattr(
        website_server, "prepare_codex_delivery", lambda *args: prepared
    )
    monkeypatch.setattr(
        website_server,
        "record_taken",
        lambda *args: [page_dir],
    )
    monkeypatch.setattr(
        website_server, "next_unaccepted_agent_event", lambda *args, **kwargs: None
    )
    finished = []
    completed = threading.Event()

    def finish(*args, expected):
        finished.append(args)
        completed.set()

    monkeypatch.setattr(harness, "_finish_turn", finish)

    assert (
        harness._start_thread(
            page_dir,
            type("Process", (), {"pid": os.getpid()})(),
            comment["id"],
        )
        == "hosted-thread"
    )

    assert completed.wait(timeout=STATED_TIMEOUT), "the hosted turn never completed"
    assert finished == [
        (
            page_dir,
            "hosted-thread",
            {"id": "initial-turn", "status": "completed", "items": []},
        )
    ]
    assert socket.closed


def test_the_website_harness_keeps_its_claim_listening_through_the_agent_turn(
    page_dir, monkeypatch
):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(
        harness,
        "_send",
        lambda *args: {"turn": {"id": "app-server-turn"}},
    )

    try:
        follow = harness._start_turn(
            "socket",
            page_dir,
            "hosted-thread",
            type("Process", (), {"pid": os.getpid()})(),
        )
        # The reading is the turn's, so it starts when the follower opens the turn
        # rather than when the request that made it went out.
        follow.begin()
        state = page_state(page_dir)

        assert state["listening"] is True
        assert state["activity"]["state"] == "running"
        assert owed_answers(page_dir)[0]["input"] == comment["id"]
    finally:
        harness.close()

    assert page_state(page_dir)["listening"] is False


def test_the_follower_records_each_item_of_its_turn_without_its_content(
    page_dir, monkeypatch, capsys
):
    """An operator follows a turn through its records, which carry no content.

    Each item the turn starts and completes is recorded with its type, timing and
    outcome, and the turn's ending with how it ended. The agent answers with
    `leaf thread reply` before its turn completes, so the turn owes no failure answer.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    command = {
        "id": "command-1",
        "type": "commandExecution",
        "command": "leaf page check .",
        "commandActions": [],
        "cwd": "/work",
    }
    terminal = {"id": "initial-turn", "status": "completed", "items": []}

    def notifications():
        yield {
            "method": "item/started",
            "params": {
                "threadId": "hosted-thread",
                "turnId": "initial-turn",
                "startedAtMs": 1_000,
                "item": {**command, "status": "inProgress"},
            },
        }
        yield {
            "method": "item/completed",
            "params": {
                "threadId": "hosted-thread",
                "turnId": "initial-turn",
                "completedAtMs": 1_080,
                "item": {**command, "status": "completed", "exitCode": 0},
            },
        }
        yield {
            "method": "hook/completed",
            "params": {
                "threadId": "hosted-thread",
                "turnId": "initial-turn",
                "run": {
                    "eventName": "postToolUse",
                    "status": "completed",
                    "durationMs": 412,
                },
            },
        }
        answer_as_the_agent(prepared.payload["id"], "Deployment verified.")
        yield {
            "method": "turn/completed",
            "params": {"threadId": "hosted-thread", "turn": terminal},
        }

    messages = notifications()

    class Socket:
        closed = False

        def recv(self, timeout):
            return json.dumps(next(messages))

        def close(self):
            self.closed = True

    socket = Socket()
    harness = website_server.WebsiteCodexHarness("codex")
    finished = []
    monkeypatch.setattr(
        harness, "_finish_turn", lambda *args, expected: finished.append(args)
    )
    hosted_follower(
        harness, page_dir, prepared, socket, turn_id="initial-turn"
    ).follow()

    logs = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert [record["event"] for record in logs] == [
        "turn_following_started",
        "turn_delivery_bound",
        "turn_first_notification",
        "turn_item_started",
        "turn_item_completed",
        "turn_hook_completed",
        "turn_stream_completed",
    ]
    assert logs[3] == {
        "component": "leaf-agent",
        "event": "turn_item_started",
        "eventId": comment["id"],
        "turnId": "initial-turn",
        "itemId": "command-1",
        "itemType": "commandExecution",
        "itemAtMs": 1_000,
    }
    assert logs[4]["durationMs"] == 80
    assert logs[4]["status"] == "completed"
    assert logs[4]["exitCode"] == 0
    assert {key: logs[5][key] for key in ("hookEvent", "status", "durationMs")} == {
        "hookEvent": "postToolUse",
        "status": "completed",
        "durationMs": 412,
    }
    assert logs[6]["status"] == "completed"
    assert not any("leaf page check" in json.dumps(record) for record in logs)
    [reply] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert (reply["responds"], reply["text"]) == (comment["id"], "Deployment verified.")
    assert "failure" not in reply
    assert finished == [(page_dir, "hosted-thread", terminal)]
    assert socket.closed


def test_a_rate_limit_that_holds_a_turn_up_is_said_until_the_agent_speaks(page_dir):
    """The first refusal says it on each comment the turn still owes, and later ones
    leave that line standing. Once the agent's own line has replaced it, the next refusal
    says it again. A refusal that ends the turn, or another fault Codex retries, says
    nothing."""
    _, waiting = [
        append_event(page_dir, {"kind": "comment", "author": "user", "text": text})
        for text in ("edit the page", "and the title")
    ]
    prepared = website_server.prepare_codex_delivery(
        page_dir, website_server.website_harness("hosted-thread", os.getpid())
    )
    turn = hosted_follower(
        website_server.WebsiteCodexHarness("codex"), page_dir, prepared
    )
    turn.begin()
    [first, _] = answer_addresses(prepared.payload)
    post_answer(first["ref"], "Edited.")

    def refused(status=429, retried=True):
        info = {"responseStreamDisconnected": {"httpStatusCode": status}}
        error = {"message": "Reconnecting... 1/30", "codexErrorInfo": info}
        return {"method": "error", "params": {"willRetry": retried, "error": error}}

    message = {"id": "item-1", "type": "agentMessage", "phase": "commentary"}
    spoken = {
        "method": "item/completed",
        "params": {
            "completedAtMs": 1_000,
            "item": message | {"text": "I'll shorten it."},
        },
    }

    def said_after(*messages):
        before = len(read_events(page_dir))
        for message in messages:
            turn.observe(message)
        return [(e["parent"], e["text"]) for e in read_events(page_dir)[before:]]

    line = (waiting["id"], website_server.CROWDED)
    assert said_after(refused(status=None), refused(status=503)) == []
    assert said_after(refused(retried=False)) == []
    assert said_after(refused()) == [line]
    assert said_after(refused()) == []
    assert said_after(spoken) == [(waiting["id"], "I'll shorten it.")]
    assert said_after(refused(), refused()) == [line]


def test_a_stream_that_goes_silent_ends_its_turn_like_a_dropped_one(
    page_dir, monkeypatch
):
    """Silence past the bound ends the turn, because nothing else can end it.

    The subscription that has gone quiet is the one that would carry the turn's
    completion, so waiting longer only holds the user on a page that says the
    agent is working. The turn is stopped, its Leaf turn closes, and the user is
    told no answer is coming.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    monkeypatch.setattr(website_server, "STREAM_SILENCE", 0.0)

    class Socket:
        def __init__(self):
            self.closed = False

        def recv(self, timeout):
            raise TimeoutError

        def close(self):
            self.closed = True

    silent = Socket()
    harness = website_server.WebsiteCodexHarness("codex")
    interrupts = []
    monkeypatch.setattr(
        harness,
        "_interrupt",
        lambda thread_id, turn_id, **fields: interrupts.append((thread_id, turn_id)),
    )
    # Without the lease this page is not listening, and a page that is not
    # listening reads `away` whatever its turn holds — which would pass the
    # activity assertion below on a follower that left its turn open.
    harness._hold_waiter(page_dir, "hosted-thread")

    hosted_follower(harness, page_dir, prepared, silent).follow()

    events = read_events(page_dir)
    [reply] = [event for event in events if event["kind"] == "reply"]
    assert (reply["responds"], reply["failure"]) == (comment["id"], "turn_failed")
    assert interrupts == [("hosted-thread", "app-server-turn")]
    claim_record_2 = website_server.page_claim(page_dir)
    assert claim_record_2 is not None
    assert claim_record_2["turn_closed"] is not None
    assert activity_reading(page_dir)["state"] != "running"
    assert silent.closed


def test_a_follower_fault_of_any_shape_still_releases_its_website_turn(
    page_dir, monkeypatch, capsys
):
    """The follower owes its turn an outcome for every fault, not a listed few.

    A fault the stream handler does not name would otherwise leave the claim's turn
    open, which is a page that reads working for as long as the container lives and
    never reaches a failure answer. Catching it takes the traceback the excepthook would
    print, so the turn's own record has to name the fault.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )

    class Socket:
        closed = False

        def recv(self, timeout):
            raise KeyError("params")

        def close(self):
            self.closed = True

    socket = Socket()
    harness = website_server.WebsiteCodexHarness("codex")
    interrupts = []
    monkeypatch.setattr(
        harness,
        "_interrupt",
        lambda thread_id, turn_id, **fields: interrupts.append((thread_id, turn_id)),
    )
    hosted_follower(harness, page_dir, prepared, socket).follow()

    events = read_events(page_dir)
    [reply] = [event for event in events if event["kind"] == "reply"]
    assert (reply["responds"], reply["failure"]) == (comment["id"], "turn_failed")
    assert interrupts == [("hosted-thread", "app-server-turn")]
    claim_record_3 = website_server.page_claim(page_dir)
    assert claim_record_3 is not None
    assert claim_record_3["turn_closed"] is not None
    activity = activity_reading(page_dir)
    assert activity["state"] != "running"
    assert activity["answers"] == []
    assert socket.closed
    logs = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    [completed] = [
        record for record in logs if record["event"] == "turn_stream_completed"
    ]
    assert (completed["status"], completed["error"]) == ("failed", "KeyError")


def test_an_invalid_source_still_releases_a_finished_website_turn(page_dir):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    accept_in_turn(prepared, "hosted-thread")
    (page_dir / "index.html").write_text("<main>unfinished")

    with pytest.raises(ValueError):
        website_server.WebsiteCodexHarness("codex")._finish_turn(
            page_dir,
            "hosted-thread",
            {"id": "app-server-turn", "status": "completed", "error": None},
            expected=session_record("hosted-thread"),
        )

    claim = website_server.page_claim(page_dir)
    assert claim is not None
    assert claim["turn"] == "app-server-turn"
    assert claim["turn_closed"] is not None
    assert handed_over(page_dir).get("ts") is not None
    assert [answer["input"] for answer in owed_answers(page_dir)] == [comment["id"]]


def test_a_turn_that_leaves_its_page_unopenable_still_closes_and_fails_its_move(
    page_dir,
):
    """The page stops saying the agent is working, however the turn left it.

    Closing the turn re-reads the page's source, which the turn's own work may have
    left unopenable, and that refusal is the ending's own fault to raise. The turn
    has ended either way: until its Leaf turn closes the page tells its user the
    agent is working, with nothing but the claim's grace to correct it — and the
    move it was carrying goes without the failure answer that says no answer is coming.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    harness = website_server.WebsiteCodexHarness("codex")
    turn = hosted_follower(harness, page_dir, prepared)
    turn.begin()
    (page_dir / "index.html").write_text("<main>unfinished")

    with pytest.raises(ValueError):
        turn.commit({"id": "app-server-turn", "status": "completed", "items": []})

    claim_record_4 = website_server.page_claim(page_dir)
    assert claim_record_4 is not None
    assert claim_record_4["turn_closed"] is not None
    [answer] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert (answer["responds"], answer["failure"]) == (comment["id"], "turn_failed")


def test_a_finished_website_turn_does_not_overwrite_an_agent_reply(page_dir):
    revisioning.activate_source(page_dir)
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    accept_in_turn(prepared, "hosted-thread")
    post_reply(
        page_dir,
        {"parent": comment["id"], "responds": comment["id"]},
        "Done.",
        identity={"agent": "Agent", "session": "leaf-website-agent"},
    )
    with website_server.PageTransaction(page_dir) as page:
        hand_over(page)
    before = read_events(page_dir)

    website_server.WebsiteCodexHarness("codex")._finish_turn(
        page_dir,
        "hosted-thread",
        {"id": "app-server-turn", "status": "completed", "error": None},
        expected=session_record("hosted-thread"),
    )

    # The ending writes a handover and nothing else.
    after = read_events(page_dir)
    assert after[: len(before)] == before
    assert [event["kind"] for event in after[len(before) :]] == ["handover"]


def test_an_old_website_completion_does_not_close_the_new_leaf_turn(page_dir):
    first = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "first"},
    )
    harness = website_server.website_harness("hosted-thread", os.getpid())
    prepared = website_server.prepare_codex_delivery(page_dir, harness)
    accept_in_turn(prepared, "hosted-thread", "old-app-turn")
    website_server.close_session_turn("hosted-thread")
    second = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "second"},
    )
    prepared = website_server.prepare_codex_delivery(page_dir, harness)
    accept_in_turn(prepared, "hosted-thread", "new-app-turn")

    website_server.WebsiteCodexHarness("codex")._finish_turn(
        page_dir,
        "hosted-thread",
        {"id": "old-app-turn", "status": "failed", "error": None},
        expected=session_record("hosted-thread"),
    )

    claim = website_server.page_claim(page_dir)
    assert claim is not None
    assert claim["turn"] == "new-app-turn"
    assert claim["turn_closed"] is None
    replies = {
        event["parent"]: event["text"]
        for event in read_events(page_dir)
        if event["kind"] == "reply"
    }
    assert replies == {}
    assert [item["input"] for item in owed_answers(page_dir)] == [
        first["id"],
        second["id"],
    ]


def test_hosted_completion_cannot_borrow_a_reused_session_generation(page_dir):
    from leaf.base.sessions import end_session, prompt_turn

    append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "An old request"}
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir, website_server.website_harness("hosted-thread", os.getpid())
    )
    harness = website_server.WebsiteCodexHarness("codex")
    old = hosted_follower(harness, page_dir, prepared, turn_id="same-turn")
    end_session("hosted-thread")
    prompt_turn("hosted-thread", "same-turn")
    with website_server.PageTransaction(page_dir) as page:
        page.take_claim(website_server.website_harness("hosted-thread", os.getpid()))
        hand_over(page)
    winner = session_record("hosted-thread")
    status = handed_over(page_dir)
    old.commit({"id": "same-turn", "status": "completed", "items": []})
    assert session_record("hosted-thread") == winner
    assert handed_over(page_dir) == status
