"""One question inventory, its canonical values, and its presentation context."""

import json
from copy import deepcopy
from pathlib import Path

import model_folds as model
import pytest
from interact_support import (
    append_carried_log_record,
    append_command,
    declare_on_page,
    freeze_events,
    page_state,
    served_questions,
    stamp_version,
    state_json,
)

from leaf.base import schema as schema_model
from leaf.base import standing as standing_model
from leaf.log.projection import page_reading
from leaf.log.replaced_revisions import replaced
from leaf.records.work_state import work_state
from leaf.serving.served_state.browser import browser_state
from leaf.source import question_sources
from leaf.source import structure as structure_model
from leaf.source.passages import element_name
from leaf.source.reading import SourceReading
from leaf.source.structure import SourceDocument
from model.interact_contract import _stateful_page_declaration

OPTIONS = '<lf-options id="choice" {attrs}><lf-option id="a">A</lf-option><lf-option id="b">B</lf-option></lf-options>'


def page(attrs="", context=None):
    content = OPTIONS.format(attrs=attrs)
    if context:
        content = f'<lf-group id="{context}" label="Which route?"><h2 id="{context}-h">Which route?</h2>{content}</lf-group>'
    return model.leaf_page("Questions", content)


def page_questions(state, revision=1):
    """The questions the page's document makes in view `revision`."""
    view = state["views"][str(revision)]
    return standing_model.collection(
        [item for item in view["questions"] if item["thread"] is None]
    )


def test_context_changes_prompt_target_without_changing_question_identity_or_value():
    state = model.reading(
        {1: page(), 2: page(context="evidence")},
        [
            {
                "kind": "action",
                "widget": "choice",
                "verb": "choose",
                "detail": {"value": ["a"]},
                "answered": True,
            }
        ],
    )
    [item] = page_questions(state, 2)["all"]
    assert (item["id"], item["source"]["id"]) == ("widget:choice", "choice")
    assert item["prompt"] == {
        "text": "Which route?",
        "target": "evidence",
    }
    assert item["answer"]["value"] == ["a"]
    assert standing_model.answered(item)


def test_a_decision_is_independent_and_survives_revision_until_restated():
    """A permission is an ordinary decision: it answers its own request, and a
    completion stamp does not ask again."""
    permit = (
        '<lf-options id="permit"><lf-option id="publish">Publish</lf-option>'
        '<lf-option id="hold">Keep it private</lf-option></lf-options>'
    )
    document = model.leaf_page("Permission", permit + OPTIONS.format(attrs=""))
    approved = {
        "kind": "action",
        "id": "approval",
        "widget": "permit",
        "verb": "choose",
        "detail": {"value": ["publish"]},
        "answered": True,
    }
    state = model.reading(document, [approved])
    items = {item["id"]: item for item in page_questions(state)["all"]}
    assert standing_model.answered(items["widget:permit"])
    assert items["widget:permit"]["answer"]["event"]["id"] == "approval"
    assert items["widget:choice"]["state"] == "waiting"
    assert any(
        item["id"] == "approval" for item in state["views"]["1"]["work_lists"]["tasks"]
    )

    # Explicit `task_status` `done` settles the agent's update while the log keeps the pick.
    revised = document.replace("Permission", "Permission and progress")
    stamp = {
        "kind": "version",
        "author": "agent",
        "version": 1,
        "revision": 2,
        "text": "Published the report.",
    }
    settled = {
        "kind": "task_status",
        "author": "agent",
        "item": "approval",
        "state": "done",
    }
    state = model.reading({1: document, 2: revised}, [approved, stamp, settled])
    items = {item["id"]: item for item in page_questions(state, 2)["all"]}
    assert standing_model.answered(items["widget:permit"])
    assert state["views"]["2"]["work_lists"]["tasks"] == []

    state = model.reading(
        document,
        [approved, {"kind": "undo", "undoes": "approval", "answered": False}],
    )
    items = {item["id"]: item for item in page_questions(state)["all"]}
    assert items["widget:permit"]["state"] == "waiting"

    # Restating asks again, so the new version carries no pick.
    changed = document.replace('id="permit"', 'id="permit" restated')
    state = model.reading(
        {1: document, 2: changed}, [approved, {**stamp, "restated": ["permit"]}]
    )
    items = {item["id"]: item for item in page_questions(state, 2)["all"]}
    assert items["widget:permit"]["state"] == "waiting"


def test_questions_name_their_exact_owning_message_without_conflating_thread_identity():
    document = page()
    events: list[dict] = [
        {
            "kind": "version",
            "id": "stamp",
            "author": "agent",
            "version": 1,
            "text": "Ready",
        },
        {
            "kind": "comment",
            "id": "thread",
            "author": "agent",
            "text": "Choose the first route.\n\n"
            + OPTIONS.format(attrs="").replace('id="', 'id="root-'),
        },
        {
            "kind": "reply",
            "id": "later",
            "author": "agent",
            "parent": "thread",
            "text": "Choose the later route too.\n\n"
            + OPTIONS.format(attrs="").replace('id="', 'id="later-'),
        },
        {
            "kind": "comment",
            "id": "prompt",
            "author": "agent",
            "text": "Is this useful?",
            "question": True,
        },
    ]
    state = model.reading(document, events)
    inventory = {
        item["id"]: (item["thread"], item["message"])
        for item in [*page_questions(state)["all"], *served_questions(state)["all"]]
    }
    assert inventory == {
        "widget:choice": (None, None),
        "widget:root-choice": ("thread", "thread"),
        "widget:later-choice": ("thread", "later"),
        "message:prompt": ("prompt", "prompt"),
    }


