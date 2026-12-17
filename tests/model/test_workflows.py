"""Workflows and thread attention: each user input's response obligation, where it
stands and who acts next, the order surfaces show them in, and the attention a
thread reads from them."""

import json
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from interact_support import (
    PAGE,
    PAGE_GROUP,
    ModelPage,
    _start,
    append_carried_log_record,
    append_command,
    claim_page,
    continued,
    declare_work,
    delivered,
    freeze_events,
    fresh_process,
    last_deliverable_seq,
    obligations_on_user,
    owed,
    owed_answers,
    page_state,
    receive_through,
    served_obligations,
    served_thread,
    served_updates,
    serving,
    stamp_version,
    state_json,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents import thread as thread_model
from leaf.base import leases as leases_model
from leaf.base import page_memory as page_memory_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import standing as standing_model
from leaf.base.findings import Rejected
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.log import events as event_folds_model
from leaf.log import obligations as obligations_model
from leaf.log import projection as projection_model
from leaf.log.events import ThreadStructure
from leaf.records import activity as activity_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import revisioning as revisioning_model
from leaf.records import transaction as transaction_model
from leaf.records import work_reading as work_reading_model
from leaf.records import work_state as work_state_model
from leaf.records.event_meaning import AdmissionReadings
from leaf.records.workflows import attention_reading
from leaf.serving.event_endpoint import accept_event
from leaf.serving.served_state.service import PageStateService
from leaf.source import revision_artifact as artifact_model
from leaf.source import vocabulary as vocabulary_model


@pytest.mark.parametrize(
    "case",
    json.loads(Path(__file__).parents[1].joinpath("turn_cases.json").read_text()),
    ids=lambda case: case["id"],
)
def test_a_users_turns_are_the_gestures_the_browser_hands_over(case):
    """The user's turns in a thread, each with the message it shows on, are the
    gestures the browser's `isTurnEvent` and `turnMessage` take for its own sends."""
    events = [
        {"author": "user", "seq": seq, "ts": "2026-10-19T00:00:00+00:00", **event}
        for seq, event in enumerate(case["events"], 1)
    ]
    turns = [
        [turn["id"], event_folds_model.turn_message(turn)]
        for thread in event_folds_model.build_threads(events, {}).values()
        for turn in event_folds_model.exchange(thread)
    ]
    assert turns == case["turns"]


def test_consecutive_user_inputs_share_one_exact_response_obligation(page_dir):
    """Each input keeps progress while the newest address owns batch settlement."""
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "batch-first", "author": "user", "text": "A"},
    )
    second = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "batch-second",
            "author": "user",
            "parent": first["id"],
            "text": "B",
        },
    )

    state = page_state(page_dir)
    assert [(item["input"], item["obligation"]) for item in state["workflows"]] == [
        (first["id"], f"update:{second['id']}"),
        (second["id"], f"update:{second['id']}"),
    ]
    assert [(item["input"], item["answer"]) for item in owed_answers(page_dir)] == [
        (
            second["id"],
            {"kind": "reply", "parent": second["id"], "responds": second["id"]},
        )
    ]

    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "batch-answer",
            "author": "agent",
            "parent": second["id"],
            "responds": second["id"],
            "text": "Answered together",
        },
    )
    assert page_state(page_dir)["workflows"] == []


def test_terminal_harness_failure_keeps_exact_user_recovery_without_stop_obligation(
    page_dir,
):
    stamp_version(page_dir)
    source = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "failed-input", "author": "user", "text": "A"},
    )
    failure = thread_model.post_reply(
        page_dir,
        {"parent": source["id"], "responds": source["id"]},
        "The agent's turn ended without an answer. Send it again to retry.",
        failure="turn_failed",
    )

    state = page_state(page_dir)
    [workflow] = state["workflows"]
    assert (
        workflow["input"],
        workflow["obligation"],
        workflow["state"],
        workflow["reason"],
        workflow["ts"],
    ) == (
        source["id"],
        f"update:{source['id']}",
        "waiting",
        "handed_back",
        failure["ts"],
    )
    [record] = served_updates(state["browser"])
    assert (
        record["id"],
        record["next_actor"],
        record["state"],
        record["reason"],
    ) == (f"update:{source['id']}", "user", "waiting", "handed_back")
    assert owed_answers(page_dir) == []
    # The move is the user's to resend, so the panel counts nothing as saved for
    # the agent to pick up.
    assert set(state["activity"]["counts"].values()) == {0}
    [thread] = served_thread(state["browser"])["threads"]
    assert thread["attention"] == record["id"]


@pytest.mark.parametrize("resolved_first", [True, False])
def test_a_failure_in_a_resolved_thread_is_still_handed_back(page_dir, resolved_first):
    """The user's resolve leaves a request owed, so a harness that then gives up on
    it hands it back to the user as in an open thread: nothing else would say that no
    answer is coming. Resolving over a failure the user already has retires it."""
    stamp_version(page_dir)
    source = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "A"}
    )
    resolve = {"kind": "resolve", "author": "user", "parent": source["id"]}
    if resolved_first:
        append_carried_log_record(page_dir, resolve)
    thread_model.post_reply(
        page_dir,
        {"parent": source["id"], "responds": source["id"]},
        "The agent's turn ended without an answer. Send it again to retry.",
        failure="turn_failed",
    )
    if not resolved_first:
        append_carried_log_record(page_dir, resolve)

    state = page_state(page_dir)
    [thread] = served_thread(state["browser"])["threads"]
    assert thread["resolved"]
    assert owed_answers(page_dir) == []
    handed_back = [
        (record["id"], record["next_actor"], record["reason"])
        for record in served_updates(state["browser"])
    ]
    assert handed_back == (
        [(f"update:{source['id']}", "user", "handed_back")] if resolved_first else []
    )


