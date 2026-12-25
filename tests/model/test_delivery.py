"""What a delivery carries: the events it names, the handling each event's case
asks for, the thread and widget context that makes a gesture readable, the bound
that keeps it small, and its id."""

import json
from copy import deepcopy
from types import SimpleNamespace
from urllib.parse import unquote

import model_folds as model
import pytest
from interact_support import (
    COMMAND_SUBJECTS,
    PAGE,
    PAGE_GROUP,
    _board,
    _start,
    answered_pick,
    append_carried_log_record,
    append_command,
    claim_page,
    declare_on_page,
    delivered,
    freeze_events,
    last_deliverable_seq,
    leaf,
    owed_answers,
    page_state,
    printed,
    receive_through,
    record_pick_revision,
    response_reference,
    served_thread,
    serving,
    stamp,
    stamp_version,
    state_json,
    thread_records,
    woken,
)
from model_folds import leaf_page

from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.agents import wake as wake_model
from leaf.agents.presence import read_work
from leaf.base import schema as schema_model
from leaf.base import standing as standing_model
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.log.action_words import action
from leaf.pages import vendoring as vendoring_model
from leaf.records import revisioning as revisioning_model
from leaf.records import tasks as tasks_model
from leaf.records import transaction as transaction_model
from leaf.records.event_contracts import hand_over
from leaf.records.event_facts import event_facts
from leaf.source import vocabulary as vocabulary_model
from leaf.source.registry import contract as registry_contract
from model.interact_contract import _stateful_page_declaration


def test_each_delivered_event_says_only_what_its_own_case_asks(page_dir, capsys):
    """Shared clauses travel once, and each event names only its applicable rules:
    its kind's, then the answer it owes, and no answer's where it owes none."""
    serving(page_dir, 1)
    revisioning_model.activate_source(page_dir)
    page_pick = {
        "kind": "action",
        "author": "user",
        "revision": 1,
        "widget": "w",
        "verb": "choose",
        "detail": {"value": ["a"]},
        "meaning": {
            "scope": "page",
            "unit": "w",
            "depends": ["a", "w"],
            "answer": None,
        },
    }
    thread_pick = {
        **page_pick,
        "meaning": {**page_pick["meaning"], "scope": "thread"},
    }
    drawing = {
        "strokes": [[[0, 0], [10, 10]]],
        "box": [640, 120],
        "viewport": [1200, 900],
        "scheme": "light",
    }
    for event in (
        {"kind": "comment", "id": "c1", "author": "user", "text": "hi"},
        {
            "kind": "comment",
            "id": "c2",
            "author": "user",
            "anchor": {"element": "w"},
            "drawing": drawing,
        },
        {"kind": "comment", "id": "c3", "author": "user", "text": "never mind"},
        {"kind": "resolve", "author": "user", "thread": "c3"},
        page_pick,
        thread_pick,
    ):
        append_carried_log_record(page_dir, event)

    claim_page(page_dir)
    assert session_model.cmd_wait(page_dir) == 0
    envelope, header, shown = delivered(capsys)
    handling = header["handling"]
    assert len(handling.values()) == len(set(handling.values()))
    assert shown[0]["handling"][0] in shown[1]["handling"]
    plain, drawn, closed, resolved, on_page, in_thread = (
        [handling[clause] for clause in event.get("handling", [])] for event in shown
    )
    declared = vocabulary_model.load_registry(page_dir)["$events"]
    [reading_a_drawing] = [
        c["text"]
        for c in declared["handling"]["comment"]
        if c.get("when") == {"required": ["drawing"]}
    ]
    replying = [c["text"] for c in declared["answering"]["reply"] if "when" not in c]
    # The envelope says once how this explicit wait is acknowledged; individual
    # events carry only their own handling and reply clauses.
    assert envelope["ack"] == "required"
    assert f"leaf delivery ack {envelope['id']}" in envelope["acknowledge"]
    assert "`leaf wait`" in envelope["acknowledge"]
    assert not any("delivery ack" in text for text in handling.values())
    assert plain[-len(replying) :] == replying
    # A drawn comment is told everything a plain one is, and how to read its drawing.
    assert reading_a_drawing in drawn
    assert [clause for clause in drawn if clause != reading_a_drawing] == plain
    # A request the user resolved before capture is still owed its answer, so it is
    # told what any comment is.
    assert closed == plain
    assert resolved == [declared["handling"]["resolve"][0]["text"]]
    # Neither pick lands on a widget either document holds, so neither owes an
    # answer; the page's own clauses reach only the page pick.
    page_only = [
        c["text"]
        for c in declared["handling"]["action"]
        if c.get("when", {}).keys() == {"not"}
        and '"const": "thread"' in json.dumps(c["when"]["not"])
    ]
    assert page_only
    assert all(text in on_page and text not in in_thread for text in page_only)
    assert not set(replying) & set(on_page + in_thread)


def test_active_handling_survives_a_broken_page_declaration(page_dir, capsys):
    """An event is delivered with the handling of the revision it was read under, so
    a page declaration the next revision cannot take leaves that handling intact."""
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None and activated.revision == 1
    registry = vocabulary_model.active_registry(page_dir)
    comment = {"kind": "comment", "id": "c1", "author": "user", "text": "hi"}
    active = registry_contract.event_clauses(
        {
            **comment,
            "answer": {"kind": "reply"},
            "thread": {"title": None},
        },
        registry,
    )
    (page_dir / "page").mkdir(exist_ok=True)
    (page_dir / "page" / "registry.json").write_text('{"$events": {"handling": ')

    serving(page_dir, 1)
    append_carried_log_record(page_dir, comment)

    claim_page(page_dir)
    assert session_model.cmd_wait(page_dir) == 0
    _, batch, [shown] = delivered(capsys)
    assert active and [batch["handling"][ref] for ref in shown["handling"]] == [
        c["text"] for c in active
    ]


def test_a_packages_clause_reads_the_answer_as_its_delivery_carries_it(
    tmp_path, monkeypatch
):
    """A clause's `when` may test any field the envelope declares, an owed answer's
    `ref` among them."""
    monkeypatch.chdir(tmp_path)
    (tmp_path / "told").mkdir()
    clause = {
        "when": {
            "required": ["answer"],
            "properties": {"answer": {"required": ["ref"]}},
        },
        "text": "Keep the reference.",
    }
    (tmp_path / "told" / "registry.json").write_text(
        json.dumps({"$events": {"handling": {"comment": [clause]}}})
    )
    page_dir = tmp_path / "asked"
    vendoring_model.cmd_init(page_dir, ("./told",))
    (page_dir / "index.html").write_text(leaf_page("Release", "<p>Ship it.</p>"))
    stamp_version(page_dir)
    comment = append_command(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "Why?"}
    )
    [batch] = freeze_events(page_dir, [comment])["batches"]
    [event] = batch["events"]
    assert event["answer"]["ref"]
    assert clause["text"] in [batch["handling"][ref] for ref in event["handling"]]


def test_delivery_without_a_layer_has_no_handling(page_dir):
    (page_dir / schema_model.LAYER_FILE).unlink()
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hello"}
    )
    [batch] = freeze_events(page_dir, [comment])["batches"]
    assert batch["handling"] == {}
    assert "handling" not in batch["events"][0]


def test_the_users_resolve_is_delivered_only_where_it_changes_what_is_owed(page_dir):
    """The user's resolve takes a thread off their list and leaves a request in it
    owed, with the work started on it, so closing or reopening the thread wakes
    nobody. It does retire a question the agent asked there, and the agent is told
    of that after pickup and after the work the question followed has ended, as it
    is of a reopening that puts the question back.
    """
    stamp_version(page_dir)

    def write(kind, **fields):
        event = append_command(page_dir, {"kind": kind, "author": "user", **fields})
        log = events_model.read_events(page_dir)
        selected = transaction_model.unacknowledged(log, event["seq"] - 1)
        assert selected == ([event] if event["attention"] else [])
        return event

    question = write("comment", revision=1, text="Please revise the plan.")
    assert question["attention"]
    newest = write("reply", parent=question["id"], text="Keep the launch small.")
    assert newest["attention"]
    receive_through(page_dir, newest["seq"])
    assert _start(page_dir, newest["id"], "Revising").exit_code == 0
    assert not write("resolve", thread=question["id"])["attention"]
    [owed] = owed_answers(page_dir)
    assert owed["input"] == newest["id"]
    assert [start["item"] for start in owed["started_by"]] == [newest["id"]]
    assert not write("reopen", thread=question["id"])["attention"]
    assert not write("resolve", thread=question["id"])["attention"]
    # The answer asks, so it reopens the thread, and its question waits on the user.
    answered = append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": newest["id"],
            "responds": newest["id"],
            "text": "The plan is revised. Ship it on Friday?",
            "question": True,
        },
    )
    assert owed_answers(page_dir) == []
    retired = write("resolve", thread=question["id"])
    assert retired["attention"]
    # Reopening the thread puts back the question the resolve ended, which the
    # agent is told of too.
    assert write("reopen", thread=question["id"])["attention"]
    # A task begun after the answer is separate work, with no pending response, and
    # it stands through the user closing and reopening the thread.
    opened = leaf(
        "thread",
        "reply",
        page_dir,
        question["id"],
        "--text",
        "Checking the change.",
        "--task",
        "Check the change",
    )
    assert opened.exit_code == 0, opened.output
    assert owed_answers(page_dir) == []
    with transaction_model.PageTransaction(page_dir) as page:
        hand_over(page)
    assert retired in transaction_model.unacknowledged(
        events_model.read_events(page_dir), newest["seq"]
    )
    assert not write(
        "read", messages=[{"message": answered["id"], "version": answered["id"]}]
    )["attention"]


def test_delivery_distinguishes_composing_an_question_from_changing_input_in_hand(
    page_dir,
):
    source = PAGE.replace(PAGE_GROUP, '<lf-options id="choice" multiple>').replace(
        "</section>", '<lf-draft id="draft"><pre>Blue room.</pre></lf-draft></section>'
    )
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)

    def action(widget, verb, detail, **answered):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": widget,
                "verb": verb,
                "detail": detail,
                **answered,
            },
        )

    # The multiple choice says it is answered only while its Done stands.
    composing = action("choice", "choose", {"value": ["flag-first"]}, answered=False)
    assert not composing["attention"]
    assert transaction_model.unacknowledged(events_model.read_events(page_dir), 0) == []
    completed = action("choice", "answer", {}, answered=True)
    assert completed["attention"]
    receive_through(page_dir, completed["seq"])
    # The agent takes the answered pick on as a task on its widget.
    assert (
        leaf(
            "task", "create", page_dir, "choice", "--title", "Build the choice"
        ).exit_code
        == 0
    )
    undone = append_command(
        page_dir,
        {
            "kind": "undo",
            "author": "user",
            "undoes": completed["id"],
            "answered": False,
        },
    )
    assert undone["attention"]
    # The question is unfinished again, but the agent is already acting on its pick.
    changed = action("choice", "choose", {"value": ["backfill-first"]}, answered=False)
    assert changed["attention"]
    assert append_command(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": changed["id"], "answered": False},
    )["attention"]
    quiet = action("draft", "edit", {"value": "Green room."}, answered=True)
    assert not quiet["attention"]
    assert not append_command(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": quiet["id"], "answered": False},
    )["attention"]
    quiet = action("draft", "edit", {"value": "Red room."}, answered=True)
    assert (
        leaf("task", "create", page_dir, "draft", "--title", "Edit the draft").exit_code
        == 0
    )
    edited = action("draft", "edit", {"value": "Orange room."}, answered=True)
    assert edited["attention"]
    # Being heard for the work it changes doesn't make an edit a pressed button.
    [batch] = freeze_events(page_dir, [changed, edited])["batches"]
    assert not any("pressed a button" in told for told in batch["handling"].values())
    selected = transaction_model.unacknowledged(
        events_model.read_events(page_dir), completed["seq"]
    )
    assert quiet not in selected
    assert undone in selected and changed not in selected


def test_recordless_requests_wake_without_user_questions(page_dir, sessionless, capsys):
    from leaf.agents.presence import read_work
    from leaf.base.files import latest_revision

    (page_dir / "page").mkdir(exist_ok=True)
    declaration = _stateful_page_declaration(page_dir, "lf-archive")
    verb = {"unit": "widget", "detail": {}}
    declaration["verbs"] = {
        "archive": {**verb, "attention": True},
        "edit": verb,
    }
    declare_on_page(
        page_dir, lambda registry: registry.__setitem__("lf-archive", declaration)
    )
    source = PAGE.replace(
        "</section>", '<lf-archive id="row">Archive this</lf-archive></section>'
    )
    (page_dir / "index.html").write_text(source)
    serving(page_dir, 1)
    stamp_version(page_dir)

    def action(verb, widget="row"):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": latest_revision(page_dir),
                "widget": widget,
                "verb": verb,
                "detail": {},
            },
        )

    def work():
        return read_work(page_dir, events_model.read_events(page_dir)).durable

    assert work().questions["all"] == []
    quiet = action("edit")
    assert not quiet["attention"]
    first = action("archive")
    assert first["attention"]
    assert work().questions["all"] == []
    assert owed_answers(page_dir) == []
    assert session_model.cmd_wait(page_dir) == 0
    payload, batch, events = printed(capsys.readouterr().out)
    assert [event["id"] for event in events] == [quiet["id"], first["id"]]
    assert not any("answer" in event for event in events)
    # Only the verb that declares `attention` is a button the user looks under.
    assert [
        any("pressed a button" in batch["handling"][ref] for ref in event["handling"])
        for event in events
    ] == [False, True]
    delivery_ack_model.receive_delivery(delivery_model.read_delivery(payload["id"]))
    assert page_state(page_dir)["user_unacknowledged"] == 0

    repeated = action("archive")
    assert repeated["attention"]
    assert not action("edit")["attention"]
    (page_dir / "index.html").write_text(
        source.replace("Archive this", "Archive this row")
    )
    note = stamp_version(page_dir)
    assert not note["attention"]
    assert work().workflows == []
    # A stamp settles the receipt; taking back the requested state still needs
    # to reach the agent, just as changing it again does.
    undone = append_command(
        page_dir, {"kind": "undo", "author": "user", "undoes": repeated["id"]}
    )
    assert undone["attention"]
    fresh = action("archive")
    assert fresh["attention"]
    assert transaction_model.unacknowledged(
        events_model.read_events(page_dir), first["seq"]
    ) == [undone, fresh]

    # The same declaration belongs to a widget in a thread message.
    thread = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": latest_revision(page_dir),
            "text": "An optional command:\n\n"
            + '<lf-archive id="thread-row">Archive this</lf-archive>',
        },
    )
    thread_move = action("archive", "thread-row")
    assert thread_move["attention"]
    assert "answer" not in thread_move["meaning"]
    assert owed_answers(page_dir) == []
    append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": thread["id"],
            "text": "Archived.",
        },
    )
    assert not any(item["input"] == thread_move["id"] for item in work().workflows)
    assert action("archive", "thread-row")["attention"]