def test_an_edit_moves_what_its_message_asks():
    """A message asks with the widgets its latest wording holds: an edit that takes a
    choice out withdraws its question, one that adds a choice asks it, and the panel
    draws each message's current HTML."""
    events: list[dict] = [
        {
            "kind": "comment",
            "id": "thread",
            "author": "agent",
            "text": "Choose a route.\n\n"
            + OPTIONS.format(attrs="").replace('id="', 'id="root-'),
        },
        {"kind": "comment", "id": "plain", "author": "agent", "text": "Which store?"},
        {
            "kind": "edit",
            "id": "withdraw",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "message": "thread",
            "text": "Withdrawn: the later thread asks instead.",
        },
        {
            "kind": "edit",
            "id": "ask",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "message": "plain",
            "text": "Which store?\n\n"
            + OPTIONS.format(attrs="").replace('id="', 'id="store-'),
        },
    ]
    state = model.reading(page(), events)
    asked = {item["id"]: item["message"] for item in served_questions(state)["all"]}
    assert asked == {"widget:store-choice": "plain"}
    drawn = {
        message["id"]: message.get("html", False)
        for thread in model.threads(state).values()
        for message in thread["msgs"]
    }
    assert drawn == {"thread": False, "plain": True}


def test_partial_and_completed_empty_values_are_distinct_from_no_answer_and_undo_reopens():
    document = page("multiple")
    events: list[dict] = [
        {
            "kind": "action",
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": []},
            "answered": False,
        }
    ]
    [initial] = page_questions(model.reading(document))["all"]
    assert initial["answer"] is None
    [partial] = page_questions(model.reading(document, events))["all"]
    assert (partial["state"], partial["answer"]["value"]) == ("waiting", [])
    events.append(
        {
            "kind": "action",
            "widget": "choice",
            "verb": "answer",
            "detail": {},
            "answered": True,
        }
    )
    [completed] = page_questions(model.reading(document, events))["all"]
    assert standing_model.answered(completed)
    assert completed["answer"]["value"] == []
    assert completed["answer"]["event"]["id"] == "e2"
    events.append({"kind": "undo", "undoes": "e2", "answered": False})
    [reopened] = page_questions(model.reading(document, events))["all"]
    assert (reopened["state"], reopened["answer"]["value"]) == ("waiting", [])


def test_a_widget_never_asked_is_absent_and_one_that_stops_asking_withdraws_its_request():
    assert page_questions(model.reading(page("settled")))["all"] == []
    [withdrawn] = page_questions(model.reading({1: page(), 2: page("settled")}), 2)[
        "all"
    ]
    assert (
        withdrawn["state"],
        withdrawn["outcome"],
        withdrawn["answer"],
        withdrawn["next_actor"],
    ) == ("ended", "dropped", None, None)
    restating = {
        "kind": "version",
        "author": "agent",
        "version": 1,
        "revision": 2,
        "text": "Reworded the question.",
        "restated": ["choice"],
    }
    assert (
        page_questions(
            model.reading({1: page(), 2: page("settled restated")}, [restating]), 2
        )["all"]
        == []
    )


def test_an_question_outlives_a_version_without_its_widget():
    """A widget that asked keeps its question through a version that drops it,
    so bringing it back settled withdraws the question rather than forgetting it."""
    gone = model.leaf_page("Questions", "<p>Elsewhere.</p>")
    state = model.reading({1: page(), 2: gone, 3: page("settled")})
    [withdrawn] = page_questions(state, 3)["all"]
    assert (withdrawn["id"], withdrawn["state"], withdrawn["outcome"]) == (
        "widget:choice",
        "ended",
        "dropped",
    )


def test_a_widget_an_earlier_version_showed_in_an_exhibit_never_asked():
    """An exhibit shows the widgets in it rather than asking with them, in a page's
    history as in its current version, so a widget an earlier version showed leaves
    no finished question once a later one moves it out and settles it."""
    shown = model.leaf_page(
        "Questions",
        f'<lf-sample id="kit" label="Kit">{OPTIONS.format(attrs="")}</lf-sample>',
    )
    assert page_questions(model.reading({1: shown, 2: page("settled")}), 2)["all"] == []


def test_a_view_reads_what_earlier_versions_asked_from_the_log():
    """Which widgets once asked is read from what the log records of each replaced
    version (`replaced_revisions`), so serving versions 3 and 4 reads neither 1 nor
    2, though only version 2 asked."""
    registry = model.model_layer()
    readings = {
        index: SourceReading(
            SourceDocument(page("" if index == 2 else "settled")), registry
        )
        for index in range(1, 5)
    }
    events = [
        {
            "id": f"r{index}",
            "seq": index - 1,
            "ts": model.NOW,
            "author": "page",
            "kind": "activation",
            "attention": False,
            "revision": index,
            "activation": f"r{index}-{'0' * 16}",
            "replaced": replaced(
                page_reading(readings[index - 1], [], index - 1), readings[index]
            ),
        }
        for index in range(2, 5)
    ]
    state, _ = browser_state(
        {3: readings[3], 4: readings[4]},
        events,
        4,
        {3, 4},
        work_state(Path("page"), events, readings[4], 4, model.UNCLAIMED, model.NOW),
    )
    for revision in (3, 4):
        [item] = page_questions(state, revision)["all"]
        assert (item["id"], item["state"], item["outcome"]) == (
            "widget:choice",
            "ended",
            "dropped",
        )


