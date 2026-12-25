"""The task a user's update opens: one record per update an operation
answers, named by every workflow that delivers toward it, and listed once on the lists
by its next actor."""

import model_folds as model
import pytest
from interact_support import (
    PAGE,
    PAGE_GROUP,
    _start,
    acknowledge_through,
    append_carried_log_record,
    append_command,
    declare_on_page,
    last_deliverable_seq,
    leaf,
    owed,
    queue_board_registry,
    receive_through,
    stamp_version,
    state_json,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.agents.presence import read_work
from leaf.base import standing as standing_model
from leaf.log import event_log as events_model
from leaf.records import activity as activity_model
from leaf.records import transaction as transaction_model


def _owed_answers(page_dir, reading):
    """The answers `reading` (`blocking_answers` or `turn_answers`) holds the
    agent to, by input and operation, with the delivery's reference left off."""
    work = read_work(page_dir, events_model.read_events(page_dir))
    state = work.activity_state()
    return [
        (
            item["input"],
            {
                key: value
                for key, value in item["answer"].items()
                if key in {"kind", "parent", "responds", "action"}
            },
        )
        for item in reading(state)
    ]


def test_two_messages_in_a_row_publish_one_record_both_workflows_name(page_dir):
    """The reply to the newer message answers both, so only the newer one publishes a
    record, and the older one's workflow delivers toward it too."""
    stamp_version(page_dir)
    first = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "A"}
    )
    second = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": first["id"], "text": "B"},
    )
    state = state_json(page_dir)
    [record] = [item for item in state["tasks"] if item["source"]["kind"] == "update"]
    assert (record["id"], record["state"], record["next_actor"]) == (
        second["id"],
        "waiting",
        "agent",
    )
    assert sorted(
        (item["input"], item["task"]) for item in state["workflows"]
    ) == sorted([(first["id"], record["id"]), (second["id"], record["id"])])
    assert [row["id"] for row in state["work_lists"]["tasks"]] == [record["id"]]
    assert [item["id"] for item in state["activity"]["answers"]] == [record["id"]]

    thread_model.post_reply(
        page_dir,
        {"parent": second["id"], "responds": second["id"]},
        "Answered together",
    )
    answered = state_json(page_dir, "--all")
    assert answered["workflows"] == []
    assert answered["work_lists"]["tasks"] == []
    [done] = [item for item in answered["tasks"] if item["source"]["kind"] == "update"]
    assert (done["id"], done["next_actor"]) == (record["id"], None)
    assert standing_model.answered(done)


OPTIONS = (
    '<lf-options id="choice"><lf-option id="a">A</lf-option>'
    '<lf-option id="b">B</lf-option></lf-options>'
)


def _listed_once(state) -> dict:
    """The lists of view 1, checked against the rule that keeps a widget the user
    discussed from being listed twice: a record stands on at most one list, Tasks
    lists update records and tasks alone, and every widget record the agent holds
    stands beside an open update record the agent owes in the same thread."""
    view = state["views"]["1"]
    queues = view["work_lists"]
    records = {record["id"]: record for record in [*view["questions"], *view["tasks"]]}
    listed = [row["id"] for row in queues["questions"] + queues["tasks"]]
    assert len(listed) == len(set(listed))
    assert {row["kind"] for row in queues["tasks"]} <= {"task"}
    owing = [
        record
        for record in records.values()
        if record["source"]["kind"] == "update" and record["next_actor"] == "agent"
    ]
    for record in records.values():
        if record["source"]["kind"] == "widget" and record["next_actor"] == "agent":
            assert any(
                record["thread"] is None or other["thread"] == record["thread"]
                for other in owing
            )
    return {
        "questions": [row["id"] for row in queues["questions"]],
        "tasks": [row["id"] for row in queues["tasks"]],
        "agents": sorted(
            record["id"]
            for record in records.values()
            if standing_model.is_open(record)
            and record["next_actor"] == "agent"
            and record["source"]["kind"] != "task"
        ),
    }


def test_a_widget_the_user_discusses_is_listed_once_through_the_comment():
    """A comment on a widget's question, or a reply after a widget an agent sent
    into a thread, hands the widget to the agent until the agent answers. The widget's
    record turns the agent's and the user's message publishes its own; Tasks lists
    the message's alone, and Questions no longer lists the widget."""
    document = model.leaf_page("Questions", OPTIONS)
    comment = {
        "kind": "comment",
        "id": "c1",
        "author": "user",
        "text": "What does this mean?",
        "anchor": {"element": "a", "quote": "A"},
    }
    assert _listed_once(model.reading(document, [comment])) == {
        "questions": [],
        "tasks": ["c1"],
        "agents": ["c1", "widget:choice"],
    }

    opened = {"kind": "comment", "id": "t", "author": "user", "text": "Help me pick."}
    asked = {
        "kind": "reply",
        "id": "asked",
        "author": "agent",
        "parent": "t",
        "responds": "t",
        "text": "Which route?\n\n" + OPTIONS.replace('id="', 'id="t-'),
    }
    later = {"kind": "reply", "id": "r", "author": "user", "parent": "t", "text": "C?"}
    bare_page = model.leaf_page("Questions", "<p>Nothing to answer here.</p>")
    assert _listed_once(model.reading(bare_page, [opened, asked, later])) == {
        "questions": [],
        "tasks": ["r"],
        "agents": ["r", "widget:t-choice"],
    }