def test_widget_actions_withdrawals_reports_and_errors_remain_deliverable(page_dir):
    source = PAGE.replace(
        "</section>",
        '<lf-options id="permit"><lf-option id="publish">Publish</lf-option>'
        '<lf-option id="hold">Keep it private</lf-option></lf-options></section>',
    )
    source = source.replace(
        "</section>",
        '<lf-test-tasks id="tasks"><lf-test-task id="task" status="active"><strong>Check</strong></lf-test-task></lf-test-tasks></section>',
    )
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)
    done = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "permit",
            "verb": "choose",
            "detail": {"value": ["publish"]},
            "answered": True,
        },
    )
    undo = append_command(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": done["id"], "answered": False},
    )
    report = append_command(
        page_dir,
        {
            "kind": "report",
            "author": "agent",
            "revision": 1,
            "widget": "task",
            "verb": "status",
            "detail": {"value": "done"},
        },
    )
    error = append_command(
        page_dir,
        {
            "kind": "error",
            "author": "page",
            "revision": 1,
            "text": "The task view failed.",
        },
    )
    assert transaction_model.unacknowledged(events_model.read_events(page_dir), 0) == [
        undo,
        report,
        error,
    ]
    assert all(event["attention"] for event in (done, undo, report, error))
    assert page_state(page_dir)["user_unacknowledged"] == 1


def test_first_delivery_carries_thread_title_without_repeating_messages(page_dir):
    stamp_version(page_dir)
    serving(page_dir, 1)
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Which space will be easier for everyone to find?",
        },
    )
    named = leaf("thread", "edit", page_dir, root["id"], "--title", "Workshop venue")
    assert named.exit_code == 0, named.output
    claim_page(page_dir)
    waited = leaf("wait", page_dir)
    assert waited.exit_code == 0, waited.output
    _, header, shown = woken(waited.output)
    assert [event["id"] for event in shown] == [root["id"]]
    assert header["threads"] == [
        {
            "id": root["id"],
            "title": "Workshop venue",
            "anchor": None,
            "resolved": None,
            "elided": {"messages": 0, "actions": 0},
            "messages": [],
            "summaries": [],
            "actions": [],
        }
    ]


def test_a_delivered_reply_carries_the_thread_it_lands_in(page_dir, capsys):
    """A reply event names the message it answers and nothing else about its
    thread, and the agent's own answers are never delivered at all — they are
    not the user's news. So a follow-up reaches a session that has compacted, or
    one picking the page up, as an id it cannot resolve, and the answer goes out
    against half a thread. The envelope carries the rest: the anchor the
    thread hangs on and the messages the lines below it do not repeat."""
    serving(page_dir, 1)
    opened = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "why forty rather than four?",
            "anchor": {"element": "s-1", "quote": "one in about 40"},
        },
    )
    answered = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": opened["id"],
            "text": "the vendor has acknowledged it without naming a date",
        },
    )
    # Acknowledged, so the opening comment is off every later batch. That and
    # the agent's own answer — which, being nobody's news, was never on one —
    # leave the envelope as the only route to what was said.
    receive_through(page_dir, 1)
    followed = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": answered["id"],
            "text": "and if their release slips?",
        },
    )

    assert session_model.cmd_wait(page_dir) == 0
    _, header, shown = delivered(capsys)
    assert [e["id"] for e in shown] == [followed["id"]]
    assert {key: shown[0]["answer"][key] for key in ("kind", "parent", "responds")} == {
        "kind": "reply",
        "parent": followed["id"],
        "responds": followed["id"],
    }
    named = tasks_model.ANSWER_REF.fullmatch(shown[0]["answer"]["ref"])
    assert named is not None and unquote(named[3]) == str(page_dir)
    [thread] = header["threads"]
    assert thread["id"] == opened["id"]
    assert thread["anchor"] == {"element": "s-1", "quote": "one in about 40"}
    assert thread["resolved"] is None
    assert [(m["id"], m["author"]) for m in thread["messages"]] == [
        (opened["id"], "user"),
        (answered["id"], "agent"),
    ]
    assert "without naming a date" in thread["messages"][1]["text"]

    # A new thread carries its metadata without repeating the opening message.
    receive_through(page_dir, last_deliverable_seq(page_dir))
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "separately — the rollout"},
    )
    assert session_model.cmd_wait(page_dir) == 0
    _, fresh, _ = delivered(capsys)
    [new_thread] = fresh["threads"]
    assert new_thread["title"] is None
    assert new_thread["messages"] == []

    # The user resolving a thread from the panel posts a resolve naming the thread,
    # its only pointer at it.
    receive_through(page_dir, last_deliverable_seq(page_dir))
    append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "user", "thread": opened["id"]}
    )
    assert session_model.cmd_wait(page_dir) == 0
    _, closed_batch, _ = delivered(capsys)
    [closed] = closed_batch["threads"]
    assert (closed["id"], closed["resolved"]) == (opened["id"], "user")


def test_a_delivered_message_carries_the_words_a_revision_rewrote_under_its_thread(
    page_dir, capsys
):
    """A revision that rewrites the words a thread quotes moves the thread onto their
    section, and the page no longer shows them. The user's next message there reaches
    the agent with the opening comment's anchor, whose quote says what the thread is
    about, as `page state` tells a later session."""
    original = PAGE.replace("<h2>Plan</h2>", '<h2>Plan</h2><p id="wording">Alpha</p>')
    (page_dir / "index.html").write_text(original)
    stamp_version(page_dir)
    opened = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep this word.",
            "anchor": {"element": "wording", "quote": "Alpha"},
        },
    )
    (page_dir / "index.html").write_text(original.replace("Alpha", "Beta"))
    revised = stamp(page_dir, "Reworded the plan")
    assert revised.exit_code == 0, revised.output
    serving(page_dir, 1)
    receive_through(page_dir, last_deliverable_seq(page_dir))
    followed = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": opened["id"],
            "text": "Why did this change?",
        },
    )

    assert session_model.cmd_wait(page_dir) == 0
    _, header, shown = delivered(capsys)
    assert [e["id"] for e in shown] == [followed["id"]]
    [thread] = header["threads"]
    assert thread["anchor"] == {"element": "wording"}
    assert thread["messages"][0]["anchor"] == opened["anchor"]
    later = state_json(page_dir, opened["id"])
    assert later["content"][0]["anchor"] == opened["anchor"]


def test_a_delivered_gesture_on_a_sent_widget_carries_its_thread(page_dir, capsys):
    """An action names a widget, and a widget an agent sent lives in
    thread markup rather than in any version. Neither the id nor the option it
    chose means anything without the message that asked, so the envelope
    resolves the widget to its thread and brings the markup along. An undo
    belongs to the thread holding the gesture it takes back."""
    subjects = (
        '<lf-test-plan id="hub"><lf-test-task id="goal" status="active">'
        "<strong>Goal</strong>" + COMMAND_SUBJECTS + "</lf-test-task></lf-test-plan>"
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("</section>", subjects + "</section>")
    )
    stamp_version(page_dir)
    serving(page_dir, 1)
    # A second thread carrying a widget of its own, so resolving the acted
    # widget to its thread is a result and not the only answer available.
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "And which region first?\n\n" + '<lf-options id="rg">'
            '<lf-option id="r-eu" label="EU"><strong>EU</strong></lf-option>'
            "</lf-options>",
        },
    )
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which mitigations should I carry into the patch?\n\n"
            + '<lf-options id="gm">\n'
            '<lf-option id="m-cap" label="Cap retries" recommended><strong>Cap retries</strong> '
            "Bound retry load.</lf-option>"
            '<lf-option id="m-alert" label="Alert"><strong>Alert</strong></lf-option>'
            "</lf-options>",
        },
    )
    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "gm",
            "verb": "choose",
            "detail": {"value": ["m-cap"]},
            "answered": True,
        },
    )

    claim_page(page_dir)
    assert session_model.cmd_wait(page_dir) == 0
    _, header, shown = delivered(capsys)
    assert [e["id"] for e in shown] == [chose["id"]]
    [thread] = header["threads"]
    assert thread["id"] == asked["id"]
    # The HTML, because `m-cap` is a word only the question spells out.
    assert 'id="m-cap"' in thread["messages"][0]["text"]
    # And the pick in words, read from that message: the group is left
    # out because it only encloses the option chosen in it.
    assert shown[0]["says"] == {"m-cap": "Cap retries Bound retry load."}
    assert shown[0]["names"] == {"m-cap": "Cap retries"}
    # The line that wakes the session quotes the pick in the same words.
    assert (
        delivery_model.quoted_input(events_model.read_events(page_dir), [chose])
        == "The user chose “Cap retries Bound retry load.”"
    )

    # In force, so a later delivery in this thread carries what the user
    # settled. Without it the agent meets the question with no answer under it
    # and replies reopening a list they have already ticked.
    receive_through(page_dir, last_deliverable_seq(page_dir))
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": asked["id"],
            "text": "that is the list",
        },
    )
    assert session_model.cmd_wait(page_dir) == 0
    _, batch, _ = delivered(capsys)
    [carried] = batch["threads"]
    assert [
        (a["author"], a["widget"], a["verb"], a["detail"]) for a in carried["actions"]
    ] == [("user", "gm", "choose", {"value": ["m-cap"]})]

    # Taken back, and the thread stops carrying it — the log keeps the
    # gesture, and no reading of the log stands on it.
    receive_through(page_dir, last_deliverable_seq(page_dir))
    undone = append_carried_log_record(
        page_dir, {"kind": "undo", "author": "user", "undoes": chose["id"]}
    )
    assert session_model.cmd_wait(page_dir) == 0
    _, withdrawn_batch, _ = delivered(capsys)
    [withdrawn] = withdrawn_batch["threads"]
    assert withdrawn["id"] == asked["id"]
    assert withdrawn["actions"] == []

    # Chosen again: the waking line leaves out the pick the user took back, and ends
    # on the decision that stands.
    rechose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "gm",
            "verb": "choose",
            "detail": {"value": ["m-cap"]},
            "answered": True,
        },
    )
    pick = "“Cap retries Bound retry load.”"
    assert delivery_model.quoted_input(
        events_model.read_events(page_dir), [chose, undone, rechose]
    ) == (f"The user took back {pick}; the user chose {pick}")


def test_the_waking_line_quotes_a_long_message_whole(page_dir):
    """Auto mode's classifier reads the waking line and not the delivery, so a
    message whose last words qualify its request reaches it with those words."""
    stamp_version(page_dir)
    request = "Merge the pull request once the checks pass. " * 10
    text = request + "\n\nActually, don't merge it: I want to read the diff first."
    wrote = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": text}
    )
    assert delivery_model.quoted_input(events_model.read_events(page_dir), [wrote]) == (
        f"The user wrote “{request}Actually, don't merge it: I want to read the diff"
        " first.”"
    )