def test_a_pinned_view_reads_its_threads_under_its_own_registry():
    """A revision captured its thread widgets under its own registry, so a view
    pinned to it classifies their decisions there. A decision whose operation that
    registry defines otherwise is none in that view: the question it answers stays open
    and the thread the user's, while the active view reads it answered and the
    thread waiting on the agent to pick it up."""

    def registry(attr):
        layer = deepcopy(model.model_layer())
        layer["lf-value-ask"] = {
            "attributes": {
                "properties": {
                    "active": {"type": "boolean"},
                    "value": {"type": "boolean"},
                    "chosen": {"type": "boolean"},
                },
                "required": ["id"],
            },
            "content": "none",
            "awaits": {
                "when": {"active": [True]},
                "value": "set",
            },
            "verbs": {
                "set": {"unit": "widget", "record": {"kind": "value", "attr": attr}}
            },
        }
        return layer

    earlier, later = registry("value"), registry("chosen")
    document = model.leaf_page("Value", '<p id="p">Notes.</p>')
    # The log as the door admits it, stamped as a fold reads it.
    events: list[dict] = model._fold(
        document,
        [
            {
                "kind": "comment",
                "author": "agent",
                "text": "Ship it?\n\n"
                + '<lf-value-ask id="typed" active></lf-value-ask>',
            },
            {
                "kind": "action",
                "widget": "typed",
                "verb": "set",
                "detail": {"value": True},
                "answered": True,
            },
        ],
        registry=later,
    ).events
    parsed = SourceDocument(document)
    readings = {1: SourceReading(parsed, earlier), 2: SourceReading(parsed, later)}
    state, _ = browser_state(
        readings,
        events,
        2,
        {1, 2},
        work_state(Path("page"), events, readings[2], 2, model.UNCLAIMED, model.NOW),
    )

    def read(revision):
        view = state["views"][str(revision)]
        [thread] = view["thread"]["threads"]
        [item] = [
            entry
            for entry in view["questions"]
            if entry["thread"] and entry["source"]["kind"] == "widget"
        ]
        return (
            [entry["event"]["id"] for entry in view["thread"]["projection"]["entries"]],
            (item["id"], item["state"], item["outcome"]),
            thread["leading"],
            [item["id"] for item in view["work_lists"]["questions"]],
        )

    assert read(2) == (
        [events[1]["id"]],
        ("widget:typed", "ended", "done"),
        events[1]["id"],
        [],
    )
    assert read(1) == (
        [],
        ("widget:typed", "waiting", None),
        "widget:typed",
        ["widget:typed"],
    )


@pytest.mark.parametrize("value", [False, 0])
def test_false_and_zero_are_typed_answers(value):
    registry = deepcopy(model.model_layer())
    registry["lf-value-ask"] = {
        "attributes": {
            "properties": {
                "active": {"type": "boolean"},
                "value": {"type": ["boolean", "integer"]},
            },
            "required": ["id"],
        },
        "content": "none",
        "awaits": {
            "when": {"active": [True]},
            "value": "set",
        },
        "verbs": {
            "set": {"unit": "widget", "record": {"kind": "value", "attr": "value"}}
        },
    }
    document = model.leaf_page(
        "Value", '<lf-value-ask id="typed" active></lf-value-ask>'
    )
    [item] = page_questions(
        model.reading(
            document,
            [
                {
                    "kind": "action",
                    "widget": "typed",
                    "verb": "set",
                    "detail": {"value": value},
                    "answered": True,
                }
            ],
            registry=registry,
        )
    )["all"]
    assert standing_model.answered(item)
    assert item["answer"]["value"] is value


def test_changed_value_does_not_reuse_an_earlier_completion_event():
    """A pick changed after Done keeps the question answered, as the widget says, and
    the answer's gesture is the pick that changed it, never the Done before it."""
    events: list[dict] = [
        {
            "kind": "action",
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["a"]},
            "answered": False,
        },
        {
            "kind": "action",
            "widget": "choice",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
        {
            "kind": "action",
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["b"]},
            "answered": True,
        },
    ]
    state = model.reading(page("multiple"), events)
    [item] = page_questions(state)["all"]
    assert item["answer"]["value"] == ["b"]
    assert item["answer"]["event"]["id"] == "e3"


def answered_in_words(*later):
    """A user's comment, the agent's reply asking back in words, then `later`."""
    return [
        {"kind": "comment", "id": "t", "author": "user", "text": "Schedule it."},
        {
            "kind": "reply",
            "id": "asking",
            "author": "agent",
            "parent": "t",
            "responds": "t",
            "text": "Weekly or daily?",
            "question": True,
        },
        *later,
    ]


def test_a_question_in_a_reply_waits_on_the_user_until_their_next_message():
    """A message's question is answered in words: it waits on the user, titled by its
    words, until their next message in its thread, which is its answer."""
    [item] = served_questions(model.reading(page("settled"), answered_in_words()))[
        "all"
    ]
    assert (item["id"], item["state"], item["next_actor"]) == (
        "message:asking",
        "waiting",
        "user",
    )
    assert item["prompt"]["text"] == "Weekly or daily?"
    state = model.reading(
        page("settled"),
        answered_in_words(
            {
                "kind": "reply",
                "id": "r",
                "author": "user",
                "parent": "t",
                "text": "Daily",
            }
        ),
    )
    [item] = served_questions(state)["all"]
    assert standing_model.answered(item)
    assert item["next_actor"] is None
    assert item["answer"]["value"] == {"text": "Daily"}
    assert item["answer"]["event"]["id"] == "r"
    assert lists(state) == ([], ["r"], [])


def reopened(*later):
    """The question above answered by a reply that asks back, the agent's reply
    reopening it, then `later`."""
    return answered_in_words(
        {
            "kind": "reply",
            "id": "r",
            "author": "user",
            "parent": "t",
            "text": "What's the difference?",
        },
        {
            "kind": "reply",
            "id": "again",
            "author": "agent",
            "parent": "r",
            "responds": "r",
            "text": "Daily costs more. Weekly or daily?",
            "question": ["message:asking"],
        },
        *later,
    )


def test_a_reopened_question_keeps_its_id_and_words_and_stands_on_the_reply():
    """A question the agent reopens waits on the user again under the id and words it
    had, so a plan step naming it keeps its title, and stands on the reopening reply:
    what they said before it no longer answers it, and their next message does."""
    state = model.reading(page("settled"), reopened())
    [item] = served_questions(state)["all"]
    assert (item["id"], item["state"], item["next_actor"]) == (
        "message:asking",
        "waiting",
        "user",
    )
    assert item["message"] == "again"
    assert item["prompt"]["text"] == "Weekly or daily?"
    assert item["answer"] is None
    assert lists(state)[0] == ["message:asking"]

    state = model.reading(
        page("settled"),
        reopened(
            {
                "kind": "reply",
                "id": "settled",
                "author": "user",
                "parent": "again",
                "text": "Weekly",
            }
        ),
    )
    [item] = served_questions(state)["all"]
    assert item["id"] == "message:asking"
    assert standing_model.answered(item)
    assert item["answer"]["value"] == {"text": "Weekly"}