def test_user_resend_clears_terminal_failure_recovery(page_dir):
    stamp_version(page_dir)
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "failed-first", "author": "user", "text": "A"},
    )
    failure = thread_model.post_reply(
        page_dir,
        {"parent": first["id"], "responds": first["id"]},
        "The agent's turn ended without an answer. Send it again to retry.",
        failure="turn_failed",
    )
    resent = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "failed-resent",
            "author": "user",
            "parent": failure["id"],
            "text": "Please try again.",
        },
    )

    state = page_state(page_dir)
    assert [(item["input"], item["obligation"]) for item in state["workflows"]] == [
        (resent["id"], f"update:{resent['id']}")
    ]
    [thread] = served_thread(state["browser"])["threads"]
    [record] = served_updates(state["browser"])
    assert thread["attention"] == record["id"] == f"update:{resent['id']}"
    assert (record["next_actor"], record["workflow"]) == ("agent", resent["id"])


def test_answering_an_older_input_leaves_the_newer_response_obligation(page_dir):
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "older-first", "author": "user", "text": "A"},
    )
    second = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "older-second",
            "author": "user",
            "parent": first["id"],
            "text": "B",
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "older-answer",
            "author": "agent",
            "parent": first["id"],
            "responds": first["id"],
            "text": "A only",
        },
    )

    state = page_state(page_dir)
    [workflow] = state["workflows"]
    assert (workflow["input"], workflow["obligation"]) == (
        second["id"],
        f"update:{second['id']}",
    )
    assert [
        (item["input"], item["answer"]["responds"]) for item in owed_answers(page_dir)
    ] == [(second["id"], second["id"])]


def test_input_after_a_settled_response_batch_does_not_revive_older_inputs(page_dir):
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "closed-first", "author": "user", "text": "A"},
    )
    second = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "closed-second",
            "author": "user",
            "parent": first["id"],
            "text": "B",
        },
    )
    answer = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "closed-answer",
            "author": "agent",
            "parent": second["id"],
            "responds": second["id"],
            "text": "A and B",
        },
    )
    third = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "closed-third",
            "author": "user",
            "parent": answer["id"],
            "text": "C",
        },
    )

    state = page_state(page_dir)
    assert [(item["input"], item["obligation"]) for item in state["workflows"]] == [
        (third["id"], f"update:{third['id']}")
    ]


def test_unrelated_agent_update_does_not_clear_an_open_user_obligation(page_dir):
    stamp_version(page_dir)
    root = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "ask-root", "author": "user", "text": "Start"},
    )
    question = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "ask-question",
            "author": "agent",
            "parent": root["id"],
            "responds": root["id"],
            "text": "Which option?",
            "obligation": True,
            "revision": 1,
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "ask-update",
            "author": "agent",
            "parent": question["id"],
            "text": "The checks finished.",
        },
    )

    browser = page_state(page_dir)["browser"]
    [thread] = served_thread(browser)["threads"]
    [owed] = served_obligations(browser)["user"]
    assert owed["message"] == question["id"]
    assert thread["attention"] == owed["id"]


def test_a_request_outlives_the_users_resolve_and_not_the_agents(page_dir):
    """The user's resolve takes a thread off their list and leaves the request in it
    owed: its record stays the agent's, on the agent's list, and the answer goes into
    the thread, which stays closed. The agent's own resolve answers for the thread,
    whatever the user closes after it, until the thread reopens."""
    stamp_version(page_dir)
    asked = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Say so in CLAUDE.md."},
    )

    def reading():
        state = state_json(page_dir, "--all")
        [thread] = state["threads"]
        return (
            thread["resolved"],
            [(item["input"], item["obligation"]) for item in owed(state)],
            [row["id"] for row in state["queues"]["on_agent"]],
        )

    request = f"update:{asked['id']}"
    stands = [(asked["id"], request)]
    assert reading() == (None, stands, [request])
    closing = append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "parent": asked["id"]}
    )
    assert reading() == ("user", stands, [request])
    browser = page_state(page_dir)["browser"]
    [thread] = served_thread(browser)["threads"]
    [update] = served_updates(browser)
    assert (thread["attention"], update["thread"], update["next_actor"]) == (
        None,
        asked["id"],
        "agent",
    )

    thread_model.cmd_resolve(page_dir, asked["id"])
    assert reading() == ("agent", [], [])
    # The user closing a thread the agent already closed revives nothing.
    append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "parent": asked["id"]}
    )
    assert reading() == ("user", [], [])
    append_carried_log_record(
        page_dir, {"kind": "unresolve", "author": "user", "parent": asked["id"]}
    )
    assert reading() == (None, stands, [request])

    append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "parent": closing["parent"]}
    )
    thread_model.post_reply(
        page_dir, {"parent": asked["id"], "responds": asked["id"]}, "It says so now."
    )
    assert reading() == ("user", [], [])


def test_a_reaction_on_a_question_answers_it_and_hands_back_to_agent(page_dir):
    """The user's reaction on the agent's question answers it and hands the thread to
    the agent, which `--no-reply` settles quietly without adding a visible message."""
    stamp_version(page_dir)
    question = thread_model.cmd_comment(page_dir, "", "", "", "Forty?", obligation=True)
    browser = page_state(page_dir)["browser"]
    [before] = served_thread(browser)["threads"]
    [asked_ob] = served_obligations(browser)["user"]
    assert asked_ob["message"] == question["id"]
    assert before["attention"] == asked_ob["id"]

    nod = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": question["id"],
            "emoji": "👍",
        },
    )

    browser = page_state(page_dir)["browser"]
    [after] = served_thread(browser)["threads"]
    assert served_obligations(browser)["user"] == []
    # Inline reaction chips stay quiet in thread attention while waiting,
    # even though the agent still owes an answer or `--no-reply`.
    assert after["attention"] is None
    assert [item["input"] for item in owed(state_json(page_dir))] == [nod["id"]]

    settled = thread_model.post_reply(
        page_dir,
        {"parent": nod["id"], "responds": nod["id"]},
        None,
        no_reply=True,
    )
    assert settled is not None and settled["no_reply"] is True
    browser = page_state(page_dir)["browser"]
    [quiet] = served_thread(browser)["threads"]
    assert quiet["attention"] is None
    assert all(msg["id"] != settled["id"] for msg in quiet["msgs"])
    assert quiet["unread"] == {}