def test_the_waking_line_quotes_the_draft_a_question_was_answered_with(page_dir):
    """Saving a draft the page asks for is the user's answer in their own words, so the
    line holds those and not the author's words they replaced."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            '<lf-draft id="letter" required><pre>Pay by 8 January.</pre></lf-draft>'
            "</section>",
        )
    )
    stamp_version(page_dir)
    saved = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "letter",
            "verb": "edit",
            "detail": {"value": "Pay by 15 January."},
            "answered": True,
        },
    )
    assert (
        delivery_model.quoted_input(events_model.read_events(page_dir), [saved])
        == "The user wrote “Pay by 15 January.”"
    )
    undone = append_command(
        page_dir,
        {"kind": "undo", "author": "user", "undoes": saved["id"], "answered": False},
    )
    events = events_model.read_events(page_dir)
    assert delivery_model.quoted_input(events, [undone]) == ""


def test_the_waking_line_gives_each_command_sent_to_a_widget(
    tmp_path, initialized_page
):
    """Two agents launched from a fleet are two requests, so neither replaces the
    other."""
    page_dir = initialized_page(tmp_path / "page", ("default", "fleet"))
    (page_dir / "index.html").write_text(
        PAGE.replace("</section>", '<lf-fleet id="fleet"></lf-fleet></section>')
    )
    stamp_version(page_dir)
    for request in ("r1", "r2"):
        detail = {"request": request, "asked": "2026-01-01T10:00:00Z", "prompt": "Tidy"}
        append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "fleet",
                "verb": "launch",
                "detail": detail,
            },
        )
    line = waking_line(page_dir)
    assert line.count('"verb":"launch"') == 2
    assert '"request":"r1"' in line


def test_a_saved_draft_names_only_the_paragraphs_the_user_changed(page_dir):
    """While the user adds a line to a letter, a version changes its date, and their save
    holds both. The agent is handed the letter whole, and the user's line alone as what
    they wrote, in the line that wakes it too."""
    letter = "Dear Mrs Okonjo,\n\nCould we start from {}?\n\nWith thanks"
    for month in ("May", "June"):
        (page_dir / "index.html").write_text(
            PAGE.replace(
                "</section>",
                f'<lf-draft id="letter" required><pre>{letter.format(month)}</pre>'
                "</lf-draft></section>",
            )
        )
        stamp_version(page_dir)
    value = f"{letter.format('June')}\n\nP.S. The family sends its love."
    saved = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 2,
            "widget": "letter",
            "verb": "edit",
            "detail": {"value": value},
            "answered": True,
        },
    )
    [batch] = freeze_events(page_dir, [saved])["batches"]
    [handed] = batch["events"]
    assert handed["detail"] == {"value": value}
    assert handed["words"] == ["P.S. The family sends its love."]
    assert (
        delivery_model.quoted_input(events_model.read_events(page_dir), [saved])
        == "The user wrote “P.S. The family sends its love.”"
    )


def test_a_save_that_only_removes_a_paragraph_answers_and_quotes_nothing(page_dir):
    """The user takes a paragraph out of a letter the page asks for and saves. That
    answers the question and wakes the agent, with the letter as it now stands. Nothing
    is quoted as what they wrote, since they wrote no words."""
    letter = "Dear Mrs Okonjo,\n\nCould we start from May?\n\nWith thanks"
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            f'<lf-draft id="letter" required><pre>{letter}</pre></lf-draft></section>',
        )
    )
    stamp_version(page_dir)
    value = "Dear Mrs Okonjo,\n\nWith thanks"
    saved = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "letter",
            "verb": "edit",
            "detail": {"value": value},
            "answered": True,
        },
    )
    events = events_model.read_events(page_dir)
    work = read_work(page_dir, events)
    [question] = work.durable.questions["all"]
    assert standing_model.answered(question)
    assert question["answer"]["event"]["id"] == saved["id"]
    assert delivery_model.wake_inputs([saved], work) == [saved]
    [batch] = freeze_events(page_dir, [saved])["batches"]
    [handed] = batch["events"]
    assert handed["detail"] == {"value": value}
    assert "words" not in handed
    assert delivery_model.quoted_input(events, [saved]) == ""


def test_the_waking_line_quotes_no_gesture_that_answers_no_question(page_dir):
    """A card moved between columns names the card, whose words would read to auto
    mode's classifier as a pick of them: moving "Merge the pull request" is no
    request to merge it."""
    card = ("a", "", "Merge the pull request")
    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", _board([card], [("b", "", "B")]) + "</main>")
    )
    stamp_version(page_dir)
    moved = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "b1",
            "verb": "move",
            "detail": {"unit": "a", "value": "c-done", "rank": "0i"},
        },
    )
    undone = append_command(
        page_dir, {"kind": "undo", "author": "user", "undoes": moved["id"]}
    )
    events = events_model.read_events(page_dir)
    assert delivery_model.quoted_input(events, [moved, undone]) == ""


SUGGESTION = (
    '<lf-suggestion id="{}">\n<lf-old><p>Lock the gate at dusk.</p></lf-old>'
    "<lf-new><p>Lock the gate at 8 pm.</p></lf-new></lf-suggestion>"
)


DECIDED = (
    ' The user sent {{"widget":"{0}","verb":"decide","detail":{{"outcome":"{1}"}},'
    '"says":{{"{0}":"Lock the gate at dusk. Lock the gate at 8 pm."}}}}'
)
ANSWERED = (
    '{"widget":"branches","verb":"done","detail":{"answered":{"csv":"Delete",'
    '"nav":"Keep"},"changed":[],"left":{}},"says":{"branches":"Branch csv-import '
    'new-nav"}}'
)
TABLE = [
    ("branches", "answer", {"row": "csv", "answer": "Delete"}, False),
    ("branches", "answer", {"row": "nav", "answer": "Keep"}, False),
    (
        "branches",
        "done",
        {"answered": {"csv": "Delete", "nav": "Keep"}, "changed": [], "left": {}},
        True,
    ),
]


@pytest.mark.parametrize(
    ("acts", "said"),
    [
        pytest.param(
            [("gate", "decide", {"outcome": "reject"}, True)],
            DECIDED.format("gate", "reject"),
            id="reject",
        ),
        pytest.param(
            [("gate", "decide", {"outcome": "accept"}, True)],
            DECIDED.format("gate", "accept"),
            id="accept",
        ),
        pytest.param(
            [("sent", "decide", {"outcome": "reject"}, True)],
            DECIDED.format("sent", "reject"),
            id="thread-suggestion-rejected",
        ),
        pytest.param(TABLE, f" The user sent {ANSWERED}", id="table-all"),
        pytest.param(
            [*TABLE, "undo"],
            f" The user took back {ANSWERED}",
            id="table-undone",
        ),
        pytest.param(
            [("branches", "done", {**TABLE[2][2], "left": {"nav": "Keep"}}, True)],
            " The user sent " + ANSWERED.replace('"left":{}', '"left":{"nav":"Keep"}'),
            id="table-some",
        ),
        pytest.param(
            [
                (
                    "look",
                    "choose",
                    {"values": {"tone": "loud"}, "changed": ["tone"]},
                    True,
                )
            ],
            ' The user sent {"widget":"look","verb":"choose","detail":{"values":'
            '{"tone":"loud"},"changed":["tone"]},"says":{"look":"Tone Use it"}}',
            id="form-send",
        ),
        pytest.param(
            [
                ("fence", "choose", {"value": ["wire"]}, True),
                ("fence", "choose", {"value": ["none"]}, True),
            ],
            " The user chose “No fence”",
            id="second-pick-before-heard",
        ),
        pytest.param(
            [
                ("crops", "choose", {"value": ["bean", "leek"]}, False),
                ("crops", "answer", {}, True),
                ("crops", "choose", {"value": ["bean"]}, True),
            ],
            " The user chose “Beans”",
            id="unticked-after-done",
        ),
        pytest.param(
            [("crops", "answer", {}, True)],
            ' The user sent {"widget":"crops","verb":"answer","detail":{},"says":{},'
            '"picked":[]}',
            id="done-with-nothing-ticked",
        ),
    ],
)
def test_the_waking_line_says_what_the_user_did(tmp_path, initialized_page, acts, said):
    """Auto mode reads the waking line and not the delivery. The elements a decision,
    a table's Done or a form's send names hold what the user refused or left as well as
    what they chose, so the line gives the act itself. A pick the user replaced before
    the agent heard of it is no longer their choice."""
    page_dir = initialized_page(tmp_path / "page", ("default", "table", "playground"))
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            SUGGESTION.format("gate")
            + '<lf-group id="g-branches" label="Delete which?">'
            '<lf-table id="branches" answers="Delete, Keep"><table>'
            "<thead><tr><th>Branch</th></tr></thead><tbody>"
            '<tr id="csv" data-answer="Delete"><td>csv-import</td></tr>'
            '<tr id="nav" data-answer="Keep"><td>new-nav</td></tr>'
            "</tbody></table></lf-table></lf-group>"
            '<lf-playground id="look" label="Which tone?"><form>'
            '<label id="tone">Tone <input name="tone" value="calm" /></label>'
            "<button>Use it</button></form></lf-playground>"
            '<lf-group id="g-fence" label="Which fence?"><lf-options id="fence">'
            '<lf-option id="wire" label="Wire mesh"><p>Wire mesh</p></lf-option>'
            '<lf-option id="none" label="No fence"><p>No fence</p></lf-option>'
            "</lf-options></lf-group>"
            '<lf-group id="g-crops" label="Which crops?">'
            '<lf-options id="crops" multiple>'
            '<lf-option id="bean" label="Beans"><p>Beans</p></lf-option>'
            '<lf-option id="leek" label="Leeks"><p>Leeks</p></lf-option>'
            "</lf-options></lf-group></section>",
        )
    )
    stamp_version(page_dir)
    append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Shall I change it?\n\n" + SUGGESTION.format("sent"),
        },
    )
    for act in acts:
        if act == "undo":
            done = events_model.read_events(page_dir)[-1]["id"]
            undo = {"kind": "undo", "author": "user", "undoes": done}
            append_command(page_dir, {**undo, "answered": False})
            continue
        widget, verb, detail, answered = act
        append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": widget,
                "verb": verb,
                "detail": detail,
                "answered": answered,
            },
        )
    assert waking_line(page_dir) == said


def test_the_waking_line_quotes_the_later_of_two_tabs_picks(page_dir):
    """The user picks in one tab, then differently in another still showing the
    earlier version. The later pick stands, and is the one quoted."""
    for heading in ("Fence", "The fence"):
        (page_dir / "index.html").write_text(
            PAGE.replace(
                "</section>",
                f'<h3>{heading}</h3><lf-options id="fence">'
                '<lf-option id="wire" label="Wire mesh"><p>Wire mesh</p></lf-option>'
                '<lf-option id="none" label="No fence"><p>No fence</p></lf-option>'
                "</lf-options></section>",
            )
        )
        stamp_version(page_dir)
    for revision, option in ((2, "wire"), (1, "none")):
        append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": revision,
                "widget": "fence",
                "verb": "choose",
                "detail": {"value": [option]},
                "answered": True,
            },
        )
    assert waking_line(page_dir) == " The user chose “No fence”"


def test_the_waking_line_quotes_an_edited_message_as_it_reads(page_dir):
    """A message the user edits before the agent hears of it is quoted once, in its
    new words, and not at all once they take it back."""
    stamp_version(page_dir)
    wrote = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Halve this"},
    )
    append_command(
        page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": wrote["id"],
            "base": wrote["id"],
            "text": "Double this",
        },
    )
    assert waking_line(page_dir) == " The user wrote “Double this”"
    append_command(page_dir, {"kind": "undo", "author": "user", "undoes": wrote["id"]})
    assert waking_line(page_dir) == ""


def waking_line(page_dir):
    """What the line that wakes the page's session says after its opening."""
    with transaction_model.PageTransaction(page_dir) as page:
        work = read_work(page_dir, page.events)
        inputs = delivery_model.wake_inputs(
            delivery_model.deliverable(page, work), work
        )
        assert inputs
        opening = f"{page_dir} has new input, which arrives with this message."
        line = wake_model.input_line(page, inputs)
    assert line.startswith(opening)
    return line.removeprefix(opening)


def test_a_delivered_gesture_says_what_the_user_chose_on_their_version(
    page_dir, capsys
):
    """A page gesture is recorded as ids, and the agent reading the batch may
    hold none of the page: it compacted, or another session wrote it. The
    envelope spells out the elements the gesture names, from the revision the
    user pressed on, so a later version that rewords an option does not
    change what they chose. Done on a group whose pick another verb records
    says that pick, as the choice worded it, not every word of the group,
    and an undo says what it takes back."""
    asked = PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>', 1)
    (page_dir / "index.html").write_text(asked)
    stamp_version(page_dir)
    (page_dir / "index.html").write_text(
        asked.replace("Ship dark.", "Ship behind the flag, reworded.").replace(
            "<strong>Flag first</strong>", "<strong>Reworded choice</strong>"
        )
    )
    advanced = stamp(page_dir, "Reworded the first plan")
    assert advanced.exit_code == 0, advanced.output
    serving(page_dir, 1)

    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": False,
        },
    )
    answered = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 2,
            "widget": "plan-choice",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
    )
    claim_page(page_dir)
    assert session_model.cmd_wait(page_dir) == 0
    _, _, shown = delivered(capsys)
    assert [e["id"] for e in shown] == [chose["id"], answered["id"]]
    assert chose["attention"] is False
    [chosen] = freeze_events(page_dir, [chose])["batches"][0]["events"]
    assert chosen["names"] == {"flag-first": "Flag first"}
    # A session that missed the delivery reads the same facts on the choice in force.
    read = leaf("page", "state", page_dir)
    assert read.exit_code == 0, read.output
    [in_force] = [
        entry
        for entry in json.loads(read.output)["state"]
        if entry["seq"] == chose["seq"]
    ]
    facts = ("subject", "threads", "says", "names")
    assert {key: in_force[key] for key in facts} == {key: chosen[key] for key in facts}
    # Done says the answer it completes, whatever it goes with.
    assert shown[1]["says"] == chosen["says"]
    assert shown[1]["names"] == chosen["names"]

    receive_through(page_dir, last_deliverable_seq(page_dir))
    append_carried_log_record(
        page_dir, {"kind": "undo", "author": "user", "undoes": chose["id"]}
    )
    assert session_model.cmd_wait(page_dir) == 0
    _, _, [undone] = delivered(capsys)
    assert undone["says"] == {
        "flag-first": "effort: low risk: med Flag first Ship dark."
    }
    assert undone["names"] == {"flag-first": "Flag first"}