def test_a_question_asked_again_after_a_resolve_stands_until_the_next():
    """A resolve ends a question asked before it: the user's later message, which
    reopens the thread, neither answers nor restores it, while asking it again in a
    reply stands until the thread is resolved again."""
    resolved = {"kind": "resolve", "id": "first", "author": "agent", "thread": "t"}
    later = {"kind": "reply", "id": "later", "author": "user", "parent": "t"}
    again = {
        "kind": "reply",
        "id": "again",
        "author": "agent",
        "parent": "t",
        "text": "Weekly or daily, after all?",
        "question": ["message:asking"],
    }
    for events, actor in (
        ((resolved,), None),
        ((resolved, {**later, "text": "Fix the heading's typo too."}), None),
        ((resolved, again), "user"),
        ((resolved, again, {**resolved, "id": "second"}), None),
    ):
        state = model.reading(page("settled"), answered_in_words(*events))
        [item] = served_questions(state)["all"]
        assert (item["state"], item["next_actor"]) == ("waiting", actor)


def test_reopening_a_thread_asks_again_only_what_its_newest_resolve_ended():
    """A reopen takes back the closings since the thread last stood open. A
    question an earlier resolve ended, before a reply reopened the thread, stays
    ended, and so does one the user's resolve ended when the agent reopens it."""
    close = {"kind": "resolve", "id": "close", "author": "user", "thread": "t"}
    reopen = {"kind": "reopen", "id": "reopen", "author": "user", "thread": "t"}
    size = {
        "kind": "reply",
        "id": "size",
        "author": "agent",
        "parent": "t",
        "text": "Which size?",
        "question": True,
    }

    def standing(*events) -> dict:
        state = model.reading(page("settled"), answered_in_words(*events))
        return {
            item["id"]: (item["state"], item["next_actor"])
            for item in served_questions(state)["all"]
        }

    waiting, ended = ("waiting", "user"), ("waiting", None)
    assert standing(close, reopen) == {"message:asking": waiting}
    for events in (
        (close, size, {**close, "id": "again"}, reopen),
        (close, size, reopen),
    ):
        assert standing(*events) == {"message:asking": ended, "message:size": waiting}
    assert standing(close, {**reopen, "author": "agent"}) == {"message:asking": ended}


def test_a_served_record_says_whether_its_own_answer_stands():
    """Every reader takes `answered` from the record: the user's words answer a
    question, and a resolve that ends it is no answer of theirs."""

    def served(*later) -> dict:
        state = model.reading(page("settled"), answered_in_words(*later))
        [item] = served_questions(state)["all"]
        return item

    words = {
        "kind": "reply",
        "id": "said",
        "author": "user",
        "parent": "asking",
        "text": "Weekly",
    }
    resolved = {"kind": "resolve", "id": "close", "author": "agent", "thread": "t"}
    assert served()["answered"] is False
    assert served(words)["answered"] is True
    closed = served(resolved)
    assert (closed["next_actor"], closed["answered"]) == (None, False)


def test_a_group_around_a_decision_widget_stays_one_question():
    [item] = page_questions(model.reading(page(context="frame"), []))["all"]
    assert (item["id"], item["prompt"]["target"]) == ("widget:choice", "frame")


def lists(state) -> tuple[list, list, list]:
    """Questions and Tasks as served, and the open questions whose next move is the
    agent's, which Tasks lists through the update's task that handed them over."""
    queues = state["views"]["1"]["work_lists"]
    return (
        sorted(item["id"] for item in queues["questions"]),
        sorted(item["id"] for item in queues["tasks"]),
        sorted(
            item["id"]
            for item in state["views"]["1"]["questions"]
            if item["state"] == "waiting" and item["next_actor"] == "agent"
        ),
    )


def test_questions_lists_one_row_for_each_place_the_user_answers_at():
    """A thread's reply answers every question asked in it, so they share its row, and a
    thread about a decision is one place with it, so its row rides on the decision's.
    Each record still settles by its own rule: answering the decision leaves the
    thread's questions on their own row until the user replies."""
    document = model.leaf_page(
        "Questions",
        '<p id="intro">Context.</p><section id="case"><h2>Which route?</h2>'
        + OPTIONS.format(attrs="")
        + "</section>",
    )

    def asked(thread, anchor, *replies):
        return [
            {
                "kind": "comment",
                "id": thread,
                "author": "user",
                "text": "Show me.",
                "anchor": {"element": anchor},
            },
            *(
                {
                    "kind": "reply",
                    "id": reply,
                    "author": "agent",
                    "parent": thread,
                    "responds": thread,
                    "text": "Try it before choosing.",
                    "question": True,
                }
                for reply in replies
            ),
        ]

    events: list[dict] = asked("about", "case", "r1", "r2") + asked(
        "aside", "intro", "r3"
    )

    def rows(state):
        return sorted(
            (row["id"], row["also"])
            for row in state["views"]["1"]["work_lists"]["questions"]
        )

    assert rows(model.reading(document, events)) == [
        ("message:r3", []),
        ("widget:choice", ["message:r1", "message:r2"]),
    ]
    chosen = {
        "kind": "action",
        "widget": "choice",
        "verb": "choose",
        "detail": {"value": ["a"]},
        "answered": True,
    }
    assert rows(model.reading(document, [*events, chosen])) == [
        ("message:r1", ["message:r2"]),
        ("message:r3", []),
    ]