def test_thread_widget_workflow_contributes_to_its_thread_attention(page_dir):
    claim_page(page_dir)
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "widget-thread",
            "author": "agent",
            "revision": 1,
            "text": "Which region?\n\n" + '<lf-options id="thread-region">'
            '<lf-option id="thread-east" label="East"><strong>East</strong></lf-option>'
            "</lf-options>",
        },
    )
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "thread-region",
            "verb": "choose",
            "detail": {"value": ["thread-east"]},
            "answered": True,
        },
    )
    answered = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "thread-region",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
    )
    # The move owes a reply in its thread, and the agent starts the move itself.
    [owed] = owed_answers(page_dir)
    assert owed["answer"]["parent"] == asked["id"]
    claimed = _start(page_dir, answered["id"], "Checking East")
    assert claimed.exit_code == 0, claimed.output

    state = page_state(page_dir)
    workflow = next(
        item for item in state["workflows"] if item["input"] == answered["id"]
    )
    assert (workflow["subject"], workflow["state"]) == (
        {"kind": "widget", "id": "thread-region"},
        "running",
    )
    thread = next(
        item
        for item in served_thread(state["browser"])["threads"]
        if item["id"] == asked["id"]
    )
    [record] = served_updates(state["browser"])
    assert thread["attention"] == record["id"] == f"update:{answered['id']}"
    assert (record["next_actor"], record["workflow"]) == ("agent", answered["id"])

    # A harness that gives up answers the move with a failure reply, which hands it
    # back to the user rather than settling it.
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": asked["id"],
            "responds": answered["id"],
            "failure": "turn_failed",
            "text": "No answer is coming.",
        },
    )
    state = page_state(page_dir)
    [workflow] = state["workflows"]
    assert (
        workflow["input"],
        workflow["obligation"],
        workflow["state"],
        workflow["reason"],
    ) == (answered["id"], f"update:{answered['id']}", "waiting", "handed_back")
    [record] = served_updates(state["browser"])
    assert (record["id"], record["next_actor"]) == (f"update:{answered['id']}", "user")
    assert owed_answers(page_dir) == []
    [thread] = served_thread(state["browser"])["threads"]
    assert thread["attention"] == record["id"]

    # Closing the thread over the move handed back retires it.
    append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "parent": asked["id"]}
    )
    state = page_state(page_dir)
    assert state["workflows"] == []
    assert served_updates(state["browser"]) == []


def test_an_owed_pick_in_a_thread_outlives_the_users_resolve(page_dir):
    """A pick the agent owes a reply, made on a widget in a thread message, stays
    owed when the user resolves the thread, as a message does. The agent's own
    resolve answers for it."""
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which region?\n\n" + '<lf-options id="thread-region">'
            '<lf-option id="thread-east" label="East"><strong>East</strong></lf-option>'
            "</lf-options>",
        },
    )
    answered = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "thread-region",
            "verb": "choose",
            "detail": {"value": ["thread-east"]},
            "answered": True,
        },
    )
    append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "parent": asked["id"]}
    )
    [owed] = owed_answers(page_dir)
    assert (owed["input"], owed["answer"]["parent"]) == (answered["id"], asked["id"])
    thread_model.cmd_resolve(page_dir, asked["id"])
    assert owed_answers(page_dir) == []


def test_reopening_a_thread_asks_again_what_its_resolve_ended(page_dir):
    """A resolve ends the question a widget in its thread asks, and reopening the
    thread asks it again, on On Me: the agent's reopen takes back its own resolve,
    and the user's Reopen either side's. The agent's reopen leaves ended a question
    the user's resolve ended."""
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which region?\n\n" + '<lf-options id="thread-region">'
            '<lf-option id="thread-east" label="East"><strong>East</strong></lf-option>'
            "</lf-options>",
        },
    )

    def on_me() -> tuple[list[str], str | None]:
        state = state_json(page_dir, "--all")
        [record] = [
            item
            for item in state["obligations"]
            if item["id"] == "widget:thread-region"
        ]
        assert record["state"] == "waiting"
        return [row["id"] for row in state["queues"]["on_user"]], record["next_actor"]

    def users(kind: str) -> None:
        append_carried_log_record(
            page_dir, {"kind": kind, "author": "user", "parent": asked["id"]}
        )

    waiting, ended = (["widget:thread-region"], "user"), ([], None)
    assert on_me() == waiting
    thread_model.cmd_resolve(page_dir, asked["id"])
    assert on_me() == ended
    thread_model.cmd_reopen(page_dir, asked["id"])
    assert on_me() == waiting
    users("resolve")
    assert on_me() == ended
    users("unresolve")
    assert on_me() == waiting
    users("resolve")
    thread_model.cmd_reopen(page_dir, asked["id"])
    assert on_me() == ended