def test_an_event_says_the_words_the_user_was_reading(page_dir):
    """A comment on something the user changed, or a gesture on what holds it, reaches
    the agent in the words standing on the page as they acted, not those the author
    wrote, which an agent would otherwise revise. A comment made before the change
    keeps the words it was made on."""
    draft = '<lf-draft id="{}"><pre>Pay by 8 January.</pre></lf-draft>'
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            f'<div id="around">{draft.format("letter")}</div>'
            '<div id="fix"><lf-suggestion id="sug"><lf-old>Old rate</lf-old>'
            "<lf-new>New rate</lf-new></lf-suggestion></div>"
            '<lf-board id="moves"><lf-column id="todo" label="To do">'
            f'<lf-card id="card" label="Letter">{draft.format("inner")}</lf-card>'
            '</lf-column><lf-column id="doing" label="Doing"></lf-column></lf-board>'
            "</section>",
        )
    )
    stamp_version(page_dir)
    claim_page(page_dir)

    def post(kind, **fields):
        return append_command(
            page_dir, {"kind": kind, "author": "user", "revision": 1, **fields}
        )

    def act(widget, verb, detail, **answered):
        return post("action", widget=widget, verb=verb, detail=detail, **answered)

    def comment(element):
        return post("comment", anchor={"element": element}, text="Shorter, please.")

    def excerpts(*comments):
        [batch] = freeze_events(page_dir, list(comments))["batches"]
        about = {thread["id"]: thread["about"] for thread in batch["threads"]}
        return [about[made["id"]]["excerpt"] for made in comments]

    before = [comment("letter"), comment("fix")]
    for draft_id in ("letter", "inner"):
        saved = {"value": "Pay by 15 January."}
        act(draft_id, "edit", saved, answered=True)
    act("sug", "decide", {"outcome": "accept"}, answered=True)

    after = [comment(each) for each in ("letter", "around", "fix")]
    assert excerpts(*after) == ["Pay by 15 January.", "Pay by 15 January.", "New rate"]
    # A second decision, as from a stale tab, says all the suggestion proposed.
    again = act("sug", "decide", {"outcome": "reject"}, answered=True)
    assert again["facts"]["says"] == {"sug": "Old rate New rate"}
    assert excerpts(*before) == ["Pay by 8 January.", "Old rate New rate"]
    move = act("moves", "move", {"unit": "card", "value": "doing", "rank": "n"})
    [batch] = freeze_events(page_dir, [move])["batches"]
    assert batch["events"][0]["says"] == {"card": "Pay by 15 January."}
    opened = leaf(
        *("thread", "create", page_dir, "--element", "letter"),
        *("--title", "Letter", "--text", "Is this date right?"),
    )
    assert opened.exit_code == 0, opened.output
    asked = events_model.read_events(page_dir)[-1]
    assert asked["facts"]["element"]["says"] == "Pay by 15 January."


def test_a_reply_that_restates_a_draft_says_its_new_words(page_dir):
    """The agent rewrites a draft the user had rewritten and moves the thread onto it
    in one reply, which activates that version. The thread is then about the agent's
    words, not the user's earlier ones."""
    page = PAGE.replace(
        "</section>", '<lf-draft id="letter"{}><pre>{}</pre></lf-draft></section>'
    )
    (page_dir / "index.html").write_text(
        page.replace("{}", "", 1).replace("{}", "Dear Sam,")
    )
    stamp_version(page_dir)
    claim_page(page_dir)
    user = {"author": "user", "revision": 1}
    append_command(
        page_dir,
        {
            **user,
            "kind": "action",
            "widget": "letter",
            "verb": "edit",
            "detail": {"value": "Hi Sam!"},
            "answered": True,
        },
    )
    asked = append_command(
        page_dir,
        {**user, "kind": "comment", "anchor": {"element": "letter"}, "text": "Formal."},
    )
    [batch] = freeze_events(page_dir, [asked])["batches"]
    (page_dir / "index.html").write_text(
        page.replace("{}", " restated", 1).replace("{}", "Dear Mr Lee,")
    )
    replied = leaf(
        *("thread", "reply", batch["events"][0]["answer"]["ref"]),
        *("--element", "letter", "--done", "--text", "Made it formal."),
    )
    assert replied.exit_code == 0, replied.output
    again = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 2,
            "text": "Shorter.",
            "anchor": {"element": "letter"},
        },
    )
    reply = next(e for e in events_model.read_events(page_dir) if e["kind"] == "reply")
    assert reply["facts"]["element"]["says"] == "Dear Mr Lee,"
    assert again["facts"]["element"]["says"] == "Dear Mr Lee,"


def test_a_form_is_excerpted_beside_the_values_it_sent(tmp_path, initialized_page):
    """A form is named by its own words, which would bury what the user set in it: an
    agent that cut the state short once read the settings they sent and missed the one
    they had changed since."""
    page_dir = initialized_page(tmp_path / "page", ("playground",))
    about = "Every worktop is priced for this kitchen. " * 40
    (page_dir / "index.html").write_text(
        '<!doctype html><html lang="en"><head><title>t</title></head><body><main>'
        '<lf-group id="kitchen-q" label="Which kitchen?">'
        f'<lf-playground id="kitchen"><form><p>{about}</p><label id="top">Worktop '
        '<input name="worktop" value="laminate" /></label><button>Build it</button></form>'
        "<lf-playground-output>Build it.</lf-playground-output></lf-playground>"
        "</lf-group></main></body></html>"
    )
    stamp_version(page_dir)
    for verb, detail in (
        (
            "choose",
            {
                "values": {"worktop": "quartz"},
                "changed": ["worktop"],
                "instruction": "Build it.",
            },
        ),
        ("tune", {"values": {"worktop": "laminate"}}),
    ):
        append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "kitchen",
                "verb": verb,
                "detail": detail,
                "answered": True,
            },
        )
    read = leaf("page", "state", page_dir)
    assert read.exit_code == 0, read.output
    sent, tuned = json.loads(read.output)["state"]
    assert tuned["detail"] == {"values": {"worktop": "laminate"}}
    assert sent["says"]["kitchen"].startswith("Every worktop is priced")
    assert "says" not in tuned
    for entry in (sent, tuned):
        assert len(json.dumps(entry)) < 1500