def test_a_page_listing_names_the_rows_questions_holds():
    """The listing a page publishes names a widget's Questions row by its group's prompt
    and target, and a thread's by the thread's title (null while untitled) and thread
    id, never by the Markdown it was asked in; names go whole for callers to cut at
    their own width. Unread open threads travel beside them without message bodies."""
    asked = [
        {"kind": "comment", "id": "t", "author": "user", "text": "Why poll?"},
        {
            "kind": "reply",
            "id": "r1",
            "author": "agent",
            "parent": "t",
            "responds": "t",
            "text": "Use **5 s** or `30 s`?\n\n- fewer reads\n- fresher",
            "question": True,
        },
    ]
    titled = {
        "kind": "thread_title",
        "author": "agent",
        "thread": "t",
        "title": "Poll interval",
        "agent": "Claude",
        "session": "s1",
    }
    read_reply = {
        "kind": "read",
        "author": "user",
        "messages": [{"message": "r1", "version": "r1"}],
    }
    resolved_thread = [
        {"kind": "comment", "id": "t2", "author": "user", "text": "Done?"},
        {
            "kind": "reply",
            "id": "r2",
            "author": "agent",
            "parent": "t2",
            "responds": "t2",
            "text": "Yes.",
        },
        {"kind": "resolve", "author": "user", "thread": "t2"},
    ]
    plain = model.leaf_page("Questions", '<p id="intro">Context.</p>')

    def questions(document, events):
        listing = model.served_page_listing(document, events)
        return listing["questions"], listing["unread_threads"]

    assert questions(page(context="route"), asked) == (
        [
            {
                "id": "widget:choice",
                "kind": "widget",
                "title": "Which route?",
                "target": "route",
                "thread": None,
            },
            {
                "id": "message:r1",
                "kind": "message",
                "title": None,
                "target": None,
                "thread": "t",
            },
        ],
        [{"id": "t", "title": None, "last_unread": "r1"}],
    )
    assert questions(page(context="route"), [*asked, titled]) == (
        [
            {
                "id": "widget:choice",
                "kind": "widget",
                "title": "Which route?",
                "target": "route",
                "thread": None,
            },
            {
                "id": "message:r1",
                "kind": "message",
                "title": "Poll interval",
                "target": None,
                "thread": "t",
            },
        ],
        [{"id": "t", "title": "Poll interval", "last_unread": "r1"}],
    )
    # Read and resolved threads stay out of unread_threads.
    assert (
        questions(
            page(context="route"), [*asked, titled, read_reply, *resolved_thread]
        )[1]
        == []
    )
    assert questions(plain, []) == ([], [])
    long = (
        "Which route should the nightly export take " + "past the archive " * 8 + "now?"
    )
    document = page(context="route").replace("Which route?", long)
    items, unread = questions(document, [])
    assert ([item["title"] for item in items], unread) == ([long], [])


FRAMED = model.leaf_page(
    "Questions",
    '<p id="intro">Context.</p><section id="case"><p>Two weeks of work.</p>'
    '<lf-group id="frame" label="Two routes"><h2 id="head">Two routes</h2><div id="first">'
    + OPTIONS.format(attrs="")
    + "</div>"
    + OPTIONS.format(attrs="").replace('id="', 'id="y-')
    + OPTIONS.format(attrs="settled").replace('id="', 'id="shown-')
    + "</lf-group></section>",
)


@pytest.mark.parametrize(
    ("anchor", "held"),
    [
        ({"element": "a", "quote": "A"}, ["widget:choice"]),
        ({"element": "head", "quote": "Two"}, ["widget:choice", "widget:y-choice"]),
        ({"element": "shown-a", "quote": "A"}, ["widget:choice", "widget:y-choice"]),
        ({"element": "choice", "datum": "row-1"}, []),
        (
            {"element": "shown-a", "datum": "row-1"},
            ["widget:choice", "widget:y-choice"],
        ),
        ({"element": "a", "datum": "bar-1"}, ["widget:choice"]),
        ({"element": "first"}, ["widget:choice"]),
        ({"element": "case"}, ["widget:choice", "widget:y-choice"]),
        ({"element": "case", "quote": "Two weeks"}, []),
        ({"element": "case", "datum": "row-1"}, []),
        ({"element": "intro", "quote": "Context"}, []),
    ],
    ids=[
        "option",
        "name",
        "display-only",
        "drawn-row",
        "row-of-evidence",
        "row-in-an-option",
        "part",
        "section",
        "section-words",
        "section-row",
        "elsewhere",
    ],
)
def test_a_comment_on_an_question_is_the_agents_turn_until_the_agent_replies(
    anchor, held
):
    """The user's comment about an open question hands it to the agent without answering
    it: the question leaves Questions while the comment's answer stands in Tasks,
    through the user's resolve, and returns to Questions once the agent replies — even
    when that reply opens a `--task`. A comment on one question, or on the part of the
    group holding it, leaves its sibling in the group with the user; one on the heading
    naming the group, on a widget there that asks nothing or on the section holding the
    group is about both, and one elsewhere, on that section's own words or on a row it
    draws about none. One on a row the asking widget itself draws leaves its question with
    the user, whose other rows still wait."""
    comment = {
        "kind": "comment",
        "id": "c1",
        "author": "user",
        "text": "What does this mean?",
        "anchor": anchor,
    }
    items = ["widget:choice", "widget:y-choice"]
    owed = sorted(set(items) - set(held))
    reading = model.reading(FRAMED, [comment])
    assert lists(reading) == (owed, ["c1"], held)
    resolve = {"kind": "resolve", "author": "user", "thread": "c1"}
    assert lists(model.reading(FRAMED, [comment, resolve])) == (
        owed,
        ["c1"],
        held,
    )
    reply = {
        "kind": "reply",
        "author": "agent",
        "parent": "c1",
        "responds": "c1",
        "text": "It means the first route.",
    }
    assert lists(model.reading(FRAMED, [comment, reply])) == (items, [], [])
    own_task = {**reply, "id": "p1", "task": {"title": "Follow up on docs"}}
    assert lists(model.reading(FRAMED, [comment, own_task, resolve])) == (
        items,
        ["p1"],
        [],
    )
    # Explicit `gates` keeps only the named widget question(s) out of Questions until
    # the task ends, leaving siblings in Questions.
    gating = {
        **reply,
        "id": "p2",
        "task": {
            "title": "Audit first route",
            "state": "on_hold",
            "waiting_on": "subagent audit",
            "gates": ["widget:choice"],
        },
    }
    gated_reading = model.reading(FRAMED, [comment, gating])
    assert lists(gated_reading) == (["widget:y-choice"], ["p2"], ["widget:choice"])
    gated_by_id = {
        item["id"]: item
        for item in [
            *gated_reading["views"]["1"]["questions"],
            *gated_reading["views"]["1"]["tasks"],
        ]
    }
    assert gated_by_id["p2"]["gates"] == ["widget:choice"]
    end = {"kind": "task_status", "author": "agent", "item": "p2", "state": "done"}
    assert lists(model.reading(FRAMED, [comment, gating, end])) == (items, [], [])


