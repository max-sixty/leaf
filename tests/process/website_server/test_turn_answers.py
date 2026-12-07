"""What a finished hosted turn leaves on the page: the agent's own answers, and a
receipt for each move it left unanswered."""

import json
import os
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from interact_support import (
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
    activity_reading,
    append_command,
    owed_answers,
    page_state,
    publish,
    running_http_server,
)
from interact_support import append_carried_log_record as append_event

from leaf.agents import codex as codex_model
from leaf.agents.codex import confirm_codex_pointer, delivery_owed_updates
from leaf.agents.delivery import current_responses, read_delivery
from leaf.base.json_block import read_json_block
from leaf.base.sessions import session_record
from leaf.commands import hooks as hooks_model
from leaf.log.event_log import read_events
from leaf.pages.hosting import LeafHTTPServer
from leaf.records.event_contracts import set_status
from leaf.records.transaction import PageTransaction
from leaf_website import server as website_server
from process.website_server import (
    accept_in_turn,
    answer_as_the_agent,
    get,
    hosted_follower,
    post,
    write_manifest,
)


def test_a_turn_that_completes_without_an_answer_is_still_receipted(
    page_dir, monkeypatch
):
    """A turn can end well and still leave the user with nothing.

    App Server reports a turn completed whether or not the agent answered, so the
    move it was given can outlive it settled by nobody. The follower that took
    it is the only writer the pickup leaves, and it reads the same question at
    every ending: is this move still owed a reply.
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
            return json.dumps(
                {
                    "method": "turn/completed",
                    "params": {
                        "threadId": "hosted-thread",
                        "turn": {
                            "id": "app-server-turn",
                            "status": "completed",
                            "items": [],
                        },
                    },
                }
            )

        def close(self):
            self.closed = True

    harness = website_server.WebsiteCodexHarness("codex")
    interrupts = []
    monkeypatch.setattr(
        harness,
        "_interrupt",
        lambda *args, **kwargs: interrupts.append(args),
    )
    hosted_follower(harness, page_dir, prepared, Socket()).follow()

    events = read_events(page_dir)
    [reply] = [event for event in events if event["kind"] == "reply"]
    assert (reply["responds"], reply["failure"]) == (comment["id"], "turn_failed")
    # The turn ended by itself, so there is nothing to stop.
    assert interrupts == []
    claim_record = website_server.page_claim(page_dir)
    assert claim_record is not None
    assert claim_record["turn_closed"] is not None
    assert owed_answers(page_dir) == []


def _page_pick(page_dir: Path) -> dict:
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="choice">')
    )
    publish(page_dir)
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "choice",
            "action": "choose",
            "detail": {"value": ["backfill-first"]},
            "answered": True,
        },
    )


def _message(page_dir: Path) -> dict:
    publish(page_dir)
    return append_event(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Add the camera as the first job.",
        },
    )


@pytest.mark.parametrize("acknowledgement", ["whole", "cut_short"])
def test_a_comment_the_turn_took_while_it_ran_is_receipted_with_it(
    page_dir, capsys, monkeypatch, acknowledgement
):
    """A comment the user sends while a turn runs reaches it through the plugin's
    tool hook, and the agent acknowledges it there. A turn that then fails without
    answering it leaves that comment as it would leave the one that started the
    turn: picked up by a turn that is gone, which no later turn will deliver again.
    So does an acknowledgement cut short after it accepted the offer and before it
    wrote the pickup, and the visitor's next comment still starts a turn. The
    turn's record counts only the receipts it couldn't write as outstanding, not
    the comment the agent did answer."""
    append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "edit the page"}
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    harness = website_server.WebsiteCodexHarness("codex")
    turn = hosted_follower(harness, page_dir, prepared)
    turn.begin()
    later = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "PostToolUse",
            "session_id": "hosted-thread",
            "turn_id": "app-server-turn",
        },
    )
    # The follower's records print before the hook's output.
    *_, hook_output = capsys.readouterr().out.splitlines()
    context = json.loads(hook_output)["hookSpecificOutput"]["additionalContext"]
    offered, _ = read_json_block(context)
    if acknowledgement == "whole":
        confirm_codex_pointer("hosted-thread", read_delivery(offered["id"]))
    else:

        def cut_short(*args):
            raise KeyboardInterrupt

        with monkeypatch.context() as patch:
            patch.setattr(codex_model, "finish_codex_batch", cut_short)
            with pytest.raises(KeyboardInterrupt):
                confirm_codex_pointer("hosted-thread", read_delivery(offered["id"]))
    answer_as_the_agent(prepared.payload["id"], "Done.")

    turn.commit({"id": "app-server-turn", "status": "failed", "error": None})

    receipts = [
        event["responds"]
        for event in read_events(page_dir)
        if event["kind"] == "reply" and event.get("failure") == "turn_failed"
    ]
    assert receipts == [later["id"]]
    assert owed_answers(page_dir) == []
    records = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    [reported] = [r for r in records if r["event"] == "turn_failure_reported"]
    assert (reported["settled"], reported["outstanding"]) == (1, 0)
    newest = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "now the footer"}
    )
    following = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    owed = delivery_owed_updates(following.payload)
    assert [update["responds"] for update in owed] == [newest["id"]]


@pytest.mark.parametrize("held", ["offered", "collected"])
def test_a_comment_turned_away_mid_turn_is_not_asked_of_the_turn(
    page_dir, capsys, held
):
    """The Worker can turn a comment away, as its rate limiter does, while the
    running turn's tool hook holds it unacknowledged: offered to the agent, or
    collected behind an earlier offer the agent has not acknowledged yet. The
    agent is not then asked to answer it, and the visitor's next comment still
    reaches the turn at its next tool call, rather than waiting behind the offer
    for the turn to end."""
    append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "edit the page"}
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    harness = website_server.WebsiteCodexHarness("codex")
    turn = hosted_follower(harness, page_dir, prepared)
    turn.begin()
    tool_hook = {
        "hook_event_name": "PostToolUse",
        "session_id": "hosted-thread",
        "turn_id": "app-server-turn",
    }

    def offered_at_tool_hook() -> dict:
        hooks_model.cmd_hook("codex", tool_hook)
        *_, hook_output = capsys.readouterr().out.splitlines()
        context = json.loads(hook_output)["hookSpecificOutput"]["additionalContext"]
        offered, _ = read_json_block(context)
        return offered

    if held == "collected":
        append_event(
            page_dir, {"kind": "comment", "author": "user", "text": "and the title"}
        )
        taken = offered_at_tool_hook()
    denied = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and the colours"}
    )
    hooks_model.cmd_hook("codex", tool_hook)
    capsys.readouterr()
    assert website_server.write_failure_receipt(page_dir, denied["id"], "rate_limited")
    if held == "collected":
        confirm_codex_pointer("hosted-thread", read_delivery(taken["id"]))
    later = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and the footer"}
    )

    offered = offered_at_tool_hook()

    owed = delivery_owed_updates(offered)
    assert [update["responds"] for update in owed] == [later["id"]]


@pytest.mark.parametrize(
    ("answer", "owed_move"),
    (("markup", _page_pick), ("reply", _message)),
)
def test_a_failed_turn_hands_every_kind_of_owed_move_back(
    page_dir, monkeypatch, answer, owed_move
):
    """A turn that ends without answering settles what it was given, whatever it was.

    The hosted site starts a turn for every move that owes an answer: a message or
    an answer to a page obligation. Each takes the failure its own answer takes, and each
    leaves the next step with the user, so none stays owed with no turn coming for
    it. A pick stays in force on the page, and the workflow says it was
    not answered until the user answers again. A message is told in its own
    thread.
    """
    move = owed_move(page_dir)
    assert current_responses(page_dir, read_events(page_dir))[move["id"]]["kind"] == (
        answer
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )

    class Socket:
        def recv(self, timeout):
            return json.dumps(
                {
                    "method": "turn/completed",
                    "params": {
                        "threadId": "hosted-thread",
                        "turn": {
                            "id": "app-server-turn",
                            "status": "completed",
                            "items": [],
                        },
                    },
                }
            )

        def close(self):
            pass

    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(harness, "_interrupt", lambda *args, **kwargs: None)
    hosted_follower(harness, page_dir, prepared, Socket()).follow()

    events = read_events(page_dir)
    state = page_state(page_dir)
    assert owed_answers(page_dir) == []
    assert website_server.next_unaccepted_agent_event(page_dir) is None
    returned = [
        workflow for workflow in state["workflows"] if workflow["input"] == move["id"]
    ]
    if answer == "markup":
        [gave_up] = [
            event
            for event in events
            if event["kind"] == "pickup" and event["phase"] == "failed"
        ]
        assert (gave_up["events"], gave_up["failure"]) == ([move["id"]], "turn_failed")
    else:
        [reply] = [event for event in events if event["kind"] == "reply"]
        assert (reply["responds"], reply["failure"]) == (move["id"], "turn_failed")
    [workflow] = returned
    assert (workflow["state"], workflow["reason"]) == ("waiting", "handed_back")
    [record] = [
        item
        for item in state["browser"]["views"][str(state["active"]["revision"])][
            "obligations"
        ]
        if item["id"] == workflow["obligation"]
    ]
    assert record["next_actor"] == "user"
    assert owed_answers(page_dir) == []


def test_a_harness_failure_receipt_answers_a_gesture_on_its_thread(page_dir):
    """The Worker's last-resort receipt reaches a widget gesture too, twice over.

    `/_leaf/agent/fail` is what the Worker calls when it is rate limited or its
    dispatch throws, with whatever event `/api/event` accepted — which can be a
    gesture on a widget in a thread message. That is answered on the
    thread holding it, so addressing the receipt at the gesture refuses the
    one write whose whole job is to leave the user something.

    The Worker repeats that request, so the second call has to answer with the first
    receipt. Once the first has settled the gesture, nothing outside the log can say
    where its reply went: an address worked out ahead of the write reads the settled
    page, gets the gesture back, and refuses its own earlier receipt as another
    event's. The durable attempt is the answer, and the writer reads it first.
    """
    website_server.activate_source(page_dir)
    asked = append_event(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Which region?\n\n<lf-options id="region">'
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>'
            "</lf-options>",
        },
    )
    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "region",
            "action": "choose",
            "detail": {"value": ["east"]},
            "answered": True,
        },
    )

    reply = website_server.WebsiteCodexHarness("codex").failure_receipt(
        page_dir, chose["id"], "startup_failed"
    )

    assert reply is not None
    assert (reply["parent"], reply["responds"]) == (asked["id"], chose["id"])
    assert reply["failure"] == "startup_failed"

    repeated = website_server.WebsiteCodexHarness("codex").failure_receipt(
        page_dir, chose["id"], "startup_failed"
    )
    # The same event, which is what the door hands back (`accepted["id"]`); the log
    # read carries a `seq` the freshly appended record does not.
    assert repeated is not None and repeated["id"] == reply["id"]
    assert repeated["parent"] == asked["id"]
    assert (
        website_server.WebsiteCodexHarness("codex").attach(page_dir, chose["id"])
        is None
    )
    assert [
        event["id"] for event in read_events(page_dir) if event["kind"] == "reply"
    ] == [reply["id"]]


def test_an_unanswered_widget_gesture_is_receipted_on_its_thread(page_dir, monkeypatch):
    """A receipt is addressed where the gesture is answered, not at the gesture.

    A widget in a thread message is answered on the thread holding it,
    so the address a reply is written to and the move it settles are two different
    events. Writing the receipt at the gesture refuses instead of settling it. The
    turn below starts, takes the gesture, and then loses its stream, which is the
    ending that owes this receipt.
    """
    website_server.activate_source(page_dir)
    asked = append_event(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Which region?\n\n<lf-group id="region-ask" label="Which region?">\n<h3 id="region-ask-h">Which region?</h3>'
            '<lf-options id="region">'
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>'
            '<lf-option id="west" label="West"><strong>West</strong></lf-option>'
            "</lf-options></lf-group>",
        },
    )
    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "region",
            "action": "choose",
            "detail": {"value": ["east"]},
            "answered": True,
        },
    )
    with website_server.PageTransaction(page_dir) as page:
        set_status(page, "closed")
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
    monkeypatch.setattr(harness, "_interrupt", lambda *args, **kwargs: None)
    follow.follow()
    harness.close()

    [receipt] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert (receipt["parent"], receipt["responds"]) == (asked["id"], chose["id"])
    assert receipt["failure"] == "turn_failed"


def test_a_native_final_message_never_becomes_a_leaf_reply(page_dir):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    accept_in_turn("hosted-thread")
    website_server.WebsiteCodexHarness("codex")._finish_turn(
        page_dir,
        "hosted-thread",
        {"id": "app-server-turn", "status": "completed", "error": None},
        expected=session_record("hosted-thread"),
    )

    events = read_events(page_dir)
    assert not any(event["kind"] == "reply" for event in events)
    claim = website_server.page_claim(page_dir)
    assert claim is not None
    assert claim["turn"] == "app-server-turn"
    assert claim["turn_closed"] is not None
    assert [
        obligation["input"] for obligation in activity_reading(page_dir)["obligations"]
    ] == [comment["id"]]


@pytest.mark.parametrize("phase", ["queued", "opened", "failed"])
@pytest.mark.parametrize("owed_move", [_page_pick, _message])
def test_a_harness_receipt_does_not_answer_input_an_agent_turn_already_claimed(
    page_dir,
    phase,
    owed_move,
):
    from leaf.agents.delivery import record_pickup

    move = owed_move(page_dir)
    harness = website_server.website_harness("hosted-thread", os.getpid())
    website_server.prepare_codex_delivery(page_dir, harness)
    with PageTransaction(page_dir) as page:
        record_pickup(
            page,
            [move],
            phase=phase,
            session="hosted-thread",
            failure="delivery_failed" if phase == "failed" else None,
        )
    before = read_events(page_dir)

    reply = website_server.write_failure_receipt(page_dir, move["id"], "startup_failed")

    assert reply is None
    assert read_events(page_dir) == before


@pytest.mark.parametrize("owed_move", [_page_pick, _message])
def test_a_harness_receipt_leaves_input_a_turn_claims_as_it_is_written(
    page_dir, monkeypatch, owed_move
):
    """A turn that picks the move up while the Worker's receipt is on its way to the
    log keeps it: the receipt checks for a pickup under the lock its own write takes."""
    from leaf.agents import thread as thread_model
    from leaf.agents.delivery import record_pickup

    move = owed_move(page_dir)
    harness = website_server.website_harness("hosted-thread", os.getpid())
    website_server.prepare_codex_delivery(page_dir, harness)
    writer = "_fail_markup_answer" if owed_move is _page_pick else "post_reply"
    written = getattr(thread_model, writer)

    def picked_up_first(*arguments, **options):
        with PageTransaction(page_dir) as page:
            record_pickup(page, [move], session="hosted-thread")
        return written(*arguments, **options)

    monkeypatch.setattr(thread_model, writer, picked_up_first)

    reply = website_server.write_failure_receipt(page_dir, move["id"], "rate_limited")

    assert reply is None
    assert not any(
        event.get("failure") == "rate_limited" for event in read_events(page_dir)
    )


def test_a_harness_receipt_survives_an_invalid_candidate_source(page_dir):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    (page_dir / "index.html").write_text("<main>unfinished")

    reply = website_server.WebsiteCodexHarness("codex").failure_receipt(
        page_dir, comment["id"], "startup_failed"
    )

    assert reply is not None
    assert reply["responds"] == comment["id"]


def test_a_receipt_waits_for_external_turn_acceptance_to_be_recorded(
    page_dir, monkeypatch
):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    harness = website_server.WebsiteCodexHarness("codex")
    process = type("Process", (), {"pid": os.getpid()})()
    turn_started = threading.Event()
    record_acceptance = threading.Event()
    receipt_waiting = threading.Event()

    class ObservedLock:
        def __init__(self):
            self.lock = threading.Lock()

        def __enter__(self):
            if self.lock.locked():
                receipt_waiting.set()
            self.lock.acquire()

        def __exit__(self, *args):
            self.lock.release()

    monkeypatch.setattr(harness, "lock", ObservedLock())
    monkeypatch.setattr(harness, "_ensure_server", lambda: process)

    def start_thread(page, process, event_id):
        website_server.prepare_codex_delivery(
            page, website_server.website_harness("hosted-thread", process.pid)
        )
        turn_started.set()
        record_acceptance.wait(timeout=STATED_TIMEOUT)
        accept_in_turn("hosted-thread")
        return "hosted-thread"

    monkeypatch.setattr(harness, "_start_thread", start_thread)

    with ThreadPoolExecutor(max_workers=2) as pool:
        attached = pool.submit(harness.attach, page_dir, comment["id"])
        assert turn_started.wait(timeout=STATED_TIMEOUT), (
            "the attach never started its turn"
        )
        settled = pool.submit(
            harness.failure_receipt,
            page_dir,
            comment["id"],
            "startup_failed",
        )

        assert receipt_waiting.wait(timeout=STATED_TIMEOUT), (
            "the receipt never waited on the harness lock"
        )
        record_acceptance.set()
        assert attached.result(timeout=STATED_TIMEOUT) == "hosted-thread"
        assert settled.result(timeout=STATED_TIMEOUT) is None
    assert not any(
        event["kind"] == "reply" and event.get("parent") == comment["id"]
        for event in read_events(page_dir)
    )


def test_an_agent_reply_is_dropped_when_a_newer_user_turn_overtakes_it(
    page_dir, tmp_path
):
    site = tmp_path / "site"
    published = site / "examples" / "decision"
    published.parent.mkdir(parents=True)
    shutil.copytree(page_dir, published)
    write_manifest(site, {"/examples/decision": ("examples/decision", "example")})
    httpd = LeafHTTPServer(("127.0.0.1", 0), website_server.site_endpoint(site))
    root = f"http://127.0.0.1:{httpd.server_address[1]}/examples/decision"
    with running_http_server(httpd):
        state = json.loads(get(f"{root}/api/state")[0])
        headers = {"Leaf-Layer": state["layer"]["generation"]}
        post(
            f"{root}/api/event",
            {
                "kind": "comment",
                "revision": state["active"]["revision"],
                "text": "First question",
                "attempt": "first-question-01",
            },
            headers,
        )
        first = read_events(published)[-1]
        post(
            f"{root}/api/event",
            {
                "kind": "reply",
                "parent": first["id"],
                "revision": state["active"]["revision"],
                "text": "A more specific follow-up",
                "attempt": "second-question-1",
            },
            headers,
        )

        answer, _ = post(
            f"{root}/_leaf/agent/fail",
            {"event": first["id"], "failure": "rate_limited"},
        )

        assert answer == {"status": "settled"}
        stale = website_server.FAILURE_RECEIPTS["rate_limited"]
        assert all(event.get("text") != stale for event in read_events(published))