def test_done_on_an_empty_pick_says_none_was_picked(page_dir, capsys):
    """Done with nothing picked answers "none of these", in none of the group's
    words."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>', 1)
    )
    stamp_version(page_dir)
    serving(page_dir, 1)
    answered = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
    )
    claim_page(page_dir)
    assert session_model.cmd_wait(page_dir) == 0
    _, _, [shown] = delivered(capsys)
    assert shown["id"] == answered["id"]
    assert shown["subject"] == {"kind": "widget", "id": "plan-choice"}
    assert shown["picked"] == []
    assert "says" not in shown and "names" not in shown


def test_one_action_can_belong_to_its_widget_thread_and_the_thread_it_resolves(
    page_dir, capsys
):
    """A sent widget lives in one thread and may answer another. The raw
    event is stored once, while exact selection and wait expose both semantic
    memberships without duplicating the event in a delivered batch."""
    (page_dir / "index.html").write_text(PAGE)
    stamp_version(page_dir)
    serving(page_dir, 1)
    target = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "c-target",
            "author": "user",
            "revision": 1,
            "text": "Should we replace this wording?",
        },
    )
    origin = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Here is the proposed answer.\n\n"
            + '<lf-suggestion id="thread-answer" resolves="c-target">\n'
            "<lf-old><p>Old words.</p></lf-old>"
            "<lf-new><p>New words.</p></lf-new>"
            "</lf-suggestion>",
        },
    )
    target_seq = next(
        event["seq"]
        for event in events_model.read_events(page_dir)
        if event["id"] == target["id"]
    )
    receive_through(page_dir, target_seq)
    capsys.readouterr()
    accepted = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "thread-answer",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        },
    )

    assert session_model.cmd_wait(page_dir) == 0
    _, header, shown = delivered(capsys)
    assert [event["id"] for event in shown] == [accepted["id"]]
    assert shown[0]["threads"] == [origin["id"], target["id"]]
    assert (
        shown[0]["answer"].items()
        >= {
            "kind": "reply",
            "parent": origin["id"],
            "responds": accepted["id"],
        }.items()
    )
    assert [thread["id"] for thread in header["threads"]] == [
        origin["id"],
        target["id"],
    ]
    for thread, expected in (
        (origin["id"], [origin["id"], accepted["id"]]),
        (target["id"], [target["id"], accepted["id"]]),
    ):
        assert thread_records(page_dir, thread) == expected

    reply = thread_model.post_reply(
        page_dir,
        {"parent": origin["id"], "responds": accepted["id"]},
        "Applied the accepted wording.",
    )
    assert reply["parent"] == origin["id"]


def test_a_delivered_gesture_on_a_sent_widget_keeps_its_message_in_a_long_thread(
    page_dir, sessionless, capsys
):
    """A pick is meaningful only beside the message that declared its widget. Keep
    that message even when a long thread would normally elide it from the delivery
    envelope."""
    stamp_version(page_dir)
    serving(page_dir, 1)
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "How should I recover this branch?",
        },
    )
    parent = root["id"]
    asking_message = None
    for index in range(11):
        message = {
            "kind": "reply",
            "author": "agent",
            "parent": parent,
            "text": f"Recovery context {index}.",
        }
        if index == 2:
            message["revision"] = 1
            message["text"] += (
                '\n\n<lf-options id="thread-commands">'
                '<lf-option id="restart" label="Restart"><strong>Restart</strong></lf-option>'
                '<lf-option id="park" label="Park"><strong>Park</strong></lf-option>'
                "</lf-options>"
            )
        sent = append_carried_log_record(page_dir, message)
        parent = sent["id"]
        if index == 2:
            asking_message = sent
    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "thread-commands",
            "verb": "choose",
            "detail": {"value": ["restart"]},
            "answered": True,
        },
    )

    assert session_model.cmd_wait(page_dir) == 0
    _, header, shown = printed(capsys.readouterr().out)
    assert header is not None
    assert [event["id"] for event in shown] == [chose["id"]]
    [thread] = header["threads"]
    assert thread["id"] == root["id"]
    assert asking_message is not None
    carried = next(
        message
        for message in thread["messages"]
        if message["id"] == asking_message["id"]
    )
    assert 'id="thread-commands"' in carried["text"]


@pytest.mark.parametrize("rewritten", [True, False])
def test_a_delivery_and_page_state_agree_on_what_a_floor_took_back(
    page_dir, capsys, rewritten
):
    """An answer rests on the widget that sent it and on the ids that widget's
    detail names inside itself, so a version rewriting one of those takes the
    answer back and the question stands open again. `page state` has always read
    it that way, holding the whole page. A delivery holds the log and may not
    raise on the gate that loading a page's vendored registry is — but where an
    element sits was never the vocabulary's to answer, so it reads that much and
    agrees.

    Told otherwise the two disagree silently, and in the worst direction: the
    user watches their question reopen while the agent is told, in the same
    breath as their follow-up, that they had already answered it.

    The floor lands on the option rather than the group. Before a new reply,
    only a rewritten answer reopens the thread; the user's subsequent question
    resumes either thread, and delivery agrees with page state."""
    serving(page_dir, 1)
    opened, answered = answered_pick(page_dir)
    record_pick_revision(page_dir, rewritten)
    # By seq off the log: `append_event` hands back what it was given plus an id,
    # and a seq is the line the log gave it.
    logged_seq = {e["id"]: e["seq"] for e in events_model.read_events(page_dir)}
    receive_through(page_dir, logged_seq[answered["id"]])
    [before_reply] = state_json(page_dir, "--all")["threads"]
    assert (before_reply["resolved"] is None) is rewritten
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": opened["id"],
            "text": "so which is it now?",
        },
    )

    assert session_model.cmd_wait(page_dir) == 0
    _, header, _ = delivered(capsys)
    [delivered_thread] = header["threads"]
    assert delivered_thread["id"] == opened["id"]
    [served] = state_json(page_dir)["threads"]
    assert delivered_thread["resolved"] == served["resolved"]
    # The new spoken turn resumes either thread, regardless of its old answer.
    assert delivered_thread["resolved"] is None


def test_the_bound_keeps_the_message_a_carried_gesture_needs(page_dir, capsys):
    """A gesture names a widget, and what that widget asked lives only in the
    message that sent it: page markup is a file read away, thread markup is
    nowhere but the log. So a long thread whose question sits early would
    otherwise deliver `choose m-cap` with nothing saying what `gm` asked or what
    `m-cap` said — the defect this reading exists to fix, surviving the bound."""
    (page_dir / "index.html").write_text(PAGE)
    stamp_version(page_dir)
    serving(page_dir, 1)
    root = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "how?"}
    )
    asked = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "text": "Which mitigations?\n\n" + '<lf-options id="gm" multiple>'
            '<lf-option id="m-cap" label="Cap retries"><strong>Cap retries</strong></lf-option>'
            "</lf-options>",
        },
    )
    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "gm",
            "verb": "choose",
            "detail": {"value": ["m-cap"]},
            "answered": False,
        },
    )
    # Bury the question: enough later exchange that the bound would drop it.
    parent = root["id"]
    for turn in range(12):
        parent = append_carried_log_record(
            page_dir,
            {
                "kind": "reply",
                "author": "user" if turn % 2 else "agent",
                "parent": parent,
                "text": f"turn {turn}",
            },
        )["id"]
    receive_through(page_dir, last_deliverable_seq(page_dir))
    capsys.readouterr()
    append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": parent, "text": "so, settled?"},
    )

    assert session_model.cmd_wait(page_dir) == 0
    _, batch, _ = delivered(capsys)
    [thread] = batch["threads"]
    assert thread["elided"]["messages"] > 0, "the bound did not engage"
    assert [a["widget"] for a in thread["actions"]] == ["gm"]
    # The question survives the elision that took its neighbours.
    carrying = [m for m in thread["messages"] if "<lf-options" in m["text"]]
    assert [m["id"] for m in carrying] == [asked["id"]], json.dumps(thread["messages"])
    assert 'id="m-cap"' in carrying[0]["text"]
    assert chose["id"] == thread["actions"][0]["id"]


def test_a_reaction_wakes_the_agent_and_owes_a_settlement(
    page_dir, sessionless, capsys
):
    """A reaction is a message: on a passage or on the agent's question, it wakes the
    agent and carries an `answer.ref` like words do, settles the question in `settled`,
    and can be settled quietly with `--no-reply`."""
    serving(page_dir, 1)
    stamp_version(page_dir)
    question = thread_model.cmd_comment(page_dir, "", "", "", "Forty?", question=True)
    cut = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "emoji": "✂️"},
    )
    nod = append_command(
        page_dir,
        {"kind": "reply", "author": "user", "parent": question["id"], "emoji": "👍"},
    )
    assert cut["attention"] is True and nod["attention"] is True
    work = read_work(page_dir, events_model.read_events(page_dir))
    assert delivery_model.wake_inputs([cut, nod], work) == [cut, nod]
    assert session_model.cmd_wait(page_dir) == 0
    _payload, _, events = printed(capsys.readouterr().out)
    shown = {event["id"]: event for event in events}
    assert shown[cut["id"]]["emoji"] == "✂️"
    assert shown[cut["id"]]["answer"]["kind"] == "reply"
    assert shown[nod["id"]]["answer"]["kind"] == "reply"
    assert [each["id"] for each in shown[nod["id"]]["settled"]] == [
        f"message:{question['id']}"
    ]


def test_successful_replies_require_an_exact_agent_answer():
    from leaf.agents.thread import successful_replies

    root = {"kind": "comment", "author": "user", "id": "root"}
    comment = {
        "kind": "reply",
        "author": "user",
        "id": "input",
        "parent": "root",
    }
    answer = {
        "kind": "reply",
        "author": "agent",
        "id": "reply-1",
        "seq": 2,
        "parent": "root",
        "responds": comment["id"],
        "text": "Checked",
    }
    for changes, success in (
        ({}, True),
        ({"failure": "turn_failed"}, False),
        ({"parent": "input", "responds": "later-input"}, False),
        ({"parent": "input", "responds": None}, False),
        ({"author": "user"}, False),
        ({"kind": "comment"}, False),
    ):
        reply = {**answer, **changes}
        events = [root, comment, reply]
        expected = [reply] if success else []
        assert successful_replies(events, "input") == expected


def test_successful_replies_folds_edits_and_keeps_quiet_settlements(page_dir):
    """`successful_replies` returns the folded message the browser sees across edits,
    keeps quiet `no_reply` and emoji settlements, and drops a `no_reply` once its
    opening comment is withdrawn."""
    stamp_version(page_dir)
    asked = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Question?"},
    )
    reply = thread_model.post_reply(
        page_dir,
        {"parent": asked["id"], "responds": asked["id"]},
        "blank  text",
    )
    assert reply is not None
    thread_model.cmd_edit(page_dir, reply["id"], "first revision")
    [second_edit] = thread_model.cmd_edit(
        page_dir, reply["id"], "`finance-ops pages` text"
    )

    events = events_model.read_events(page_dir)
    [folded] = thread_model.successful_replies(events, asked["id"])
    [thread] = [
        item
        for item in served_thread(page_state(page_dir)["browser"])["threads"]
        if item["id"] == asked["id"]
    ]
    [shown] = [msg for msg in thread["msgs"] if msg["id"] == reply["id"]]
    assert folded["id"] == reply["id"]
    assert folded["text"] == shown["text"] == "`finance-ops pages` text"
    assert folded["edited"] == shown["edited"]
    assert folded["edited"]["id"] == second_edit["id"]
    assert folded["edited"]["was"] == "first revision"

    # A visible reply keeps the thread standing even after the user undoes the comment.
    append_command(page_dir, {"kind": "undo", "author": "user", "undoes": asked["id"]})
    assert [
        item["id"]
        for item in thread_model.successful_replies(
            events_model.read_events(page_dir), asked["id"]
        )
    ] == [reply["id"]]

    # Quiet `no_reply` and emoji settlements are returned without `text`; undoing a
    # comment backed only by `no_reply` removes the thread from `build_threads`.
    quiet = append_command(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "Thanks"}
    )
    nod = thread_model.post_reply(
        page_dir, {"parent": quiet["id"], "responds": quiet["id"]}, None, no_reply=True
    )
    assert nod is not None
    assert thread_model.successful_replies(
        events_model.read_events(page_dir), quiet["id"]
    ) == [nod]
    append_command(page_dir, {"kind": "undo", "author": "user", "undoes": quiet["id"]})
    assert (
        thread_model.successful_replies(events_model.read_events(page_dir), quiet["id"])
        == []
    )

    reacted = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Ship it"},
    )
    thumbs = thread_model.post_reply(
        page_dir, {"parent": reacted["id"], "responds": reacted["id"]}, None, emoji="👍"
    )
    assert thumbs is not None
    assert thread_model.successful_replies(
        events_model.read_events(page_dir), reacted["id"]
    ) == [thumbs]


def test_a_pick_carries_the_questions_still_waiting_about_its_decision(page_dir):
    """An action on a decision carries, in `waiting`, the agent's questions that still
    wait on the user in a thread about that decision, so the agent can judge which the
    pick settles; a question in a thread elsewhere stays out."""
    source = PAGE.replace(
        "</section>",
        '</section><lf-group id="ship-ask" label="Ship on Friday?"><h2 id="ship-ask-h">Ship on Friday?</h2>'
        '<lf-options id="permit"><lf-option id="publish">Publish</lf-option>'
        '<lf-option id="hold">Keep it private</lf-option></lf-options></lf-group>'
        '<p id="aside">An aside.</p>',
    )
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)

    def asked(anchor):
        root = append_carried_log_record(
            page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Show me.",
                "anchor": {"element": anchor},
            },
        )
        return append_carried_log_record(
            page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "revision": 1,
                "parent": root["id"],
                "responds": root["id"],
                "text": "Try it before choosing.",
                "question": True,
            },
        )["id"]

    about = asked("ship-ask")
    asked("aside")
    pick = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "permit",
            "verb": "choose",
            "detail": {"value": ["publish"]},
            "answered": True,
        },
    )
    [batch] = freeze_events(page_dir, [pick])["batches"]
    [event] = batch["events"]
    assert event["waiting"] == [
        {"id": f"message:{about}", "text": "Try it before choosing."}
    ]
    assert any("`waiting`" in batch["handling"][clause] for clause in event["handling"])


def test_a_comment_on_a_decision_carries_the_decision_its_answer_returns(page_dir):
    """The user's comment on a decision takes it out of Questions until the agent
    answers, and an answer's `--task` returns it unless `--gates` names it. So the
    comment's delivery carries in `discussed` each decision it is about, with the clause
    that says so: one option's decision alone, both of a group's from its heading, and
    none from elsewhere."""
    source = PAGE.replace(
        "</section>",
        '</section><lf-group id="ship-ask"><h2 id="ship-ask-h">Ship on Friday?</h2>'
        '<lf-options id="permit"><lf-option id="publish">Publish</lf-option>'
        '<lf-option id="hold">Keep it private</lf-option></lf-options>'
        '<lf-options id="rename"><lf-option id="keep">Keep the name</lf-option>'
        '<lf-option id="change">Rename it</lf-option></lf-options></lf-group>'
        '<p id="aside">An aside.</p>',
    )
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)

    def delivered(anchor):
        comment = append_command(
            page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Show me previews first.",
                "anchor": {"element": anchor},
            },
        )
        [batch] = freeze_events(page_dir, [comment])["batches"]
        [event] = batch["events"]
        return batch, event

    batch, event = delivered("publish")
    assert event["discussed"] == [{"id": "widget:permit", "text": "Ship on Friday?"}]
    assert any(
        "`discussed`" in batch["handling"][clause] for clause in event["handling"]
    )
    heading = delivered("ship-ask-h")[1]["discussed"]
    assert [decision["id"] for decision in heading] == [
        "widget:permit",
        "widget:rename",
    ]
    assert "discussed" not in delivered("aside")[1]


def test_each_update_in_a_thread_names_every_decision_its_answer_returns(page_dir):
    """A thread on a page's decision can hold choices the agent sent there. The user's
    reply, their rewrite of it and their pick on one of those choices each hold the
    thread's open decisions out of Questions until the agent answers, so each names
    them."""
    source = PAGE.replace(
        "</section>",
        '</section><lf-group id="ship-ask"><h2>Ship on Friday?</h2>'
        '<lf-options id="permit"><lf-option id="publish">Publish</lf-option>'
        '<lf-option id="hold">Keep it private</lf-option></lf-options></lf-group>',
    )
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)
    claim_page(page_dir)

    def user(event):
        return append_command(page_dir, {"author": "user", "revision": 1, **event})

    def discussed(event):
        [batch] = freeze_events(page_dir, [event])["batches"]
        return [decision["id"] for decision in batch["events"][0]["discussed"]]

    comment = user(
        {"kind": "comment", "text": "To whom?", "anchor": {"element": "permit"}}
    )
    answered = leaf(
        "thread",
        "reply",
        response_reference(page_dir, comment["id"]),
        "--question",
        "--text",
        "That depends on two things.\n\n"
        '<lf-group id="store-ask" label="Which store?"><lf-options id="store">'
        '<lf-option id="own">Its own</lf-option>'
        '<lf-option id="shared">The shared one</lf-option></lf-options></lf-group>'
        '<lf-group id="queue-ask" label="Which queue?"><lf-options id="queue">'
        '<lf-option id="fast">Fast</lf-option>'
        '<lf-option id="slow">Slow</lf-option></lf-options></lf-group>',
    )
    assert answered.exit_code == 0, answered.output
    held = ["widget:permit", "widget:store", "widget:queue"]
    reply = user({"kind": "reply", "parent": comment["id"], "text": "Its own."})
    assert discussed(reply) == held
    edit = append_command(
        page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": reply["id"],
            "text": "Its own, I think.",
        },
    )
    assert discussed(edit) == held
    pick = user(
        {
            "kind": "action",
            "widget": "store",
            "verb": "choose",
            "detail": {"value": ["own"]},
            "answered": True,
        }
    )
    assert discussed(pick) == ["widget:permit", "widget:queue"]


def test_a_message_on_a_playground_carries_the_settings_it_showed(
    tmp_path, initialized_page
):
    """Unsent work wakes no one, so no batch carries a playground's settings, and the
    agent answering "too round" needs the radius the preview showed, which current
    state may already have moved past. Each message or edit about the widget carries,
    as `unsent`, what the user had changed since they last sent it: an undo before it
    takes a setting back and one after it doesn't, a thread later moved to another
    playground keeps what its earlier messages were about, a playground sent in a
    thread counts for that thread, and a message elsewhere, or beside settings they had
    sent, carries none. `page state` prints the same work on each message of a thread it
    reads."""
    page_dir = initialized_page(tmp_path / "page", ("playground",))

    def playground(ident, card):
        return (
            f'<lf-group id="{ident}-q" label="Which radius?">'
            f'<lf-playground id="{ident}" controls="top">'
            f'<form><label id="{ident}-radius">Radius <input type="range" name="radius" '
            'value="8" max="20" /></label><button>Use these settings</button></form>'
            f'<p id="{card}">Deployed.</p>'
            "<lf-playground-output>Build it.</lf-playground-output></lf-playground>"
            "</lf-group>"
        )

    (page_dir / "index.html").write_text(
        '<!doctype html><html lang="en"><head><title>t</title></head><body><main>'
        + playground("notify", "card")
        + playground("other", "other-card")
        + '<p id="aside">An aside.</p></main></body></html>'
    )
    stamp_version(page_dir)

    def user(event):
        dated = {} if event["kind"] in {"undo", "edit"} else {"revision": 1}
        return append_command(page_dir, {"author": "user", **dated, **event})

    def tune(widget, radius):
        return user(
            {
                "kind": "action",
                "widget": widget,
                "verb": "tune",
                "detail": {"values": {"radius": radius}},
                "answered": submitted.get(widget, False),
            }
        )

    submitted: dict[str, bool] = {}
    tune("notify", 12)
    user({"kind": "undo", "undoes": tune("notify", 4)["id"], "answered": False})
    # The submission the agent got already is sent work, so it isn't carried again.
    submit = {
        "values": {"radius": 12},
        "changed": ["radius"],
        "instruction": "Build it.",
    }
    sent = user(
        {
            "kind": "action",
            "widget": "notify",
            "verb": "choose",
            "detail": submit,
            "answered": True,
        }
    )
    submitted["notify"] = True
    [batch] = freeze_events(page_dir, [sent])["batches"]
    assert batch["events"][0]["detail"] == submit
    comment = {"kind": "comment", "text": "Too round."}
    opened = user({**comment, "anchor": {"element": "card"}})
    sharper = tune("notify", 6)
    reply = user({"kind": "reply", "parent": opened["id"], "text": "Now too sharp."})
    user({"kind": "undo", "undoes": sharper["id"], "answered": True})
    moved = tune("other", 3)
    agent = {"author": "agent", "agent": "Claude"}
    append_command(
        page_dir,
        {
            **agent,
            "kind": "reply",
            "revision": 1,
            "parent": reply["id"],
            "text": "Compare it with this one.",
            "anchor": {"element": "other-card"},
        },
    )
    edit = user({"kind": "edit", "message": reply["id"], "text": "Still too sharp."})
    aside = user({**comment, "anchor": {"element": "aside"}})
    asked = append_carried_log_record(
        page_dir,
        {
            **agent,
            "kind": "comment",
            "revision": 1,
            "text": "Try this one.\n\n" + playground("sent", "sent-card"),
        },
    )
    sent = tune("sent", 2)
    answered = user({"kind": "reply", "parent": asked["id"], "text": "Too sharp."})

    def shown(inputs):
        [batch] = freeze_events(page_dir, inputs)["batches"]
        return {event["id"]: event.get("unsent") for event in batch["events"]}

    fields = ("id", "seq", "author", "widget", "verb", "detail")
    on_page = {
        opened["id"]: None,
        reply["id"]: [{key: sharper[key] for key in fields}],
        edit["id"]: [{key: moved[key] for key in fields}],
        aside["id"]: None,
    }
    assert shown([opened, reply, edit, aside, answered]) == {
        **on_page,
        answered["id"]: [{key: sent[key] for key in fields}],
    }
    [batch] = freeze_events(page_dir, [opened, reply, edit, aside])["batches"]
    handling_by_id = {
        event["id"]: [batch["handling"][key] for key in event.get("handling", ())]
        for event in batch["events"]
    }
    assert [
        eid
        for eid, clauses in handling_by_id.items()
        if any("`unsent`" in clause for clause in clauses)
    ] == [reply["id"], edit["id"]]

    # A session that never got those deliveries reads the same work on each message
    # of the thread, an edited message reading what stood at its latest edit.
    def read(thread):
        result = leaf("page", "state", page_dir, thread)
        assert result.exit_code == 0, result.output
        return {
            message["message"]: message.get("unsent")
            for message in json.loads(result.output)["content"]
            if message["author"] == "user"
        }

    assert read(opened["id"]) == {
        opened["id"]: on_page[opened["id"]],
        reply["id"]: on_page[edit["id"]],
    }
    assert read(asked["id"]) == {answered["id"]: [{key: sent[key] for key in fields}]}

    # The action records what its verb declared, so a later version redeclaring the verb
    # leaves what the messages are about, one written on that version included.
    declare_on_page(
        page_dir,
        lambda registry: registry["lf-playground"]["verbs"]["tune"].pop("unsent"),
    )
    stamp_version(page_dir)
    assert shown([opened, reply, edit, aside]) == on_page
    later = user({**comment, "revision": 2, "anchor": {"element": "other-card"}})
    assert shown([later]) == {later["id"]: on_page[edit["id"]]}


def test_delivered_action_strips_internal_meaning_state(page_dir):
    """The log stores `meaning.state` JSON Schema for admission/projection, but a
    delivered action drops it while preserving the fields an agent acts on."""
    stamp_version(page_dir)
    action = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    # The stored event still retains meaning.state for admission/replay.
    assert "state" in action["meaning"]
    [batch] = freeze_events(page_dir, [action])["batches"]
    [delivered_action] = batch["events"]
    assert "state" not in delivered_action["meaning"]
    assert delivered_action["meaning"]["scope"] == "page"
    assert delivered_action["meaning"]["unit"] == "plan-choice"
    assert delivered_action["meaning"]["depends"] == ["flag-first", "plan-choice"]
    assert "flag-first" in delivered_action["says"]


def test_section_thread_carries_about_excerpt_and_viewing_names(page_dir):
    """Bare section-anchored threads carry `about` (heading + <=400-char excerpt)
    on the thread digest across opening comments, later replies, and `leaf page state`,
    while quoted/datum/drawing anchors omit it and `viewing` comments carry titles
    of named visible elements."""
    long_body = " ".join(f"word{i}" for i in range(120))
    (page_dir / "index.html").write_text(
        f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Excerpts</title></head>
<body>
<section id="long-sec"><h2>Rollout Plan</h2><p>{long_body}</p></section>
<section id="bare-sec"><p>No heading here.</p></section>
</body></html>
"""
    )
    stamp_version(page_dir)
    # Admitted, so the comment records the element its anchor names (`about`).
    section_comment = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "long-sec"},
            "text": "Split this into two phases.",
        },
    )
    quoted_comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "long-sec", "quote": "word0 word1"},
            "text": "Rename these.",
        },
    )
    drawn_comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "long-sec"},
            "drawing": {
                "strokes": [[[0, 0], [10, 10]]],
                "box": [640, 120],
                "viewport": [1200, 900],
                "scheme": "light",
                "says": "Rollout Plan",
            },
        },
    )
    viewing_comment = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "viewing": ["long-sec", "bare-sec"],
            "text": "Looks clean.",
        },
    )
    [batch] = freeze_events(
        page_dir, [section_comment, quoted_comment, drawn_comment, viewing_comment]
    )["batches"]
    events_by_id = {event["id"]: event for event in batch["events"]}
    threads_by_id = {thread["id"]: thread for thread in batch["threads"]}

    sec_about = threads_by_id[section_comment["id"]]["about"]
    assert sec_about["name"] == "Rollout Plan"
    assert sec_about["excerpt"].startswith("word0 ")
    assert sec_about["excerpt"].endswith("…")
    assert len(sec_about["excerpt"]) <= 400
    assert "says" not in events_by_id[section_comment["id"]]

    assert "about" not in threads_by_id[quoted_comment["id"]]
    assert "about" not in threads_by_id[drawn_comment["id"]]

    view_ev = events_by_id[viewing_comment["id"]]
    assert "says" not in view_ev
    assert view_ev["names"] == {"long-sec": "Rollout Plan"}

    # Later replies in the same section-anchored thread still receive `about`.
    followup = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": section_comment["id"],
            "text": "By week.",
        },
    )
    [reply_batch] = freeze_events(page_dir, [followup])["batches"]
    assert reply_batch["threads"][0]["about"] == sec_about

    # `leaf page state <page> <thread>` exposes the exact same thread `about`.
    result = leaf("page", "state", page_dir, section_comment["id"])
    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["thread"]["about"] == sec_about