def test_a_thread_move_that_answers_no_obligation_keeps_a_receipt_and_owes_nothing(
    page_dir,
):
    """A card moved on a board sent in a reply is a page move in another document:
    it keeps its delivery receipt, owes the agent nothing, publishes no obligation
    and leaves the thread nobody's turn. A start makes it Working without making the
    thread the agent's, and the agent's next turn in the thread takes it in."""
    claim_page(page_dir)
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    registry = vocabulary_model.active_registry(page_dir)
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Lay the feeder work out on a board.",
        },
    )
    assert registry is not None
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "text": "Here is the board.\n\n" + registry["lf-board"]["example"],
        },
    )
    moved = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "feeder-board",
            "verb": "move",
            "detail": {"unit": "card-baffle", "value": "col-doing", "rank": "0i"},
        },
    )

    def reading():
        state = page_state(page_dir)
        [thread] = served_thread(state["browser"])["threads"]
        return state, thread["attention"]

    state, attention = reading()
    [workflow] = state["workflows"]
    assert (
        workflow["input"],
        workflow["subject"],
        workflow["state"],
        workflow["taken_in"],
    ) == (moved["id"], {"kind": "widget", "id": "feeder-board"}, "waiting", False)
    assert workflow["obligation"] is None
    assert owed_answers(page_dir) == []
    assert attention is None

    delivery = freeze_events(page_dir, [moved])
    [event] = delivery["batches"][0]["events"]
    assert "answer" not in event
    # A move that owes nothing can be started, and reads Working on its receipt; the
    # thread holds no record on the agent, so it stays nobody's turn.
    claimed = _start(page_dir, moved["id"], "Rearranging the cards")
    assert claimed.exit_code == 0, claimed.output
    state, attention = reading()
    [workflow] = state["workflows"]
    assert workflow["state"] == "running"
    assert attention is None

    # Moving the card again supersedes that move, whose receipt goes with it; the
    # agent starts the newer one.
    moved = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "feeder-board",
            "verb": "move",
            "detail": {"unit": "card-baffle", "value": "col-done", "rank": "0i"},
        },
    )
    renewed = _start(page_dir, moved["id"], "Moving it on")
    assert renewed.exit_code == 0, renewed.output
    state, attention = reading()
    assert [(item["input"], item["state"]) for item in state["workflows"]] == [
        (moved["id"], "running")
    ]

    # The agent's next turn in the thread takes the move in, an emoji as words would.
    append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "agent", "parent": asked["id"], "emoji": "👍"},
    )
    state, attention = reading()
    assert state["workflows"] == []
    assert attention is None

    # Resolution closes the thread without taking in a move made after it.
    thread_model.cmd_resolve(page_dir, asked["id"])
    later = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "feeder-board",
            "verb": "move",
            "detail": {"unit": "card-heater", "value": "col-done", "rank": "0i"},
        },
    )
    state, attention = reading()
    [workflow] = state["workflows"]
    assert (
        workflow["input"],
        workflow["state"],
        workflow["taken_in"],
        workflow["obligation"],
    ) == (later["id"], "waiting", False, None)
    assert attention is None


def test_settings_the_user_has_not_sent_ask_nothing_of_the_agent():
    """A verb declaring `unsent`, a playground's tune, is no update: before
    the submission and while the agent works on it, recording the settings asks for no
    attention and leaves the submission the agent's one input on the widget."""
    page = ModelPage(
        '<lf-group id="ask" label="Which tone?"><h2 id="ask-h">Which tone?</h2><lf-playground id="tone-playground">'
        '<aside><fieldset id="tone"><legend>Tone</legend>'
        '<label id="tone-calm"><input type="radio" name="tone" value="calm" checked /> Calm</label>'
        '<label id="tone-urgent"><input type="radio" name="tone" value="urgent" /> Urgent</label>'
        "</fieldset></aside>"
        "<p>Deployed.</p>"
        "<lf-playground-output>Build it.</lf-playground-output>"
        "</lf-playground></lf-group>",
        packages=("playground",),
    )
    log = []

    def admit(event):
        seq = len(log) + 1
        log.append(
            event_contracts_model.admitted_event(
                page,
                log,
                {
                    "id": f"e{seq}",
                    "seq": seq,
                    "ts": "2026-10-30T12:00:00+00:00",
                    **event,
                },
            )
        )
        return log[-1]

    action = {"kind": "action", "author": "user", "revision": 1}
    action |= {"widget": "tone-playground"}
    # A playground is answered once its settings are submitted, not by a tune.
    tune = {
        **action,
        "verb": "tune",
        "detail": {"values": {"tone": "urgent"}},
        "answered": False,
    }
    assert admit(tune)["attention"] is False
    chosen = admit(
        {
            **action,
            "verb": "choose",
            "detail": {"values": {"tone": "urgent"}, "instruction": "Build it."},
            "answered": True,
        }
    )
    assert chosen["attention"] is True
    voice = {"author": "agent", "agent": "Agent", "session": "s"}
    admit({"kind": "start", **voice, "item": chosen["id"], "text": "Building"})
    working = attention_reading(AdmissionReadings(page, log, page.registry(1)))
    assert working["work"] == [{"id": chosen["id"], "inputs": [chosen["id"]]}]

    # The submitted settings still stand, so a tune after them leaves it answered.
    calmer = {**tune, "detail": {"values": {"tone": "calm"}}, "answered": True}
    assert admit(calmer)["attention"] is False
    assert attention_reading(AdmissionReadings(page, log, page.registry(1))) == working


def test_thread_attention_names_the_record_the_thread_waits_on():
    """A thread's attention is the record that speaks for it (`standing.leading`), an
    update ahead of a to-do, and an update's record stands where the strongest
    workflow serving it does, which it names. An input a newer one covers serves the
    newer one's record, so its pickup or the work started on it keeps reading on the
    thread; a thread move that owes nothing serves none, so how far it got never
    stands in for the owed reply's."""

    def workflow(id, seq, state, reason=None, *, taken_in=False, obligation=None):
        return {
            "id": id,
            "input": id,
            "seq": seq,
            "state": state,
            "reason": reason,
            "taken_in": taken_in,
            "obligation": obligation,
        }

    thread = {"kind": "thread", "id": "root"}
    owed = obligations_model.update_obligation(
        "newer", thread, "root", "newer", next_actor="agent"
    )
    serves = owed["id"]
    cases = [
        (
            [
                workflow("older", 1, "running", taken_in=True, obligation=serves),
                workflow("newer", 2, "waiting", obligation=serves),
            ],
            ("older", "running", None, True),
        ),
        (
            [
                workflow("older", 1, "waiting", taken_in=True, obligation=serves),
                workflow("newer", 2, "waiting", obligation=serves),
            ],
            ("older", "waiting", None, True),
        ),
        (
            [
                workflow("newer", 1, "waiting", obligation=serves),
                workflow("card-move", 2, "running", taken_in=True),
            ],
            ("newer", "waiting", None, False),
        ),
    ]
    for workflows, expected in cases:
        [record] = activity_model._stand_records([owed], workflows)
        assert (
            record["workflow"],
            record["state"],
            record["reason"],
            record["taken_in"],
        ) == expected
    todo = {
        "id": "t1",
        "source": {"kind": "todo", "id": "t1", "subject": thread},
        "thread": "root",
        **standing_model.on("agent"),
    }
    # With no record open in it, an open to-do keeps the thread on the agent; an
    # owed update there speaks ahead of it.
    assert standing_model.leading([todo]) is todo
    assert standing_model.leading([todo, owed]) is owed