def test_stop_and_idle_hold_the_agent_to_the_answers_it_owed_before(claimed):
    """The answers that hold the turn and refuse idling are the ones the page owed
    before updates published records: the newest of two messages in a row, the newest
    card of a finished queue sent in a thread, a pick on a page question, and nothing
    for a draft edit or a message a harness handed back."""
    declare_on_page(
        claimed, lambda registry: registry.update(queue_board_registry(registry))
    )
    (claimed / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="choice">').replace(
            "</section>",
            '<lf-draft id="note"><pre>Blue room.</pre></lf-draft></section>',
        )
    )
    stamp_version(claimed)
    first = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "A"}
    )
    second = append_carried_log_record(
        claimed,
        {"kind": "reply", "author": "user", "parent": first["id"], "text": "B"},
    )
    handed_back = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "C"}
    )
    thread_model.fail_answer(
        claimed,
        handed_back["id"],
        "turn_failed",
        "The agent's turn ended without an answer. Send it again to retry.",
        attempt="the-failed-attempt",
    )
    board = append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Sort these follow-ups.\n\n" + '<lf-board id="triage">'
            '<lf-column id="queue" label="Queued">'
            '<lf-card id="card-a" label="Rolling expiry"><strong>Rolling expiry</strong></lf-card>'
            '<lf-card id="card-b" label="Retry budget"><strong>Retry budget</strong></lf-card>'
            "</lf-column>"
            '<lf-column id="keep" label="Kept"></lf-column>'
            "</lf-board>",
        },
    )
    moves = [
        append_command(
            claimed,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "triage",
                "verb": "move",
                "detail": {"unit": card, "value": "keep", "rank": rank},
                # The queue says it is answered once its Queued column is empty.
                "answered": emptied,
            },
        )
        for card, rank, emptied in (("card-a", "i", False), ("card-b", "r", True))
    ]
    append_command(
        claimed,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "note",
            "verb": "edit",
            "detail": {"value": "Green room."},
            # A draft says words stand in it, whether or not it asks the user.
            "answered": True,
        },
    )
    picked = append_command(
        claimed,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["backfill-first"]},
            "answered": True,
        },
    )
    receive_through(claimed, last_deliverable_seq(claimed))

    expected = [
        (
            second["id"],
            {"kind": "reply", "parent": second["id"], "responds": second["id"]},
        ),
        (
            moves[-1]["id"],
            {"kind": "reply", "parent": board["id"], "responds": moves[-1]["id"]},
        ),
        (picked["id"], {"kind": "status", "action": picked["id"]}),
    ]
    assert _owed_answers(claimed, activity_model.blocking_answers) == expected
    assert _owed_answers(claimed, activity_model.turn_answers) == expected


def test_a_queued_update_holds_the_agent_once_it_starts_it(claimed):
    """An update a harness queue holds is answered by the turn the queue opens, so it
    holds the agent to nothing until then; one the agent starts ahead of the queue
    holds it as any update it took in hand does."""
    started, waiting = (
        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": text}
        )
        for text in ("Tighten the lede.", "And the title?")
    )
    with transaction_model.PageTransaction(claimed) as transaction:
        delivery_model.record_pickup(transaction, [started, waiting], phase="queued")
    acknowledge_through(claimed, waiting["seq"])
    assert _owed_answers(claimed, activity_model.blocking_answers) == []

    assert _start(claimed, started["id"], "Cutting the lede").exit_code == 0
    assert _owed_answers(claimed, activity_model.blocking_answers) == [
        (
            started["id"],
            {"kind": "reply", "parent": started["id"], "responds": started["id"]},
        )
    ]


@pytest.mark.parametrize("handed", [False, True], ids=["unheard", "handed"])
def test_an_undo_reopens_a_finished_pick_only_once_the_agent_had_the_later_one(
    page_dir, handed
):
    """The agent finishes the user's pick, and the user picks another and takes it
    back. An agent never told of the second has nothing left to do; one that was may
    have acted on it, so it owes the first again."""
    (page_dir / "index.html").write_text(
        model.leaf_page(
            "Fig",
            '<lf-group id="which" label="Which fig?"><lf-options id="fig">'
            '<lf-option id="left" label="Left">Left</lf-option>'
            '<lf-option id="right" label="Right">Right</lf-option>'
            "</lf-options></lf-group>",
        )
    )
    stamp_version(page_dir)

    def pick(option):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "fig",
                "verb": "choose",
                "detail": {"value": [option]},
                "answered": True,
            },
        )

    first = pick("left")
    receive_through(page_dir, last_deliverable_seq(page_dir))
    done = leaf("task", "status", page_dir, first["id"], "done")
    assert done.exit_code == 0, done.output
    second = pick("right")
    if handed:
        receive_through(page_dir, last_deliverable_seq(page_dir))
    append_command(
        page_dir,
        {
            "kind": "undo",
            "author": "user",
            "undoes": second["id"],
            "answered": True,
        },
    )
    again = [first["id"]] if handed else []
    assert [item["input"] for item in owed(state_json(page_dir))] == again