def test_resolve_only_batch_omits_settled_history_but_keeps_owed_updates(page_dir):
    """A delivery whose only event in a thread is `resolve` omits settled messages,
    summaries, and widget gestures while keeping any still-owed user turn (`updates_to_answer`),
    and mixed `reply` + `resolve` or `reopen` still carry prior context."""
    stamp_version(page_dir)
    # Admitted, so the comment records the element its anchor names (`about`).
    root = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "plan"},
            "text": "Should we ship dark?",
        },
    )
    a_reply = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "responds": root["id"],
            "text": "Ship dark first.",
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "thread": root["id"],
            "title": "Dark ship",
        },
    )
    u_reply = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": root["id"],
            "text": "Sounds good.",
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "responds": u_reply["id"],
            "no_reply": True,
        },
    )
    resolved = append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": root["id"]},
    )

    [resolve_batch] = freeze_events(page_dir, [resolved])["batches"]
    [digest] = resolve_batch["threads"]
    assert digest["id"] == root["id"]
    assert digest["title"] == "Dark ship"
    assert digest["resolved"] == "user"
    assert digest["messages"] == []
    assert digest["summaries"] == []
    assert digest["actions"] == []
    assert "summary_hint" not in digest
    assert digest["elided"] == {"messages": 3, "actions": 0}
    assert "about" in digest

    # A user resolving a thread whose request the agent hasn't answered yet still
    # carries the unanswered turn so the agent can see what it owes.
    owed_root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "plan"},
            "text": "Rename the flag to rollout-v2.",
        },
    )
    owed_resolved = append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": owed_root["id"]},
    )
    [owed_batch] = freeze_events(page_dir, [owed_resolved])["batches"]
    [owed_digest] = owed_batch["threads"]
    assert [m["id"] for m in owed_digest["messages"]] == [owed_root["id"]]
    assert owed_digest["elided"] == {"messages": 0, "actions": 0}

    # An unanswered rewrite (edit) or unanswered thread-widget pick stays carried
    # on resolve-only too, with the widget's declaring message pinned.
    edited_root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "plan"},
            "text": "Keep the flag name.",
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": edited_root["id"],
            "responds": edited_root["id"],
            "text": "Keeping it.",
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": edited_root["id"],
            "text": "Rename the flag to rollout-v2.",
        },
    )
    edited_resolved = append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": edited_root["id"]},
    )
    [edited_batch] = freeze_events(page_dir, [edited_resolved])["batches"]
    [edited_digest] = edited_batch["threads"]
    assert [m["id"] for m in edited_digest["messages"]] == [edited_root["id"]]
    assert edited_digest["elided"] == {"messages": 1, "actions": 0}

    # An unanswered pick on a widget sent in the thread also stays carried on
    # resolve-only, with the agent message declaring the widget pinned.
    pick_root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "plan"},
            "text": "Which mode?",
        },
    )
    pick_ask = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": pick_root["id"],
            "responds": pick_root["id"],
            "text": (
                "Pick one:\n\n"
                '<lf-options id="mode-pick">'
                '<lf-option id="mode-a" label="Mode A">Mode A</lf-option>'
                '<lf-option id="mode-b" label="Mode B">Mode B</lf-option>'
                "</lf-options>"
            ),
        },
    )
    pick_action = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "mode-pick",
            "verb": "choose",
            "detail": {"value": ["mode-a"]},
            "answered": True,
        },
    )
    pick_resolved = append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": pick_root["id"]},
    )
    [pick_batch] = freeze_events(page_dir, [pick_resolved])["batches"]
    [pick_digest] = pick_batch["threads"]
    assert [a["id"] for a in pick_digest["actions"]] == [pick_action["id"]]
    assert [m["id"] for m in pick_digest["messages"]] == [pick_ask["id"]]
    assert pick_digest["elided"] == {"messages": 1, "actions": 0}

    # Mixed reply + resolve in one batch still carries prior history for the reply.
    [mixed_batch] = freeze_events(page_dir, [u_reply, resolved])["batches"]
    [mixed_digest] = mixed_batch["threads"]
    assert [m["id"] for m in mixed_digest["messages"]] == [root["id"], a_reply["id"]]
    assert mixed_digest["elided"] == {"messages": 0, "actions": 0}

    # Reopening later carries prior history again.
    reopened = append_carried_log_record(
        page_dir,
        {"kind": "reopen", "author": "user", "thread": root["id"]},
    )
    [reopen_batch] = freeze_events(page_dir, [reopened])["batches"]
    [reopen_digest] = reopen_batch["threads"]
    assert len(reopen_digest["messages"]) == 3
    assert reopen_digest["elided"] == {"messages": 0, "actions": 0}


def test_page_state_omits_settled_history_by_default(page_dir):
    """Bare `leaf page state <page>` omits ended questions and tasks and resolved
    threads (recording counts under `omitted`); `--all` restores the complete
    history and is refused when naming a thread or widget."""
    stamp_version(page_dir)

    # Open and finished tasks.
    open_promise = json.loads(
        leaf("task", "create", page_dir, "page", "--title", "Keep open").output
    )
    done_promise = json.loads(
        leaf("task", "create", page_dir, "page", "--title", "Finish this").output
    )
    assert leaf("task", "status", page_dir, done_promise["id"], "done").exit_code == 0

    # Open thread, user-resolved thread that still owes an answer, and settled
    # resolved thread.
    open_thread = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Still open"},
    )
    resolved_owed = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Still owed"},
    )
    append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": resolved_owed["id"]},
    )
    resolved_thread = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Already done"},
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": resolved_thread["id"],
            "responds": resolved_thread["id"],
            "text": "Done.",
        },
    )
    append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": resolved_thread["id"]},
    )

    # Default whole-page state keeps only open items (and resolved threads that
    # still hold an open question or task).
    compact = state_json(page_dir)
    assert done_promise["id"] not in {o["id"] for o in compact["tasks"]}
    assert open_promise["id"] in {o["id"] for o in compact["tasks"]}
    assert [t["id"] for t in compact["threads"]] == [
        open_thread["id"],
        resolved_owed["id"],
    ]
    assert compact["omitted"] == {
        "ended_tasks": 2,
        "resolved_threads": 1,
    }

    # `--all` restores everything and drops `omitted`.
    full = state_json(page_dir, "--all")
    assert "omitted" not in full
    assert done_promise["id"] in {o["id"] for o in full["tasks"]}
    assert {t["id"] for t in full["threads"]} == {
        open_thread["id"],
        resolved_owed["id"],
        resolved_thread["id"],
    }

    # `--all` with a thread or widget target is refused.
    refused = leaf("page", "state", page_dir, open_thread["id"], "--all")
    assert refused.exit_code != 0
    assert "--all" in refused.output