def test_served_workflows_list_the_strongest_first():
    """Every surface that shows one workflow of several shows the first, so the served
    order is the one comparator: a move handed back to the user, then where it stands
    (work under way, then stopped, then waiting, one a turn has taken in ahead of one it hasn't),
    then the newer input."""

    def workflow(id, seq, state, reason=None, *, taken_in=True, obligation=None):
        return {
            "id": id,
            "input": id,
            "seq": seq,
            "subject": {"kind": "thread", "id": "root"},
            "state": state,
            "reason": reason,
            "taken_in": taken_in,
            "obligation": obligation,
        }

    handed_back = obligations_model.update_obligation(
        "back", {"kind": "thread", "id": "root"}, "root", "back", next_actor="user"
    )

    cases = [
        (
            [workflow("stale", 1, "stalled", "quiet"), workflow("work", 2, "running")],
            ["work", "stale"],
        ),
        (
            [workflow("older", 1, "running"), workflow("newer", 2, "running")],
            ["newer", "older"],
        ),
        (
            [workflow("fresh", 1, "running"), workflow("stale", 2, "stalled", "quiet")],
            ["fresh", "stale"],
        ),
        (
            [
                workflow("work", 1, "running"),
                workflow(
                    "back", 2, "waiting", "handed_back", obligation=handed_back["id"]
                ),
            ],
            ["back", "work"],
        ),
        (
            [
                workflow("opened", 1, "waiting"),
                workflow("sent", 2, "waiting", taken_in=False),
            ],
            ["opened", "sent"],
        ),
    ]
    empty = projection_model.StateProjection({}, {}, {}, {}, {}, {})
    thread_reading = projection_model.ThreadMarkupReading(
        ThreadStructure(set(), {}, {}, {}, {}), {}, {}, {}, empty
    )
    records = obligations_model.collection([handed_back])
    for workflows, expected in cases:
        served = work_state_model.served_workflows(workflows, thread_reading, records)
        assert [item["id"] for item in served] == expected


def test_a_weaker_old_receipt_does_not_duplicate_a_thread_claim(page_dir):
    claim_page(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "why?"},
    )
    assert _start(page_dir, "c1", "reading the traces").exit_code == 0
    with transaction_model.PageTransaction(page_dir) as transaction:
        delivery_model.record_pickup(transaction, [comment])
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "id": "c2",
            "author": "user",
            "parent": "c1",
            "text": "and this?",
        },
    )

    interactions = page_state(page_dir)["workflows"]
    assert [
        (item["input"], item["state"], item["taken_in"]) for item in interactions
    ] == [
        ("c1", "running", True),
        ("c2", "waiting", False),
    ]


def test_quiet_exact_workflow_reads_blocked_quiet(claimed):
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "new input"}
    )
    declare_work(
        claimed,
        "reading it",
        item=comment["id"],
        ts=(datetime.now().astimezone() - timedelta(minutes=20)).isoformat(),
    )

    [workflow] = page_state(claimed)["workflows"]
    assert (workflow["state"], workflow["reason"]) == ("stalled", "quiet")


def test_pickup_from_an_older_turn_reads_blocked_quiet(claimed, capsys):
    serving(claimed, 1)
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "new input"}
    )
    assert session_model.cmd_wait(claimed) == 0
    delivered(capsys)
    old = service_model.page_claim(claimed)
    assert old is not None
    sessions_model.close_session_turn(old["id"])
    sessions_model.prompt_turn("s1")
    claim_page(claimed)
    claim_record = service_model.page_claim(claimed)
    assert claim_record is not None
    assert claim_record["turn"] != old["turn"]

    [workflow] = page_state(claimed)["workflows"]
    assert (workflow["state"], workflow["reason"], workflow["taken_in"]) == (
        "stalled",
        "quiet",
        True,
    )


def test_a_widget_reply_does_not_settle_newer_thread_input(page_dir):
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which region?\n\n" + '<lf-options id="region">'
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>'
            '<lf-option id="west" label="West"><strong>West</strong></lf-option>'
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
            "verb": "choose",
            "detail": {"value": ["east"]},
            "answered": True,
        },
    )
    newer = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": asked["id"],
            "text": "Wait, do not deploy yet.",
        },
    )
    [answer] = owed(state_json(page_dir))
    assert (answer["input"], answer["answer"]) == (
        newer["id"],
        {"kind": "reply", "parent": newer["id"], "responds": newer["id"]},
    )

    # The thread's one answer is the newer message's, so a reply to the pick alone,
    # which may not have read that message, is refused and leaves it owed.
    with pytest.raises(Rejected) as refused:
        thread_model.post_reply(
            page_dir, {"parent": asked["id"], "responds": chose["id"]}, "East noted."
        )
    assert refused.value.findings[0].code == "superseded-reply"
    assert [item["input"] for item in owed(state_json(page_dir))] == [newer["id"]]


def offer_choice(page_dir) -> dict:
    """The agent's comment opening a thread with a choice for the user to pick."""
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    return append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "File the issue?\n\n" + '<lf-options id="file-issue">'
            '<lf-option id="file" label="File it"><strong>File it</strong></lf-option>'
            '<lf-option id="skip" label="Leave it"><strong>Leave it</strong></lf-option>'
            "</lf-options>",
        },
    )


def choose(page_dir, option: str) -> dict:
    """The user's pick of `option` on the choice `offer_choice` sent."""
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "file-issue",
            "verb": "choose",
            "detail": {"value": [option]},
            "answered": True,
        },
    )