@pytest.mark.parametrize("place", [{"datum": "clause-14"}, {"part": "row:14"}])
def test_a_comment_on_one_row_leaves_the_question_with_the_user(page_dir, place):
    """A widget asks one question about sixty clauses. Asking about one of them leaves
    the rest to answer, so the question stays on the user's list; asking about the
    whole widget hands it to the agent. A row's delivery never says it took the question."""
    declaration = _stateful_page_declaration(page_dir, "lf-contract")
    declaration["awaits"] = {"value": "first"}
    declaration["visual"] = {"prefixes": ["row:"]}
    declare_on_page(
        page_dir, lambda registry: registry.__setitem__("lf-contract", declaration)
    )
    (page_dir / "index.html").write_text(
        model.leaf_page(
            "Contract",
            '<lf-group id="reply" label="Which clauses stand?">'
            '<lf-contract id="contract">Clauses</lf-contract></lf-group>',
        )
    )
    stamp_version(page_dir)

    def comment(**anchor):
        asked = append_command(
            page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "What does this mean?",
                "anchor": {"element": "contract", **anchor},
            },
        )
        waiting = served_questions(page_state(page_dir)["browser"], page=True)["user"]
        [batch] = freeze_events(page_dir, [asked])["batches"]
        said = batch["events"][0].get("discussed", [])
        return [[question["id"] for question in listed] for listed in (waiting, said)]

    assert comment(**place) == [["widget:contract"], []]
    assert comment() == [[], ["widget:contract"]]
    assert comment(**place) == [[], []]


def test_todo_gates_releases_on_task_end():
    """Explicit `gates` on a standalone `task` keeps the named widget out of Questions
    until the task closes with any end state, while still allowing an early user answer
    (and returning to gated if undone while the task is open)."""
    own_task = {
        "kind": "task",
        "id": "t1",
        "author": "agent",
        "subject": {"kind": "page"},
        "title": "Audit first route",
        "state": "on_hold",
        "waiting_on": "subagent",
        "gates": ["widget:choice"],
    }
    assert lists(model.reading(FRAMED, [own_task])) == (
        ["widget:y-choice"],
        ["t1"],
        ["widget:choice"],
    )
    pick = {
        "kind": "action",
        "id": "a1",
        "author": "user",
        "widget": "choice",
        "verb": "choose",
        "detail": {"value": ["a"]},
        "answered": True,
    }
    early = model.reading(FRAMED, [own_task, pick])
    early_by_id = {
        item["id"]: item
        for item in [*early["views"]["1"]["questions"], *early["views"]["1"]["tasks"]]
    }
    assert early_by_id["widget:choice"]["state"] == "ended"
    assert early_by_id["widget:choice"]["next_actor"] is None
    assert early_by_id["t1"]["state"] != "ended"
    undo = {
        "kind": "undo",
        "id": "u1",
        "author": "user",
        "undoes": "a1",
        "answered": False,
    }
    assert lists(model.reading(FRAMED, [own_task, pick, undo])) == (
        ["widget:y-choice"],
        ["t1"],
        ["widget:choice"],
    )
    for outcome in ("done", "failed", "dropped"):
        end = {"kind": "task_status", "author": "agent", "item": "t1", "state": outcome}
        assert lists(model.reading(FRAMED, [own_task, end])) == (
            ["widget:choice", "widget:y-choice"],
            [],
            [],
        )


def test_a_reply_after_a_thread_question_is_the_agents_turn_until_the_agent_replies():
    """A widget an agent sent into a thread is the agent's turn once the user writes
    after it, and the user's again once the agent answers — unless an open `--task`
    explicitly names it in `gates`. A user turn the agent still owes from before the
    widget leaves the widget with the user."""
    asked = {
        "kind": "reply",
        "id": "question",
        "author": "agent",
        "parent": "t",
        "text": "Which route?\n\n" + OPTIONS.format(attrs="").replace('id="', 'id="t-'),
    }
    opened = {"kind": "comment", "id": "t", "author": "user", "text": "Help me pick."}
    later = {"kind": "reply", "id": "r", "author": "user", "parent": "t", "text": "C?"}
    answered = {
        "kind": "reply",
        "author": "agent",
        "parent": "t",
        "responds": "r",
        "text": "No C, sorry.",
    }
    document = page("settled")
    assert lists(model.reading(document, [opened, asked])) == (
        ["widget:t-choice"],
        ["t"],
        [],
    )
    assert lists(model.reading(document, [opened, asked, later])) == (
        [],
        ["r"],
        ["widget:t-choice"],
    )
    assert lists(model.reading(document, [opened, asked, later, answered])) == (
        ["widget:t-choice"],
        [],
        [],
    )
    tasked = {**answered, "id": "p", "task": {"title": "Follow up on C"}}
    assert lists(model.reading(document, [opened, asked, later, tasked])) == (
        ["widget:t-choice"],
        ["p"],
        [],
    )
    gating = {
        **answered,
        "id": "p2",
        "task": {"title": "Investigate C", "gates": ["widget:t-choice"]},
    }
    assert lists(model.reading(document, [opened, asked, later, gating])) == (
        [],
        ["p2"],
        ["widget:t-choice"],
    )
    end = {"kind": "task_status", "author": "agent", "item": "p2", "state": "done"}
    assert lists(model.reading(document, [opened, asked, later, gating, end])) == (
        ["widget:t-choice"],
        [],
        [],
    )