def test_a_message_leaves_out_the_answers_already_sent():
    """The user answered a table's rows and pressed Done, so a comment on it carries no
    answer. Once they change a row, a comment carries that row alone until they press Done
    again, and once more if they take that Done back."""
    page = (
        '<lf-group id="q" label="Delete these?"><lf-table id="branches" '
        'answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead><tbody>'
        '<tr id="csv" data-answer="Delete"><td>csv-import</td></tr>'
        '<tr id="pdf"><td>pdf-footer</td></tr></tbody></table></lf-table></lf-group>'
    )
    act = {"kind": "action", "widget": "branches"}

    def row(name, answer):
        detail = {"row": name, "answer": answer}
        return {**act, "verb": "answer", "detail": detail, "answered": False}

    def done(**answered):
        detail = {"answered": answered, "changed": [], "left": {}}
        return {**act, "verb": "done", "detail": detail, "answered": True}

    comment = {"kind": "comment", "text": "Why?", "anchor": {"element": "csv"}}
    log = model._fold(
        page,
        [
            row("csv", "Keep"),
            row("pdf", "Keep"),
            comment,
            done(csv="Keep", pdf="Keep"),
            comment,
            row("csv", "Delete"),
            comment,
            done(csv="Delete", pdf="Keep"),
            comment,
            {"kind": "undo", "undoes": "e8", "answered": False},
            comment,
        ],
        registry=model.model_layer("table"),
    ).events
    assert [
        [work["id"] for work in event["facts"].get("unsent", [])]
        for event in log
        if event["kind"] == "comment"
    ] == [["e1", "e2"], [], ["e6"], [], ["e6"]]


def test_a_launch_leaves_the_other_words_parked_in_fleet_unsent():
    """Starting one session from Fleet sends that request alone, so a message about Fleet
    still carries the words the user has parked there."""
    log = model._fold(
        '<lf-fleet id="fleet" source="order" answers="answers" sessions="live"></lf-fleet>',
        [
            {
                "kind": "action",
                "widget": "fleet",
                "verb": "park",
                "detail": {"parked": {"start": "Water the beans"}},
            },
            {
                "kind": "action",
                "widget": "fleet",
                "verb": "launch",
                "detail": {
                    "request": "r1",
                    "asked": "2026-01-01T00:00:00Z",
                    "prompt": "Prune the vine",
                },
            },
            {"kind": "comment", "text": "Why?", "anchor": {"element": "fleet"}},
        ],
        registry=model.model_layer("ui", "fleet"),
    ).events
    assert [work["id"] for work in log[-1]["facts"]["unsent"]] == ["e1"]


def test_a_message_carries_unsent_work_a_revision_narrowed():
    """A later version rewriting one option of an unsent pick leaves the rest of it
    unsent, so a message written on that version carries the rest."""
    registry = deepcopy(model.model_layer())
    registry["lf-options"]["verbs"]["choose"]["unsent"] = True

    def page(restated):
        return (
            '<lf-group id="q" label="Which?"><lf-options id="picks" multiple>'
            f'<lf-option id="a"{restated}>One</lf-option>'
            '<lf-option id="b">Two</lf-option></lf-options></lf-group>'
        )

    pick = {"kind": "action", "widget": "picks", "verb": "choose", "answered": False}
    written = {"kind": "comment", "revision": 2, "text": "Why?"}
    log = model._fold(
        {1: page(""), 2: page(" restated")},
        [
            {**pick, "detail": {"value": ["a", "b"]}},
            {
                "kind": "activation",
                "author": "page",
                "revision": 2,
                "activation": f"r2-{'0' * 16}",
                "restated": ["a"],
            },
            {**written, "anchor": {"element": "picks"}},
        ],
        registry=registry,
    ).events
    [unsent] = log[-1]["facts"]["unsent"]
    assert (unsent["id"], unsent["detail"]) == ("e1", {"value": ["b"]})


def test_a_message_keeps_the_settings_it_was_written_beside():
    """A message about a playground's preview carries the settings the preview showed,
    even once a later version moves the preview out of the playground. A change of
    settings copies none of the playground's words into the log, however often the user
    drags a slider."""
    preview = '<p id="preview">Sample text</p>'

    def page(inside, beside):
        return (
            '<lf-group id="q" label="Which?"><lf-playground id="play"><aside>'
            '<label id="size">Size <input type="range" name="size"></label></aside>'
            f"{inside}<lf-playground-output>Use it</lf-playground-output>"
            f"</lf-playground></lf-group>{beside}"
        )

    tune = {"kind": "action", "widget": "play", "verb": "tune", "answered": False}
    log = model._fold(
        {1: page(preview, ""), 2: page("", preview)},
        [
            {**tune, "revision": 1, "detail": {"values": {"size": 3}}},
            {
                "kind": "comment",
                "revision": 1,
                "text": "Too big",
                "anchor": {"element": "preview"},
            },
            {
                "kind": "activation",
                "author": "page",
                "revision": 2,
                "activation": f"r2-{'0' * 16}",
            },
        ],
        registry=model.model_layer("playground"),
    )
    [tuned, message, _] = log.events
    assert tuned["facts"] == {"says": {}, "names": {}, "sent": False}
    delivered = event_facts(log.work.durable, [message])[message["id"]]
    assert [work["id"] for work in delivered["unsent"]] == [tuned["id"]]


def test_a_move_into_an_untitled_list_names_it_by_its_words():
    """A list a package lets go unlabelled is named by what it holds, not by its id, and
    an empty one by its id."""
    registry = deepcopy(model.model_layer())
    registry["lf-column"]["attributes"]["required"] = ["id"]
    board = (
        '<lf-board id="board"><lf-column id="todo"><lf-card id="a">One</lf-card>'
        '</lf-column><lf-column id="full"><lf-card id="b">Two</lf-card></lf-column>'
        '<lf-column id="empty"></lf-column></lf-board>'
    )
    move = {"kind": "action", "revision": 1, "widget": "board", "verb": "move"}
    log = model._fold(
        board,
        [
            {**move, "detail": {"unit": "a", "value": to, "rank": "n"}}
            for to in ("full", "empty")
        ],
        registry=registry,
    ).events
    assert [action(event)["to"] for event in log] == ["Two", "empty"]
    assert [event["facts"]["says"] for event in log] == [{"a": "One"}, {"a": "One"}]


def test_an_answer_in_words_stands_when_a_version_rewrites_the_question():
    """A version that rewrites what the user picked, or the whole question, asks again
    with what they typed kept, since no version's author was told of their words."""

    def page(group="", option=""):
        return (
            f'<lf-group id="q" label="Which?"><lf-options id="choice" multiple{group}>'
            f'<lf-option id="a"{option}>One</lf-option><lf-option id="b">Two</lf-option>'
            "</lf-options></lf-group>"
        )

    act = {"kind": "action", "widget": "choice", "revision": 1}
    for rewritten, restated, kept in (
        (page(option=" restated"), "a", ["b"]),
        (page(group=" restated"), "choice", ["a", "b"]),
    ):
        work = model.reading(
            {1: page(), 2: rewritten},
            [
                {
                    **act,
                    "verb": "choose",
                    "detail": {"value": ["a", "b"], "words": ["Neither"]},
                    "answered": False,
                },
                {**act, "verb": "answer", "detail": {}, "answered": True},
                {
                    "kind": "activation",
                    "author": "page",
                    "revision": 2,
                    "activation": f"r2-{'0' * 16}",
                    "restated": [restated],
                },
            ],
        )
        [question] = work["views"]["2"]["questions"]
        assert question["state"] == "waiting"
        assert question["answer"]["value"] == kept
        assert question["answer"]["words"] == ["Neither"]


CHANGED_PAGE = PAGE.replace(PAGE_GROUP, '<lf-options id="choice" multiple>').replace(
    "</section>",
    '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft>'
    '<lf-board id="moves"><lf-column id="todo" label="To do">'
    + "".join(
        f'<lf-card id="card-{n}" label="Card {n}">Card {n}</lf-card>' for n in range(6)
    )
    + '</lf-column><lf-column id="doing" label="Doing"></lf-column></lf-board>'
    '<lf-options id="one"><lf-option id="ship">Ship</lf-option>'
    '<lf-option id="hold">Hold</lf-option></lf-options>'
    '<lf-sample id="shown" interactive>'
    '<lf-draft id="shown-draft"><pre>Shown.</pre></lf-draft></lf-sample></section>',
)


@pytest.fixture
def changed_page(page_dir):
    """A page with a multiple choice, a draft, a board of six cards and a sample, whose
    `save`, `move`, `tick`, `comment` and `undo` are the user's. `heard` hands the agent
    what is deliverable and returns it."""
    (page_dir / "index.html").write_text(CHANGED_PAGE)
    stamp_version(page_dir)
    claim_page(page_dir)

    def post(event):
        return append_command(page_dir, {"author": "user", **event})

    def act(widget, verb, detail, **said):
        return post(
            {
                "kind": "action",
                "revision": 1,
                "widget": widget,
                "verb": verb,
                "detail": detail,
                **said,
            }
        )

    def move(card, column, rank="q", board="moves"):
        return act(board, "move", {"unit": card, "value": column, "rank": rank})

    def deliverable():
        with transaction_model.PageTransaction(page_dir) as page:
            return delivery_model.deliverable(page)

    def frozen(batch):
        with transaction_model.PageTransaction(page_dir) as page:
            return delivery_model.record_delivery(
                [delivery_model.batch_data(page_dir, page, batch)]
            )

    def heard():
        batch = deliverable()
        delivery_ack_model.receive_delivery(frozen(batch))
        return [event["id"] for event in batch]

    return SimpleNamespace(
        dir=page_dir,
        post=post,
        act=act,
        save=lambda words, draft="letter", **said: act(
            draft, "edit", {"value": words}, answered=True, **said
        ),
        move=move,
        comment=lambda: post(
            {"kind": "comment", "revision": 1, "text": "Thanks, please send it."}
        ),
        undo=lambda event, **said: post(
            {"kind": "undo", "undoes": event["id"], **said}
        ),
        deliverable=deliverable,
        frozen=frozen,
        heard=heard,
    )


def ids(*events) -> list[str]:
    return [event["id"] for event in events]


def test_what_the_user_changed_goes_with_the_next_delivery_as_it_stands(changed_page):
    """A saved draft or a moved card wakes nobody, and an agent asked to send the letter
    needs the letter as it now reads. So the changes go with whatever reaches the agent
    next, once, each part of the page as it then stands however many steps it took."""
    p = changed_page
    p.save("Pay by 13 January.")
    moves = [
        p.move(f"card-{card}", column, rank=str(step + 1))
        for step, column in enumerate(["doing", "todo", "doing"])
        for card in range(6)
    ]
    p.undo(p.move("card-0", "todo"))
    saved = p.save("Pay by 15 January.")
    p.save("Tried.", "shown-draft")
    # A version stamped since leaves the edit standing and the agent unaware of it.
    (p.dir / "index.html").write_text(CHANGED_PAGE.replace("Ship dark.", "Ship it."))
    stamp_version(p.dir)
    assert p.deliverable() == []

    asked = p.comment()
    batch = p.deliverable()
    assert ids(*batch) == ids(*moves[-6:], saved, asked)
    [handed] = p.frozen(batch)["batches"]
    edit = handed["events"][-2]
    assert edit["detail"] == {"value": "Pay by 15 January."}
    # The words the save replaced go nowhere: beside the new ones, an agent took the
    # letter the page's author wrote for the one to send.
    assert "says" not in edit and "names" not in edit
    assert "8 January" not in json.dumps(edit)
    assert "answer" not in edit
    assert "This action owes no answer of its own." in [
        handed["handling"][clause] for clause in edit["handling"]
    ]
    p.heard()

    again = p.comment()
    assert p.heard() == ids(again)


def test_a_draft_saved_again_names_every_change_the_agent_never_received(changed_page):
    """The later save takes the earlier one's place, so the agent hears of the earlier
    change only from it."""
    p = changed_page

    def told():
        p.comment()
        batch = p.deliverable()
        [handed] = p.frozen(batch)["batches"]
        [edit] = [event for event in handed["events"] if "widget" in event]
        return batch, edit["words"]

    p.save("Pay by 13 January.\n\nThanks")
    batch, words = told()
    assert words == ["Pay by 13 January.", "Thanks"]
    # The harness dropped the turn it gave that to, so nothing acknowledges it.
    with transaction_model.PageTransaction(p.dir) as page:
        delivery_model.record_pickup(page, batch, session="s1", turn="dropped")
    p.save("Pay by 13 January.\n\nWith thanks")
    assert told()[1] == ["Pay by 13 January.", "With thanks"]
    p.heard()

    p.undo(p.save("Pay soon.\n\nWith thanks"), answered=True)
    p.save("Pay by 13 January.\n\nWith many thanks")
    assert told()[1] == ["With many thanks"]
    p.heard()
    love = p.save("Pay by 13 January.\n\nWith love")
    p.comment()
    p.heard()
    p.undo(love, answered=True)
    p.save("Pay by 14 January.\n\nWith many thanks")
    assert told()[1] == ["Pay by 14 January."]


def test_an_undo_is_told_where_the_agent_was_told_of_the_change(changed_page):
    p = changed_page
    first, second = p.save("Pay by 13 January."), p.save("Pay by 15 January.")
    asked = p.comment()
    assert p.heard() == ids(second, asked)

    # The letter reads as the first save left it, which the agent never heard of.
    back = p.undo(second, answered=True)
    p.undo(p.move("card-0", "doing"))
    asked = p.comment()
    [handed] = p.frozen(p.deliverable())["batches"]
    assert "8 January" not in json.dumps(handed["events"])
    assert p.heard() == ids(first, back, asked)