def say(page_dir, asked: dict, text: str) -> dict:
    """The user's reply in the thread `asked` opened."""
    return append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": asked["id"], "text": text},
    )


@pytest.mark.parametrize(
    "pick_first", [False, True], ids=["reply-then-pick", "pick-then-reply"]
)
def test_a_reply_and_a_pick_in_one_thread_owe_one_answer(page_dir, pick_first):
    """The user's message and their pick on a widget sent in the same thread are one
    batch, like two messages in a row: the delivery asks for one answer, to the newer,
    and that answer settles both, so the agent has no second reply to write."""
    asked = offer_choice(page_dir)
    if pick_first:
        older = choose(page_dir, "file")
        newer = say(page_dir, asked, "ok, can we file an issue requesting this?")
    else:
        older = say(page_dir, asked, "ok, can we file an issue requesting this?")
        newer = choose(page_dir, "file")
    state = state_json(page_dir)
    [answer] = owed(state)
    assert answer["input"] == newer["id"]
    assert {item["input"]: item["obligation"] for item in state["workflows"]} == {
        older["id"]: f"update:{newer['id']}",
        newer["id"]: f"update:{newer['id']}",
    }
    envelope = freeze_events(page_dir, [older, newer])
    assert [
        (event["id"], "answer" in event) for event in envelope["batches"][0]["events"]
    ] == [(older["id"], False), (newer["id"], True)]

    thread_model.post_reply(page_dir, answer["answer"], "Filed it.")
    after = state_json(page_dir)
    assert owed(after) == []
    assert after["workflows"] == []


@pytest.mark.parametrize("resolved", [False, True], ids=["open", "agent-resolved"])
def test_a_pick_an_undo_brings_back_is_the_threads_newest_input(page_dir, resolved):
    """The user changes their pick, sends a message, and takes the change back, which
    brings the first pick back after the message, even once the agent has resolved
    the thread. The thread's one answer goes to that pick, and a reply at the
    message, written before the pick came back, is refused."""
    asked = offer_choice(page_dir)
    first = choose(page_dir, "file")
    changed = choose(page_dir, "skip")
    message = say(page_dir, asked, "File it only after I approve the draft.")
    [before] = owed(state_json(page_dir))
    assert before["input"] == message["id"]
    if resolved:
        thread_model.cmd_resolve(page_dir, asked["id"])
        assert owed(state_json(page_dir)) == []
    append_carried_log_record(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": changed["id"], "answered": True},
    )
    [answer] = owed(state_json(page_dir))
    assert answer["input"] == first["id"]
    with pytest.raises(Rejected) as refused:
        thread_model.post_reply(page_dir, before["answer"], "Waiting for approval.")
    assert refused.value.findings[0].code == "superseded-reply"
    thread_model.post_reply(page_dir, answer["answer"], "Filing it once you approve.")
    assert owed(state_json(page_dir)) == []


def test_undoing_an_answered_pick_owes_an_answer_to_the_pick_it_brings_back(
    page_dir,
):
    """The user changes their pick, the agent answers the new one, and the user takes
    it back: the pick it replaced is the user's decision again, which the agent has
    not answered."""
    asked = offer_choice(page_dir)
    first = choose(page_dir, "file")
    second = choose(page_dir, "skip")
    [answer] = owed(state_json(page_dir))
    assert answer["input"] == second["id"]
    thread_model.post_reply(page_dir, answer["answer"], "Leaving it.")
    assert owed(state_json(page_dir)) == []

    append_carried_log_record(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": second["id"], "answered": True},
    )
    [answer] = owed(state_json(page_dir))
    assert answer["input"] == first["id"]
    assert answer["answer"]["parent"] == asked["id"]


@pytest.mark.parametrize("changed", [True, False], ids=["changed-pick", "only-pick"])
def test_a_reply_at_a_pick_the_user_took_back_is_refused(page_dir, changed):
    """The user takes back the pick the agent holds a reference to before it
    answers: a change of pick, which brings the first pick back, or their only
    pick. The reference names a pick that no longer stands, so a reply there is
    refused and what stands stays owed."""
    offer_choice(page_dir)
    first = choose(page_dir, "file")
    taken = choose(page_dir, "skip") if changed else first
    [answer] = owed(state_json(page_dir))
    assert answer["input"] == taken["id"]
    append_carried_log_record(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": taken["id"], "answered": changed},
    )
    with pytest.raises(Rejected) as refused:
        thread_model.post_reply(page_dir, answer["answer"], "Leaving it.")
    assert refused.value.findings[0].code == "superseded-reply"
    assert [item["input"] for item in owed(state_json(page_dir))] == (
        [first["id"]] if changed else []
    )


@pytest.mark.parametrize("again", ["message", "pick"])
def test_a_failed_answer_hands_the_threads_batch_back_once(claimed, again):
    """A harness that gives up on a delivery holding the user's pick and their
    message after it writes one failure, at the thread's one answer, and hands both
    back on that record, leaving nothing on the agent. The user's next input there, a
    message or another pick, is a new request, which the agent owes, and the failure
    stops waiting on the user."""
    asked = offer_choice(claimed)
    picked = choose(claimed, "file")
    message = say(claimed, asked, "ok, can we file an issue requesting this?")
    for event in (picked, message):
        thread_model.fail_answer(
            claimed,
            event["id"],
            "delivery_unconfirmed",
            "Send it again if I still need an answer.",
            attempt=f"unconfirmed-{event['id']}",
            identity={"session": "s1"},
            claimed_session="s1",
        )
    failed = state_json(claimed)
    assert owed(failed) == []
    assert {
        record["id"]: record["next_actor"]
        for record in failed["obligations"]
        if record["id"].startswith("update:")
    } == {f"update:{message['id']}": "user"}
    assert {
        item["input"]: (item["obligation"], item["reason"])
        for item in failed["workflows"]
    } == {
        picked["id"]: (f"update:{message['id']}", "handed_back"),
        message["id"]: (f"update:{message['id']}", "handed_back"),
    }

    retry = (
        say(claimed, asked, "retry") if again == "message" else choose(claimed, "skip")
    )
    again = state_json(claimed)
    assert [item["input"] for item in owed(again)] == [retry["id"]]
    assert [item["input"] for item in again["workflows"]] == [retry["id"]]