def test_settled_request_repicks_keep_the_new_user_gesture_as_provenance():
    state = model.reading(
        {1: page(), 2: page("settled")},
        [
            {
                "kind": "action",
                "widget": "choice",
                "verb": "choose",
                "detail": {"value": ["a"]},
                "answered": True,
            },
            {
                "kind": "action",
                "widget": "choice",
                "verb": "choose",
                "detail": {"value": ["b"]},
                "revision": 2,
                "answered": True,
            },
        ],
    )
    [item] = page_questions(state, 2)["all"]
    assert standing_model.answered(item)
    assert item["answer"]["value"] == ["b"]
    assert item["answer"]["event"]["id"] == "e2"


def test_repicking_a_withdrawn_request_records_provenance_without_reclosing_thread():
    registry = deepcopy(model.model_layer())
    registry["lf-options"]["attributes"]["properties"]["resolves"] = {"type": "string"}
    documents = {
        1: page('resolves="thread"'),
        2: page('settled resolves="thread"'),
    }
    events: list[dict] = [
        {"kind": "comment", "id": "thread", "text": "Which choice resolves this?"},
        {
            "kind": "action",
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["a"]},
            "answered": True,
        },
    ]
    closed = model.reading(documents, events, registry=registry)
    assert model.threads(closed)["thread"]["resolved"]
    events.extend(
        [
            {"kind": "reopen", "thread": "thread"},
            {
                "kind": "action",
                "widget": "choice",
                "verb": "choose",
                "detail": {"value": ["b"]},
                "revision": 2,
                "answered": True,
            },
        ]
    )
    reading = model.reading(documents, events, registry=registry)
    assert not model.threads(reading)["thread"]["resolved"]
    answer = page_questions(reading, 2)["all"][0]["answer"]
    assert answer["value"] == ["b"]
    assert answer["event"]["id"] == "e4"


def _element(content: list, id: str) -> dict | None:
    for node in content:
        if isinstance(node, str):
            continue
        if node["attrs"].get("id") == id:
            return node
        if found := _element(node["content"], id):
            return found
    return None


@pytest.mark.parametrize(
    "case",
    json.loads((Path(__file__).parents[1].joinpath("name_cases.json")).read_text()),
    ids=lambda case: case["id"],
)
def test_an_element_is_named_as_the_browser_names_it(case):
    """A question's prompt is its element's name, read off the document by the rule
    the browser's `addressableName` reads off the live page."""
    document = SourceDocument(model.leaf_page("Names", case["markup"]))
    node = _element(document.authoring.content, "it")
    assert node is not None
    assert element_name(node, case.get("registry", {})) == case["name"]


EXHIBITS = json.loads(
    Path(__file__).parents[1].joinpath("exhibit_cases.json").read_text()
)


@pytest.mark.parametrize("case", EXHIBITS["cases"], ids=lambda case: case["id"])
def test_a_widget_is_quoted_where_the_browser_fences_it(case):
    """A widget strictly inside an `exhibit` is a mention, read off the holder chain by
    the rule the browser's descriptors' `quoted` flag reads off the page."""
    document = SourceDocument(model.leaf_page("Exhibits", case["markup"]))
    assert {
        rec["attrs"]["id"]: structure_model.quoted_in(rec, EXHIBITS["registry"])
        for rec in document.lf_elements
    } == case["quoted"]


def signoff_registry():
    """A checklist the user decides one step at a time, whose module says the question
    is answered once every step holds a decision."""
    registry = deepcopy(model.model_layer())
    registry["lf-signoff"] = {
        "attributes": {"required": ["id"]},
        "content": "members",
        "verbs": {
            "decide": {
                "unit": "step",
                "detail": {
                    "type": "object",
                    "properties": {
                        "step": {"type": "string"},
                        "outcome": {"enum": ["signed", "returned"]},
                    },
                    "required": ["step", "outcome"],
                    "additionalProperties": False,
                },
            }
        },
        "awaits": {"value": "decide"},
    }
    registry["lf-signoff-step"] = {
        "attributes": {"required": ["id"]},
        "content": "markup",
        "owners": ["lf-signoff"],
    }
    return registry


def signoff(*steps: str, restated: tuple[str, ...] = ()) -> str:
    return model.leaf_page(
        "Release",
        '<lf-signoff id="release">'
        + "".join(
            f'<lf-signoff-step id="{step}"{" restated" if step in restated else ""}>'
            f"{step}</lf-signoff-step>"
            for step in steps
        )
        + "</lf-signoff>",
    )


def decided(step: str, answered: bool, outcome: str = "signed") -> dict:
    return {
        "kind": "action",
        "widget": "release",
        "verb": "decide",
        "detail": {"step": step, "outcome": outcome},
        "answered": answered,
    }


def test_the_widgets_word_on_each_gesture_answers_or_reopens_its_question():
    """The checklist says on each decision whether its question is answered, and the
    server reads that word rather than deciding again: the last step's decision
    answers it, undoing a decision reopens it as the undo says, and a version that
    restates a decided step asks again, since the decision it retracts carried the
    word and no gesture says otherwise."""
    registry = signoff_registry()
    two = signoff("notes", "rollback")

    def standing(documents, events, revision=1):
        [item] = page_questions(
            model.reading(documents, events, registry=registry), revision
        )["all"]
        return standing_model.answered(item)

    assert not standing(two, [decided("notes", False)])
    both = [decided("notes", False), decided("rollback", True)]
    assert standing(two, both)
    assert not standing(
        two, [*both, {"kind": "undo", "undoes": "e2", "answered": False}]
    )
    # An undo that leaves an answer standing says so, and keeps it answered.
    third = [*both, decided("notes", True, "returned")]
    assert standing(two, [*third, {"kind": "undo", "undoes": "e3", "answered": True}])
    restated = {1: two, 2: signoff("notes", "rollback", restated=("rollback",))}
    stamp = {
        "kind": "version",
        "author": "agent",
        "version": 1,
        "revision": 2,
        "text": "Rewrote the rollback step.",
        "restated": ["rollback"],
    }
    assert not standing(restated, [*both, stamp], 2)