def test_an_undo_says_what_it_took_back(changed_page):
    """A session that has compacted, or has just taken the page over, holds no earlier
    delivery to look the withdrawn id up in."""
    p = changed_page
    comment = p.comment()
    acts = [
        p.save("Pay by 13 January."),
        p.act("one", "choose", {"value": ["ship"]}, answered=True),
        p.post(
            {
                "kind": "edit",
                "message": comment["id"],
                "base": comment["id"],
                "text": "Hold it.",
            }
        ),
        p.post({"kind": "comment", "revision": 1, "emoji": "👍"}),
        p.post({"kind": "comment", "revision": 1, "text": "Halve this."}),
    ]
    p.heard()
    for event in reversed(acts):
        p.undo(event, **({"answered": False} if "answered" in event else {}))
    [handed] = p.frozen(p.deliverable())["batches"]
    told = [event["withdrawn"] for event in handed["events"] if event["kind"] == "undo"]
    said = ("kind", "text", "emoji", "verb", "detail")
    assert [{key: was[key] for key in said if key in was} for was in told] == [
        {"kind": "comment", "text": "Halve this."},
        {"kind": "comment", "emoji": "👍"},
        {"kind": "edit", "text": "Hold it."},
        {"kind": "action", "verb": "choose", "detail": {"value": ["ship"]}},
        {"kind": "action", "verb": "edit", "detail": {"value": "Pay by 13 January."}},
    ]


def test_a_change_not_sent_goes_once_it_is(changed_page):
    p = changed_page
    ticked = p.act("choice", "choose", {"value": ["flag-first"]}, answered=False)
    asked = p.comment()
    assert p.heard() == ids(asked)
    done = p.act("choice", "answer", {}, answered=True)
    assert p.heard() == ids(ticked, done)

    # A verb that declares `unsent` keeps its input for the message about its widget.
    declare_on_page(
        p.dir,
        lambda registry: registry["lf-board"]["verbs"]["move"].update(unsent=True),
    )
    stamp_version(p.dir)
    p.move("card-0", "doing")
    asked = p.comment()
    assert p.heard() == ids(asked)


@pytest.fixture
def ledger(changed_page):
    """`changed_page` with a widget that asks for a `pick` and takes a `lock` on any row
    beside it, which needs no answer; `lock` and `pick` are the user's."""
    p = changed_page
    declaration = _stateful_page_declaration(p.dir, "lf-ledger")
    detail = {
        "properties": {"row": {"type": "string"}},
        "required": ["row"],
    }
    declaration["awaits"] = {"value": "pick"}
    declaration["verbs"] = {
        "pick": {"detail": detail},
        "lock": {"unit": "row", "detail": detail},
    }
    declare_on_page(
        p.dir, lambda registry: registry.__setitem__("lf-ledger", declaration)
    )
    (p.dir / "index.html").write_text(
        CHANGED_PAGE.replace(
            "</section>", '<lf-ledger id="rows">Rows</lf-ledger></section>'
        )
    )
    stamp_version(p.dir)

    def verb(name):
        return lambda row, answered: p.act(
            "rows", name, {"row": row}, answered=answered, revision=2
        )

    p.lock, p.pick = verb("lock"), verb("pick")

    def attend(name):
        declare_on_page(
            p.dir,
            lambda registry: registry["lf-ledger"]["verbs"][name].update(
                attention=True
            ),
        )
        stamp_version(p.dir)

    p.attend = attend
    return p


def test_an_act_beside_an_open_question_goes_with_the_next_delivery(ledger):
    """A lock is no part of the pick its widget waits for, so an agent that proposes
    moves hears of it, and hears of it once."""
    p = ledger
    first, second = p.lock("a", False), p.lock("b", False)
    begun = p.pick("a", False)
    asked = p.comment()
    assert p.heard() == ids(first, second, asked)
    back = p.undo(first, answered=False)
    asked = p.comment()
    assert p.heard() == ids(back, asked)
    done = p.pick("c", True)
    assert p.heard() == ids(done)
    # The pick begun earlier stands again, still in the making.
    back = p.undo(done, answered=False)
    asked = p.comment()
    assert p.heard() == ids(back, asked)
    p.lock("d", True)
    assert begun["id"] in p.heard()


@pytest.mark.parametrize("verb", ["lock", "pick"])
def test_an_act_that_needed_the_agent_comes_once(ledger, verb):
    """An agent handed each act as it's made isn't handed them all again as the question
    closes."""
    p = ledger
    p.attend(verb)
    for row in "abc":
        made = getattr(p, verb)(row, False)
        assert p.heard() == ids(made)
    closes = {"lock": p.pick, "pick": p.lock}[verb]("d", True)
    assert p.heard() == ids(closes)


def test_a_late_reading_brings_a_tick_with_its_done_and_once(changed_page):
    p = changed_page
    p.comment()
    delivery = p.frozen(p.deliverable())
    ticked = p.act("choice", "choose", {"value": ["flag-first"]}, answered=False)
    done = p.act("choice", "answer", {}, answered=True)
    read = late_reading(p.dir, delivery)["events"]
    assert ids(*read)[1:] == ids(ticked, done)
    assert p.deliverable() == []


def test_a_tick_stays_out_when_its_done_is_taken_back_unread(changed_page):
    p = changed_page
    p.act("choice", "choose", {"value": ["flag-first"]}, answered=False)
    done = p.act("choice", "answer", {}, answered=True)
    back = p.undo(done, answered=False)
    asked = p.comment()
    assert p.heard() == ids(back, asked)


def test_a_tick_never_sent_stays_out_once_a_revision_settles_its_question(changed_page):
    p = changed_page
    p.act("choice", "choose", {"value": ["flag-first"]}, answered=False)
    (p.dir / "index.html").write_text(
        CHANGED_PAGE.replace('id="choice" multiple', 'id="choice" multiple settled')
    )
    stamp_version(p.dir)
    asked = p.comment()
    assert p.heard() == ids(asked)


def test_an_act_taken_back_arrives_only_as_its_undo(ledger):
    """The agent isn't told that a lock it's about to read of still applies."""
    p = ledger
    p.attend("lock")
    back = p.undo(p.lock("a", False), answered=False)
    asked = p.comment()
    p.post(
        {
            "kind": "edit",
            "message": asked["id"],
            "base": asked["id"],
            "text": "Hold it.",
        }
    )
    deleted = p.undo(asked)
    assert p.heard() == ids(back, deleted)
    assert p.deliverable() == []


def test_a_change_a_revision_took_back_is_not_delivered(changed_page):
    p = changed_page
    p.save("Pay by 13 January.")
    kept = p.move("card-0", "doing")
    (p.dir / "index.html").write_text(
        CHANGED_PAGE.replace('id="letter"', 'id="letter" restated')
    )
    stamp_version(p.dir)
    asked = p.comment()
    assert p.heard() == ids(kept, asked)


def test_words_a_revision_takes_up_are_the_agents(changed_page):
    p = changed_page
    p.save("Pay by 13 January.\n\nThanks")
    (p.dir / "index.html").write_text(
        CHANGED_PAGE.replace('id="letter"', 'id="letter" restated').replace(
            "Pay by 8 January.", "Pay by 13 January.\n\nWith thanks"
        )
    )
    stamp_version(p.dir)
    p.save("Pay by 13 January.\n\nMany thanks", revision=2)
    p.comment()
    [handed] = p.frozen(p.deliverable())["batches"]
    assert handed["events"][0]["words"] == ["Many thanks"]


def test_a_change_made_while_a_delivery_is_read_goes_with_the_next(changed_page):
    p = changed_page
    p.comment()
    read = p.frozen(p.deliverable())
    saved = p.save("Pay by 13 January.")
    delivery_ack_model.receive_delivery(read)
    asked = p.comment()
    assert p.heard() == ids(saved, asked)


def test_a_change_in_a_message_goes_to_a_page_s_new_owner(changed_page, monkeypatch):
    """Whoever holds the page hears of a change nobody was told of, wherever its widget
    stands."""
    p = changed_page
    append_command(
        p.dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Sent this:\n\n<lf-draft id="note"><pre>Thanks.</pre></lf-draft>',
        },
    )
    saved = p.save("Many thanks.", "note")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "new-owner")
    claim_page(p.dir)
    asked = p.comment()
    assert p.heard() == ids(saved, asked)


def late_reading(page_dir, delivery, *flags) -> dict:
    """What `leaf delivery read` prints of a delivery of one page."""
    read = leaf("delivery", "read", delivery["id"], *flags)
    assert read.exit_code == 0, read.output
    [batch] = json.loads(read.stdout)["batches"]
    return batch


def test_a_late_reading_shows_the_words_as_they_stand_and_the_answer_owed(changed_page):
    """An agent that reads a delivery after the user changed its comment, or reads it
    again after a compaction, sees the new words with a reference that answers them, and
    the change doesn't come to it again as new input."""
    p = changed_page
    asked = p.post({"kind": "comment", "revision": 1, "text": "Deploy"})
    delivery = p.frozen(p.deliverable())
    rewrite = p.post(
        {
            "kind": "edit",
            "message": asked["id"],
            "base": asked["id"],
            "text": "DO NOT deploy",
        }
    )
    for flags in (["--no-ack"], [], []):
        batch = late_reading(p.dir, delivery, *flags)
        assert batch["replaced"] == [asked["id"]]
        [event] = batch["events"]
        assert (event["id"], event["was"]) == (rewrite["id"], "Deploy")
        assert event["text"] == "DO NOT deploy"
        [thread] = batch["threads"]
        assert [said["text"] for said in thread["messages"]] == ["DO NOT deploy"]
    assert p.deliverable() == []

    added = p.post(
        {"kind": "reply", "parent": asked["id"], "text": "Ask Sam about Friday"}
    )
    batch = late_reading(p.dir, delivery)
    assert ids(*batch["events"]) == ids(rewrite, added)
    assert "answer" not in batch["events"][0]
    assert p.deliverable() == []
    replied = leaf(
        "thread",
        "reply",
        batch["events"][1]["answer"]["ref"],
        "--done",
        "--text",
        "Held.",
    )
    assert replied.exit_code == 0, replied.output
    settled = late_reading(p.dir, delivery)
    assert ids(*settled["events"]) == ids(rewrite)
    assert "answer" not in settled["events"][0]


def test_a_late_reading_shows_the_pick_as_it_stands(changed_page):
    """A pick the user changed, took back or lost to a revision isn't read as the one
    they see applied."""
    p = changed_page

    def pick(value):
        return p.act("one", "choose", {"value": [value]}, answered=True)

    first = pick("ship")
    delivery = p.frozen(p.deliverable())
    second = pick("hold")
    batch = late_reading(p.dir, delivery)
    assert batch["replaced"] == ids(first)
    [event] = batch["events"]
    assert (event["id"], event["answer"]["action"]) == (second["id"], second["id"])
    assert p.deliverable() == []

    back = p.undo(second, answered=True)
    batch = late_reading(p.dir, delivery)
    assert ids(*batch["events"]) == ids(first, back)
    assert "replaced" not in batch
    assert p.deliverable() == []

    gone = p.undo(first, answered=False)
    batch = late_reading(p.dir, delivery)
    assert ids(*batch["events"]) == ids(gone)
    assert batch["replaced"] == ids(first)

    third, saved = pick("ship"), p.save("Pay by 13 January.")
    delivery = p.frozen([third, saved])
    (p.dir / "index.html").write_text(
        CHANGED_PAGE.replace('id="ship"', 'id="ship" restated').replace(
            'id="letter"', 'id="letter" restated'
        )
    )
    stamp_version(p.dir)
    batch = late_reading(p.dir, delivery)
    [event] = batch["events"]
    assert (event["id"], event["detail"]) == (third["id"], {"value": []})
    assert "answer" not in event
    assert batch["replaced"] == ids(saved)


def test_a_late_reading_leaves_other_new_input_to_its_own_delivery(changed_page):
    """Reading a changed comment doesn't pass over a comment elsewhere that nobody has
    handed to the agent."""
    p = changed_page
    asked = p.comment()
    delivery = p.frozen(p.deliverable())
    elsewhere = p.comment()
    added = p.post({"kind": "reply", "parent": asked["id"], "text": "Today."})
    batch = late_reading(p.dir, delivery)
    assert ids(*batch["events"]) == ids(asked, added)
    assert ids(*p.deliverable()) == ids(elsewhere)


def test_a_late_reading_carries_all_it_passes_over(changed_page):
    """What the user changed before a follow-up, and each follow-up they sent, are in the
    reading that acknowledges it, so none is lost or comes again."""
    p = changed_page
    asked = p.comment()
    delivery = p.frozen(p.deliverable())
    saved, moved = p.save("Pay by 13 January."), p.move("card-0", "doing")
    added = [
        p.post({"kind": "reply", "parent": asked["id"], "text": text})
        for text in ("Send the letter as I left it.", "Today, please.")
    ]
    batch = late_reading(p.dir, delivery)
    assert ids(*batch["events"]) == ids(asked, saved, moved, *added)
    assert p.deliverable() == []


def test_a_late_reading_shows_no_choice_the_user_has_not_sent(changed_page):
    p = changed_page
    ticked = p.act("choice", "choose", {"value": ["flag-first"]}, answered=False)
    done = p.act("choice", "answer", {}, answered=True)
    delivery = p.frozen([ticked, done])
    p.act("choice", "choose", {"value": ["backfill-first"]}, answered=False)
    batch = late_reading(p.dir, delivery)
    assert batch["replaced"] == ids(ticked)
    assert ids(*batch["events"]) == ids(done)
    assert "answer" not in batch["events"][0]


def test_a_late_reading_of_a_rewrite_says_its_message_was_deleted(changed_page):
    p = changed_page
    asked = p.comment()
    rewrite = p.post(
        {
            "kind": "edit",
            "message": asked["id"],
            "base": asked["id"],
            "text": "Send it on Friday.",
        }
    )
    delivery = p.frozen([rewrite])
    deleted = p.undo(asked)
    batch = late_reading(p.dir, delivery)
    assert (ids(*batch["events"]), batch["replaced"]) == (ids(deleted), ids(rewrite))