def test_settling_a_thread_widget_move_does_not_revive_its_superseded_move(
    claimed, printing, capsys
):
    page_dir = claimed
    session = service_model.page_claim(page_dir)
    assert session is not None
    lease_path = leases_model.waiter_lease_path(page_dir, session["id"])
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which regions?\n\n" + '<lf-options id="regions" multiple>'
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>'
            '<lf-option id="west" label="West"><strong>West</strong></lf-option>'
            "</lf-options>",
        },
    )
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "regions",
            "verb": "choose",
            "detail": {"value": ["east"]},
            "answered": False,
        },
    )
    selecting = state_json(page_dir)
    assert [item["widget"] for item in obligations_on_user(selecting)] == ["regions"]
    assert owed(selecting) == []
    assert selecting["workflows"] == []
    assert transaction_model.unacknowledged(events_model.read_events(page_dir), 0) == []
    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s1"})
    assert capsys.readouterr().out == ""

    answered = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "regions",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
    )
    completed = state_json(page_dir)
    assert obligations_on_user(completed) == []
    assert [item["input"] for item in owed(completed)] == [answered["id"]]
    sessions_model.prompt_turn("s1")
    receive_through(page_dir, last_deliverable_seq(page_dir))
    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s1"})
    blocked = json.loads(capsys.readouterr().out)
    assert "decision" not in blocked
    assert "1 acknowledged user update with no answer" in continued(blocked)
    assert answered["id"] in continued(blocked)

    append_carried_log_record(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": answered["id"]},
    )
    resumed = state_json(page_dir)
    assert [item["widget"] for item in obligations_on_user(resumed)] == ["regions"]
    assert owed(resumed) == []
    answered = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "regions",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
    )
    assert [item["input"] for item in owed(state_json(page_dir))] == [answered["id"]]

    thread_model.post_reply(
        page_dir, {"parent": asked["id"], "responds": answered["id"]}, "East noted."
    )
    assert owed(state_json(page_dir)) == []


def test_no_reply_clears_ephemeral_progress_in_browser_thread(page_dir):
    """Quiet `--no-reply` settlement supersedes an earlier `--ephemeral` progress message
    in the served browser thread (`completed_by: None`), even though `browser_thread`
    strips `turns` from its serialized output."""
    assert revisioning_model.activate_source(page_dir).error is None
    root = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Thanks!"},
    )
    step = thread_model.post_reply(
        page_dir,
        {"parent": root["id"], "responds": root["id"]},
        "Checking.",
        ephemeral=True,
    )
    assert step is not None
    thread_model.post_reply(
        page_dir,
        {"parent": root["id"], "responds": root["id"]},
        None,
        no_reply=True,
    )
    [thread] = served_thread(page_state(page_dir)["browser"])["threads"]
    progress = next(m for m in thread["msgs"] if m["id"] == step["id"])
    assert "completed_by" in progress and progress["completed_by"] is None


def test_no_reply_lifecycle_undo_title_history_and_refusals(page_dir):
    """A quiet `--no-reply` settlement leaves no visible message: it can title an
    untitled thread, never keeps a withdrawn parent alive as a ghost, stays out of
    `<lf-history>`, cannot be named as a reply parent, and refuses an already-answered
    reference with `no-reply-nothing-owed`."""
    from leaf.log.action_words import ActionWords
    from leaf.log.history import history as log_history

    assert revisioning_model.activate_source(page_dir).error is None
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "emoji": "👍",
            "anchor": {"section": None, "quote": "Ship dark"},
        },
    )
    settled = thread_model.post_reply(
        page_dir,
        {"parent": root["id"], "responds": root["id"]},
        None,
        no_reply=True,
    )
    assert settled is not None

    [thread] = served_thread(page_state(page_dir)["browser"])["threads"]
    assert thread["title"] == "Ship dark"
    assert [m["id"] for m in thread["msgs"]] == [root["id"]]

    # Repeating `--no-reply` on an already-answered reference refuses clearly.
    with pytest.raises(Rejected) as refused:
        thread_model.post_reply(
            page_dir,
            {"parent": root["id"], "responds": root["id"]},
            None,
            no_reply=True,
        )
    assert refused.value.findings[0].code == "no-reply-nothing-owed"

    # A `no_reply` id is never a valid reply parent.
    with pytest.raises(Rejected) as bad_parent:
        thread_model.post_reply(page_dir, {"parent": settled["id"]}, "Follow-up.")
    assert bad_parent.value.findings[0].code == "unknown-parent"

    # `<lf-history>` omits quiet settlements instead of emitting a blank reply row.
    from leaf.log.events import build_threads
    from leaf.log.thread_context import thread_names
    from leaf.serving.served_state.context import read_page

    events = events_model.read_events(page_dir)
    ctx = read_page(page_dir, events)
    reading = ctx.revision(1)
    rows = log_history(
        events,
        build_threads(events, {}),
        ActionWords(events, reading.registry, ctx.revision),
        thread_names(events),
        {},
    )
    assert settled["id"] not in {row["id"] for row in rows}

    # Undoing the root after `--no-reply` removes the thread completely (no ghost).
    append_carried_log_record(
        page_dir, {"kind": "undo", "author": "user", "undoes": root["id"]}
    )
    assert served_thread(page_state(page_dir)["browser"])["threads"] == []


