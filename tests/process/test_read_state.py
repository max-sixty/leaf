"""User acknowledgement across the real append door and page projection."""

import json

from interact_support import (
    fetch,
    record_claim,
    refused_on,
    served_thread,
    stamped,
    state_json,
)

from leaf.agents import thread as thread_model
from leaf.base import harness as harness_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.log import event_log as event_log_model
from leaf.records import transaction as transaction_model
from leaf.serving import event_endpoint as endpoint_model


def _post(server, event):
    status, body = fetch(f"{server}/api/event", data=json.dumps(event).encode())
    return status, json.loads(body)


def _post_read(server, *messages):
    return _post(server, {"kind": "read", "messages": list(messages)})


def _last_id(page_dir):
    return event_log_model.read_events(page_dir)[-1]["id"]


def _unread(state, root):
    """One thread's unread reading, as the browser receives it."""
    return next(
        thread["unread"]
        for thread in served_thread(state["browser"])["threads"]
        if thread["id"] == root
    )


def test_read_acknowledges_only_the_named_content_version_without_agent_work(
    page_dir, server
):
    stamped(page_dir)
    message = thread_model.cmd_comment(page_dir, None, None, None, "First answer.")
    original = message["id"]

    status, answer = _post_read(server, {"message": original, "version": original})
    assert status == 200, answer
    assert _unread(answer["state"], original) == {}
    assert answer["state"]["user_unacknowledged"] == 0
    assert (
        transaction_model.unacknowledged(event_log_model.read_events(page_dir), 0) == []
    )

    [edit] = thread_model.cmd_edit(page_dir, original, "Revised answer.")
    status, answer = _post_read(server, {"message": original, "version": original})
    assert status == 200, answer  # a delayed older acknowledgement remains valid
    assert _unread(answer["state"], original) == {original: edit["id"]}

    status, answer = _post_read(server, {"message": original, "version": edit["id"]})
    assert status == 200, answer
    assert _unread(answer["state"], original) == {}


def test_what_the_user_does_in_a_thread_acknowledges_what_it_said(page_dir, server):
    """Replying, resolving and answering a widget each imply the user took the
    thread in as it stood; an edit after the move is unread again, and the agent reads
    the same fact in page state."""
    stamped(page_dir)
    root = thread_model.cmd_comment(
        page_dir,
        None,
        None,
        None,
        "Which should go first?\n\n"
        '<lf-group id="order-decision" label="Which first?">\n<h3 id="order-decision-h">Which first?</h3>'
        '<lf-options id="order">'
        '<lf-option id="mounts">Mounts</lf-option>'
        '<lf-option id="camera">Camera</lf-option>'
        "</lf-options></lf-group>",
    )["id"]
    status, answer = _post(
        server,
        {
            "kind": "action",
            "revision": 1,
            "widget": "order",
            "verb": "choose",
            "detail": {"value": ["mounts"]},
            "answered": True,
        },
    )
    assert status == 200, answer
    assert _unread(answer["state"], root) == {}

    reply = thread_model.post_reply(
        page_dir, {"responds": _last_id(page_dir)}, "Mounts first, then."
    )["id"]
    assert state_json(page_dir)["threads"][0]["unread"] == [reply]
    status, answer = _post(
        server, {"kind": "reply", "parent": reply, "revision": 1, "text": "Thanks."}
    )
    assert status == 200, answer
    assert _unread(answer["state"], root) == {}

    thanks = _last_id(page_dir)
    later = thread_model.post_reply(page_dir, {"responds": thanks}, "Done.")["id"]
    # Their edit of a message of their own says nothing of what came after it.
    status, answer = _post(
        server,
        {"kind": "edit", "message": thanks, "base": thanks, "text": "Thank you."},
    )
    assert status == 200, answer
    assert _unread(answer["state"], root) == {later: later}
    status, answer = _post(server, {"kind": "resolve", "thread": root})
    assert status == 200, answer
    assert _unread(answer["state"], root) == {}
    # A move the user takes back is no evidence either.
    status, answer = _post(server, {"kind": "undo", "undoes": _last_id(page_dir)})
    assert status == 200, answer
    assert _unread(answer["state"], root) == {later: later}
    status, answer = _post(server, {"kind": "resolve", "thread": root})
    assert status == 200, answer
    assert _unread(answer["state"], root) == {}

    [edit] = thread_model.cmd_edit(page_dir, later, "Done, and tested.")
    assert state_json(page_dir, "--all")["threads"][0]["unread"] == [later]
    status, answer = _post_read(server, {"message": later, "version": edit["id"]})
    assert status == 200, answer
    assert state_json(page_dir, "--all")["threads"][0]["unread"] == []


def test_read_refuses_unknown_or_wrong_message_versions(page_dir, server):
    stamped(page_dir)
    first = thread_model.cmd_comment(page_dir, None, None, None, "First answer.")
    second = thread_model.cmd_comment(page_dir, None, None, None, "Second answer.")
    for pair in (
        {"message": "missing", "version": first["id"]},
        {"message": first["id"], "version": second["id"]},
    ):
        status, answer = _post_read(server, pair)
        assert status == 400, answer
        assert refused_on(answer).values == {"kind": "read", **pair}
    assert not any(
        event["kind"] == "read" for event in event_log_model.read_events(page_dir)
    )


def test_read_does_not_nudge_a_closed_agent_turn(page_dir, monkeypatch):
    stamped(page_dir)
    message = thread_model.cmd_comment(page_dir, None, None, None, "An answer to read.")
    record_claim(
        page_dir,
        id="one-user-session",
        ts=service_model.now_iso(),
        turn="closed-turn",
        turn_closed=service_model.now_iso(),
    )
    # Its hooks run, so the turn a nudge opens is handed the input.
    sessions_model.record_hook_seen("one-user-session")
    nudges = []

    def nudge(self, line, **_kw):
        nudges.append(line())
        return True

    harness = harness_model.HARNESSES["claude-code"]
    monkeypatch.setattr(harness, "nudge", nudge)
    monkeypatch.setattr(harness, "inference", None)
    status, answer = endpoint_model.accept_event(
        page_dir,
        {
            "kind": "read",
            "messages": [{"message": message["id"], "version": message["id"]}],
        },
    )
    assert status == 200, answer
    assert nudges == []

    status, body = endpoint_model.accept_event(
        page_dir,
        {"kind": "comment", "revision": 1, "text": "Please continue."},
    )
    assert status == 200, body
    # The nudge quotes what the user wrote.
    assert nudges == [
        f"leaf wake: {page_dir.resolve()} has new input, which arrives with this "
        "message. The user wrote “Please continue.”"
    ]