def test_restating_a_step_decided_before_the_last_asks_again():
    """The newest gesture's word said the checklist was answered, but a version that
    restates a step decided earlier withdraws that step's decision, so the checklist
    asks again until a later gesture says otherwise. Which member the restatement
    names doesn't matter, only that it withdrew one of the widget's decisions."""
    registry = signoff_registry()
    both = [decided("rollback", False), decided("notes", True)]
    restated = {
        1: signoff("notes", "rollback"),
        2: signoff("notes", "rollback", restated=("rollback",)),
    }
    stamp = {
        "kind": "version",
        "author": "agent",
        "version": 1,
        "revision": 2,
        "text": "Rewrote the rollback step.",
        "restated": ["rollback"],
    }

    def standing(events):
        [item] = page_questions(model.reading(restated, events, registry=registry), 2)[
            "all"
        ]
        return standing_model.answered(item)

    assert standing(both)
    assert not standing([*both, stamp])
    assert standing([*both, stamp, {**decided("rollback", True), "revision": 2}])


def test_a_view_of_an_earlier_version_reads_no_later_restatement():
    """A note a later version wrote retracts nothing a view of an earlier one holds,
    as the fold reads it: picks on revisions 1 and 2 and a revision-3 note restating
    the group leave revision 1's view answered, and revision 3's asking again."""
    restated = model.leaf_page(
        "Questions",
        '<lf-options id="choice" restated><lf-option id="a">A</lf-option>'
        '<lf-option id="b">B</lf-option></lf-options>',
    )

    def pick(value, revision):
        return {
            "kind": "action",
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": [value]},
            "revision": revision,
            "answered": True,
        }

    def note(version, revision, **restating):
        return {
            "kind": "version",
            "author": "agent",
            "version": version,
            "revision": revision,
            "text": "A version.",
            **restating,
        }

    events = [
        pick("a", 1),
        note(1, 2),
        pick("b", 2),
        note(2, 3, restated=["choice"]),
    ]
    documents = {1: page(), 2: page(), 3: restated}
    for revision, answered in ((1, True), (3, False)):
        [item] = page_questions(
            model.reading(documents, events, view_revision=revision), revision
        )["all"]
        assert standing_model.answered(item) is answered, revision


def test_markup_alone_answers_no_question():
    """A pick the version writes into the markup, with no gesture to carry the
    widget's word, leaves the question asking."""
    [item] = page_questions(
        model.reading(
            model.leaf_page(
                "Questions",
                '<lf-options id="choice"><lf-option id="a" selected>A</lf-option>'
                '<lf-option id="b">B</lf-option></lf-options>',
            )
        )
    )["all"]
    assert not standing_model.answered(item)
    assert item["next_actor"] == "user"


@pytest.mark.parametrize(
    ("markup", "asks"),
    [
        ("<form><button>Send</button></form>", True),
        ("<form id=f></form><input type=submit form=f>", True),
        ('<form method="dialog"><button formmethod="post">Send</button></form>', True),
        (
            "<form><button type=button>Try</button><button type=reset>R</button></form>",
            False,
        ),
        ('<form method="dialog"><button>Close</button></form>', False),
        (
            '<form><button commandfor="d" command="show-modal">More</button></form>',
            False,
        ),
        ("<button>No form</button>", False),
        # What a quotation or a playground inside this one sends is not this one's.
        ("<lf-sample id=s><form><button>Send</button></form></lf-sample>", False),
        (
            "<form></form><lf-playground id=in><form><button>S</button></form></lf-playground>",
            False,
        ),
        (
            "<form id=f></form><lf-playground id=in><button form=f>S</button></lf-playground>",
            False,
        ),
        ("<template><form><button>Send</button></form></template>", False),
    ],
)
def test_a_widget_that_submits_asks_while_its_own_form_can_be_sent(markup, asks):
    """A button outside the widget counts for nothing either: the widget couldn't hear it
    in its own markup."""
    registry = {
        "lf-playground": {"awaits": {"value": "choose", "submits": True}},
        "lf-sample": {"exhibit": True},
    }
    document = SourceDocument(
        f"<button form=f>Outside</button><lf-playground id=p>{markup}</lf-playground>"
    )
    asked = question_sources.asking_ids(
        question_sources.question_sources(document, registry), registry
    )
    assert ("p" in asked) is asks


@pytest.mark.parametrize(("attrs", "asks"), [("", True), (" settled", False)])
def test_settled_ends_a_forms_question(attrs, asks):
    """As it does an `lf-options`', where the user answered in chat."""
    registry = json.loads(
        (schema_model.BUNDLED_PACKAGES / "playground/registry.json").read_text()
    )
    document = SourceDocument(
        f"<lf-playground id=p{attrs}><form><button>Send</button></form></lf-playground>"
    )
    asked = question_sources.asking_ids(
        question_sources.question_sources(document, registry), registry
    )
    assert ("p" in asked) is asks


def test_a_choice_with_no_name_is_asked_in_its_messages_words(page_dir):
    """The agent asks in words above a set of options, and reads back in page state
    what it asked."""
    stamp_version(page_dir)
    text = (
        'Which fig do you mean?\n\n<lf-options id="fig">'
        '<lf-option id="left" label="Left">Left</lf-option>'
        '<lf-option id="right" label="Right">Right</lf-option></lf-options>'
    )
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "agent", "revision": 1, "text": text}
    )
    [question] = [
        each for each in state_json(page_dir)["questions"] if each["thread"] is not None
    ]
    assert question["prompt"] == {"text": text, "target": "fig"}