def test_server_thread_attention_quiets_only_waiting_reaction_chips(page_dir):
    """Server-owned `thread.attention` stays None for a standalone waiting reaction
    chip, surfaces queued attention when words share the batch, falls through to an
    open `--todo` on the same thread, and surfaces once a reaction chip starts running."""
    from interact_support import record_claim

    assert revisioning_model.activate_source(page_dir).error is None
    record_claim(page_dir)

    # 1. Standalone waiting reaction chip -> quiet (None), then running -> surfaces.
    t1 = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "agent", "revision": 1, "text": "Shipped it."},
    )
    chip1 = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": t1["id"], "emoji": "👍"},
    )
    thread1 = next(
        t
        for t in served_thread(page_state(page_dir)["browser"])["threads"]
        if t["id"] == t1["id"]
    )
    assert thread1["attention"] is None

    # Starting work on the reaction chip makes its state running -> surfaces.
    sessions_model.prompt_turn("s1")
    thread_model.post_reply(
        page_dir,
        {"parent": chip1["id"], "responds": chip1["id"]},
        "Checking follow-up.",
        ephemeral=True,
    )
    thread1 = next(
        t
        for t in served_thread(page_state(page_dir)["browser"])["threads"]
        if t["id"] == t1["id"]
    )
    assert thread1["attention"] == f"update:{chip1['id']}"

    # 2. Unanswered text + reaction chip in the same batch -> NOT quiet.
    t2 = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "agent", "revision": 1, "text": "Ready?"},
    )
    append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": t2["id"], "text": "One tweak."},
    )
    chip2 = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": t2["id"], "emoji": "👍"},
    )
    thread2 = next(
        t
        for t in served_thread(page_state(page_dir)["browser"])["threads"]
        if t["id"] == t2["id"]
    )
    assert thread2["attention"] == f"update:{chip2['id']}"

    # 3. Open `--todo` + waiting reaction chip -> falls through to the `--todo`.
    t3 = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Rebuild it."},
    )
    todo_reply = thread_model.post_reply(
        page_dir,
        {"parent": t3["id"], "responds": t3["id"]},
        "On it.",
        todo="Rebuild the banner",
    )
    assert todo_reply is not None
    append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": todo_reply["id"], "emoji": "👍"},
    )
    thread3 = next(
        t
        for t in served_thread(page_state(page_dir)["browser"])["threads"]
        if t["id"] == t3["id"]
    )
    assert thread3["attention"] == todo_reply["id"]

    # 4. Owed thread-widget pick + waiting reaction chip -> NOT quiet.
    t4 = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Ship it?\n\n<lf-options id="ship-choice">'
            '<lf-option id="ship-yes" label="Yes"><strong>Yes</strong></lf-option>'
            '<lf-option id="ship-no" label="No"><strong>No</strong></lf-option>'
            "</lf-options>",
        },
    )
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "ship-choice",
            "verb": "choose",
            "detail": {"value": ["ship-yes"]},
            "answered": True,
        },
    )
    chip4 = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": t4["id"], "emoji": "👍"},
    )
    thread4 = next(
        t
        for t in served_thread(page_state(page_dir)["browser"])["threads"]
        if t["id"] == t4["id"]
    )
    assert thread4["attention"] == f"update:{chip4['id']}"


@pytest.mark.parametrize(
    ("group", "attention"),
    [('<lf-options id="choice">', True), ('<lf-options id="choice" settled>', False)],
    ids=["asking", "settled"],
)
def test_a_pick_the_server_admits_folds_the_log_once(
    page_dir, monkeypatch, group, attention
):
    """A pick's admission folds the log with the pick to decide whether it changes
    what the agent owes, and the state read that answers it, the row the server
    publishes and the next pick's admission each read the log it leaves. The server
    keeps that fold (`work_reading.page_work`), so a pick that changes what is owed
    folds the log once, and one that doesn't twice, since admission folded it as
    one that does. Every read answers as a fresh fold does, and keeps answering
    from the kept fold after the page's memory drops the revision's parse. Count
    folds rather than time, so contention cannot change the result."""
    (page_dir / "index.html").write_text(PAGE.replace(PAGE_GROUP, group, 1))
    stamp_version(page_dir)
    folds = []
    fold = work_reading_model.WorkReading.__init__
    monkeypatch.setattr(
        work_reading_model.WorkReading,
        "__init__",
        lambda reading, *args, **kwargs: (
            folds.append(len(args[0])) or fold(reading, *args, **kwargs)
        ),
    )
    with fresh_process():
        server = PageStateService(page_dir)
        server.page_state()
        folds.clear()
        for attempt, option in enumerate(("backfill-first", "flag-first")):
            # The revision is read again, as a cold history walk can make it be.
            page_memory_model.memo(page_dir, artifact_model._Readings).held.clear()
            status, answer = accept_event(
                page_dir,
                {
                    "kind": "action",
                    "revision": 1,
                    "widget": "choice",
                    "verb": "choose",
                    "detail": {"value": [option]},
                    "answered": True,
                    "attempt": f"pick-attempt-{attempt:010d}",
                },
            )
            assert status == 200, answer
            assert answer["event"]["attention"] is attention
            answered = server.page_state()
            server.activity_row()
        held = len(events_model.read_events(page_dir))
        assert folds == [held - 1] * (1 if attention else 2) + [held] * (
            1 if attention else 2
        )
    with fresh_process():
        fresh = PageStateService(page_dir).page_state()
    # Every part of the state but the moment each read was taken at.
    for state in (answered, fresh):
        del state["now"], state["taken"]
    assert answered == fresh


def test_a_refused_write_leaves_nothing_in_the_kept_fold(page_dir):
    """A command that admits several events admits each against the log with the
    ones before it, and appends none where any is refused. The fold kept of a trial
    log it admitted against is the reading of that log alone, so a later read in the
    process answers from the log the page holds."""
    stamp_version(page_dir)
    todo = {
        "kind": "todo",
        "author": "agent",
        "agent": "Claude",
        "session": "task-test",
        "subject": {"kind": "page"},
        "title": "Add a glossary",
    }
    with transaction_model.PageTransaction(page_dir) as page:
        with pytest.raises(Rejected):
            event_contracts_model.append_all_admitted(
                page, [todo, {"kind": "plan", "author": "agent", "steps": "none"}]
            )
        work = presence_model.read_work(page_dir, page.events)
    assert work.durable.log.owed == []
