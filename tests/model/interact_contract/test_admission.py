"""What the event door admits: picks, the user's own words and moves on stated pages,
undos, reactions, authorship and recorded dependencies."""

import json
import threading
from copy import deepcopy

import model_folds as model
import pytest
from interact_support import (
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
    ModelPage,
    append_carried_log_record,
    append_command,
    comment,
    element_declaration,
    fetch,
    lock_contention,
    model_layer,
    queue_board_registry,
    refused_on,
    served_state_error,
    stamp_version,
    stamped,
    wait_for,
    with_modules,
)

from leaf.agents import thread as thread_model
from leaf.base import schema as schema_model
from leaf.base.findings import Finding
from leaf.log import event_log as events_model
from leaf.log import events as event_folds_model
from leaf.log.projection import page_reading, retirement_outcomes
from leaf.records import event_contracts as event_contracts_model
from leaf.records.markup_checks.instances import widget_errors
from leaf.source import passages as passages_model
from leaf.source import structure as structure_model
from leaf.source.registry.layer import stamp_composition
from leaf.source.registry.validation import validate_registry

# One question quoted back and the same question live. The pair is what makes the
# exhibit refusal below the exhibit's doing: the two groups are the same markup
# under different holders.
STATED_KIT = """<!doctype html>
<html lang="en">
<head>
<title>Kit</title>
</head>
<body>
<main>
<lf-sample id="last-year" label="the kit we took last year">
  <lf-options id="quoted-pick">
    <lf-option id="quoted-paper" label="Paper maps"><strong>Paper maps</strong> Nothing to charge.</lf-option>
    <lf-option id="quoted-gps" label="Dedicated GPS"><strong>Dedicated GPS</strong> Offline maps.</lf-option>
  </lf-options>
</lf-sample>
<lf-group id="kit-decision" label="Which navigation kit this year?">
  <h2 id="kit-decision-h">Which navigation kit this year?</h2>
  <lf-options id="live-pick">
    <lf-option id="live-paper" label="Paper maps"><strong>Paper maps</strong> Nothing to charge.</lf-option>
    <lf-option id="live-gps" label="Dedicated GPS"><strong>Dedicated GPS</strong> Offline maps.</lf-option>
  </lf-options>
</lf-group>
</main>
</body>
</html>
"""


STATED_LOG = [
    {
        "kind": "comment",
        "id": "c1",
        "seq": 1,
        "ts": "2026-09-19T12:00:00+00:00",
        "author": "user",
        "revision": 1,
        "text": "Which one did we take?",
    }
]


STATED_PICK = {"kind": "action", "author": "user", "revision": 1, "verb": "choose"}


@pytest.mark.parametrize("unit", ["row", "widget"])
def test_an_outcome_field_does_not_make_a_domain_action_a_decision(unit):
    registry = deepcopy(model_layer())
    entry = element_declaration("lf-review", upgrade=True)
    entry["attributes"]["properties"]["restated"] = {"type": "boolean"}
    entry["verbs"] = {
        "review": {
            "unit": unit,
            "detail": {
                "type": "object",
                "properties": {
                    "row": {"type": "string"},
                    "outcome": {"enum": ["pass", "fail"]},
                },
                "required": ["row", "outcome"],
                "additionalProperties": False,
            },
        }
    }
    with_modules(registry, "lf-review")["lf-review"] = entry
    validate_registry(registry, "review package")
    stamp_composition(registry)
    assert "lf-review" not in registry["$decisions"]
    page = ModelPage('<lf-review id="review"></lf-review>', registry=registry)
    action = event_contracts_model.admitted_event(
        page,
        [],
        {
            **STATED_PICK,
            "id": "e1",
            "seq": 1,
            "widget": "review",
            "verb": "review",
            "detail": {"row": "test-row", "outcome": "pass"},
        },
    )
    reading = page_reading(page.reading(1, registry), [action], 1)
    assert list(reading.projection.actions) == [
        ("review", "test-row" if unit == "row" else "review", "review")
    ]
    assert retirement_outcomes(reading.projection.actions) == {}
    assert action["meaning"]["state"]["decides"] is False

    # Reusing the verb as a whole-widget decision does not reinterpret that answer.
    entry["verbs"]["review"] |= {"unit": "widget", "decides": True}
    validate_registry(registry, "revised review package")
    assert page_reading(page.reading(1, registry), [action], 1).projection.actions == {}


def test_an_ordinary_outcome_answers_its_condition_without_withdrawing_a_proposal():
    """A verb beside the deciding one answers where the widget says its outcome
    answers, here a rejection, and closes the widget's thread as an answer does."""
    registry = deepcopy(model_layer())
    entry = registry["lf-suggestion"]
    entry["verbs"]["review"] = {
        key: value
        for key, value in entry["verbs"]["decide"].items()
        if key not in {"decides", "withdraws"}
    }
    validate_registry(registry, "review package")
    stamp_composition(registry)
    source = (
        '<lf-suggestion id="proposal" resolves="e1">'
        '<lf-new><p id="new">Proposed work.</p></lf-new></lf-suggestion>'
    )
    commands: list[dict] = [{"kind": "comment", "text": "Review it."}]
    for outcome, answers in (("accept", False), ("reject", True)):
        commands.append(
            {
                **STATED_PICK,
                "widget": "proposal",
                "verb": "review",
                "detail": {"outcome": outcome},
                "answered": answers,
            }
        )
        state = model.served_reading(source, commands, registry=registry)
        meaning = state["events"][-1]["meaning"]
        assert ("answer" in meaning) is answers
        if answers:
            assert meaning["answer"] == "e1"


@pytest.fixture
def instance_input_registry():
    """A generic custom payload with instance-selected, self-contained schemas."""
    registry = deepcopy(model_layer())
    entry = element_declaration("lf-input-box", upgrade=True)
    entry["attributes"]["properties"]["restated"] = {"type": "boolean"}
    entry["attributes"]["properties"]["shape"] = {"type": "string"}
    entry["verbs"] = {
        "submit": {
            "unit": "widget",
            "contract": {"field": "payload", "attribute": "shape"},
            "detail": {
                "type": "object",
                "properties": {"payload": {"type": "object"}},
                "required": ["payload"],
                "additionalProperties": False,
            },
        }
    }
    with_modules(registry, "lf-input-box")["lf-input-box"] = entry
    for name, maximum in (("small", 2), ("large", 9)):
        registry["$data"]["contracts"][name] = {
            "description": f"A count no larger than {maximum}.",
            "schema": {
                "$defs": {"count": {"type": "integer", "maximum": maximum}},
                "type": "object",
                "properties": {"count": {"$ref": "#/$defs/count"}},
                "required": ["count"],
                "additionalProperties": False,
            },
        }
    validate_registry(registry, "input package")
    stamp_composition(registry)
    return registry


def test_instance_contracts_validate_complete_values_at_admission(
    instance_input_registry,
):
    registry = instance_input_registry
    page = ModelPage(
        '<lf-input-box id="small" shape="small"></lf-input-box>'
        '<lf-input-box id="large" shape="large"></lf-input-box>'
        '<lf-input-box id="open"></lf-input-box>',
        registry=registry,
    )

    def submit(widget, payload):
        return event_contracts_model.admitted_event(
            page,
            [],
            {
                **STATED_PICK,
                "widget": widget,
                "verb": "submit",
                "detail": {"payload": payload},
            },
        )

    assert submit("small", {"count": 2})["detail"] == {"payload": {"count": 2}}
    assert submit("large", {"count": 7})["detail"] == {"payload": {"count": 7}}
    assert submit("open", {"unconstrained": True})["detail"]["payload"]["unconstrained"]
    for payload, field in (
        ({"count": 7}, "/payload/count"),
        ({"count": "two"}, "/payload/count"),
        ({}, "/payload"),
        ({"count": 2, "extra": True}, "/payload"),
    ):
        with pytest.raises(events_model.EventRefused) as refused:
            submit("small", payload)
        finding = refused_on(refused.value)
        assert (finding.code, finding.values["field"]) == ("invalid-detail", field)

    unknown = structure_model.SourceDocument(
        '<lf-input-box id="unknown" shape="missing"></lf-input-box>'
    )
    [finding] = widget_errors(unknown.lf_elements, registry)
    assert finding.code == "instance-contract"
    assert finding.values["contract"] == "missing"


def test_instance_contracts_read_the_sending_revision_and_recheck_changed_domains(
    instance_input_registry,
):
    registry = instance_input_registry
    large = '<lf-input-box id="input" shape="large"></lf-input-box>'
    small = large.replace('shape="large"', 'shape="small"')
    page = ModelPage(large, small, large, registry=registry)
    action = event_contracts_model.admitted_event(
        page,
        [],
        {
            **STATED_PICK,
            "id": "e1",
            "seq": 1,
            "widget": "input",
            "verb": "submit",
            "detail": {"payload": {"count": 7}},
        },
    )
    for revision, remains in ((1, True), (2, False), (3, True)):
        reading = page_reading(page.reading(revision, registry), [action], revision)
        assert bool(reading.projection.actions) is remains
    command = {
        key: value
        for key, value in action.items()
        if key not in {"meaning", "facts", "attention"}
    }
    with pytest.raises(events_model.EventRefused) as refused:
        event_contracts_model.admitted_event(page, [], {**command, "revision": 2})
    assert refused_on(refused.value).code == "invalid-detail"


def test_instance_contracts_follow_the_widget_in_thread_markup(
    instance_input_registry,
):
    commands: list[dict] = [
        {"kind": "comment", "text": "Choose a count."},
        {
            "kind": "reply",
            "author": "agent",
            "parent": "e1",
            "text": 'Choose here:\n\n<lf-input-box id="thread-input" shape="large"></lf-input-box>',
            "revision": 1,
        },
        {
            "kind": "action",
            "widget": "thread-input",
            "verb": "submit",
            "detail": {"payload": {"count": 7}},
        },
    ]
    state = model.served_reading(
        "<p>Page</p>", commands, registry=instance_input_registry
    )
    action = state["events"][-1]
    assert action["meaning"]["scope"] == "thread"
    assert action["detail"] == {"payload": {"count": 7}}
    commands[-1]["detail"]["payload"]["count"] = 10
    with pytest.raises(events_model.EventRefused) as refused:
        model.served_reading("<p>Page</p>", commands, registry=instance_input_registry)
    assert refused_on(refused.value).code == "invalid-detail"


# A queue with two cards: only the final move answers its question.
STATED_QUEUE = """<!doctype html>
<html lang="en">
<head>
<title>Triage</title>
</head>
<body>
<main>
<section id="triage-decision">
  <h2>Which follow-ups should we keep?</h2>
  <lf-board id="triage">
    <lf-column id="queue" label="Queued">
      <lf-card id="card-a" label="Rolling expiry"><strong>Rolling expiry</strong></lf-card>
      <lf-card id="card-b" label="Bounded fallback"><strong>Bounded fallback</strong></lf-card>
    </lf-column>
    <lf-column id="keep" label="Kept"></lf-column>
  </lf-board>
</section>
</main>
</body>
</html>
"""


STATED_MOVE = {
    "kind": "action",
    "author": "user",
    "revision": 1,
    "widget": "triage",
    "verb": "move",
}


def test_a_pick_names_only_options_its_group_holds():
    """A `choose` names authored options, and the user's own words beside them name none:
    a pick of an id the group doesn't hold is refused, or it would answer the question
    with an option nobody can see."""
    page = ModelPage(STATED_KIT)
    pick = {**STATED_PICK, "widget": "live-pick", "answered": True}

    def admit(detail):
        return event_contracts_model.admitted_event(
            page, STATED_LOG, {**pick, "detail": detail}
        )

    with pytest.raises(events_model.EventRefused) as refused:
        admit({"value": ["live-mine"], "words": ["My own way"]})
    strangers = refused_on(refused.value)
    assert (strangers.code, strangers.values["strangers"]) == (
        "unknown-members",
        ["live-mine"],
    )
    own = {"value": [], "words": ["My own way", "live-gps"]}
    admitted = admit(own)
    assert admitted["detail"] == own
    assert admitted["meaning"]["depends"] == ["live-pick"]
    for words in ("My own way", [""], ["Twice", "Twice"]):
        with pytest.raises(events_model.EventRefused):
            admit({"value": [], "words": words})


def test_history_keeps_a_pick_as_made():
    """The served history words a pick from the document it was made in.

    A later version that removes the question leaves the row naming the option the
    user picked, by its label rather than its words, and a withdrawn pick stays a row
    marked undone.
    """
    question = model.leaf_page(
        "Route",
        """<h1>Route</h1>
<lf-options id="route">
  <lf-option id="fast" label="Fast path"><strong>Fast path</strong> Ships on Friday.</lf-option>
  <lf-option id="slow">Slow path</lf-option>
</lf-options>
<lf-activity id="feed"></lf-activity>""",
    )
    retired = model.leaf_page(
        "Route", '<h1>Route</h1><lf-activity id="feed"></lf-activity>'
    )
    pick = {"kind": "action", "widget": "route", "verb": "choose", "answered": True}
    events = (
        {**pick, "detail": {"value": ["fast"]}},
        {**pick, "detail": {"value": ["slow"]}},
        # The first pick still stands, so the question stays answered.
        {"kind": "undo", "undoes": "e2", "answered": True},
    )

    history = model.reading({1: question, 2: retired}, events)["history"]
    for row in history:
        assert served_state_error(row, "HistoryRow") is None
    assert [(row["id"], row["action"], row["withdrawn"]) for row in history] == [
        ("e2", {"form": "choice", "chosen": ["Slow path"]}, True),
        ("e1", {"form": "choice", "chosen": ["Fast path"]}, False),
    ]


def test_words_set_on_a_widget_a_revision_left_out_are_refused():
    """Nothing on the live page could show the words, so the refusal gives them back to
    the user. Another act on what the revision left out stands in the log as before
    (`test_history_keeps_a_pick_as_made`)."""
    draft = '<lf-draft id="note"><pre>Two on deck.</pre></lf-draft>'
    whole = model.leaf_page("Crew", f"<h1>Crew</h1>{draft}")
    without = model.leaf_page("Crew", "<h1>Crew</h1>")
    save = {
        "kind": "action",
        "widget": "note",
        "verb": "edit",
        "detail": {"value": "Four on deck."},
        "answered": True,
    }
    model.reading({1: whole}, (save,))
    with pytest.raises(events_model.EventRefused) as refused:
        model.reading({1: whole, 2: without}, (save,))
    assert [each.code for each in refused.value.findings] == ["left-out-widget"]


def test_an_answer_in_the_users_own_words_reads_as_them_everywhere():
    """What the user typed stands beside their picks in history, on the undo offer and in
    the question's answer, and a Done says the words the pick it confirms held, whatever a
    later pick changes."""
    question = model.leaf_page(
        "Route",
        """<h1>Route</h1>
<lf-group id="q" label="Which routes?"><lf-options id="route" multiple>
  <lf-option id="fast" label="Fast path"><strong>Fast path</strong> Ships on Friday.</lf-option>
</lf-options></lf-group>
<lf-activity id="feed"></lf-activity>""",
    )
    pick = {"kind": "action", "widget": "route", "verb": "choose", "answered": False}
    words = ["**Ask** Ana first", "fast"]
    state = model.reading(
        question,
        (
            {**pick, "detail": {"value": ["fast"], "words": words}},
            {**pick, "verb": "answer", "detail": {}, "answered": True},
            {**pick, "detail": {"value": ["fast"]}, "answered": True},
        ),
    )
    chosen = ["Fast path", *words]
    for row in state["history"]:
        assert served_state_error(row, "HistoryRow") is None
    assert [row["action"] for row in state["history"]] == [
        {"form": "choice", "chosen": ["Fast path"]},
        {"form": "answer", "chosen": chosen},
        {"form": "choice", "chosen": chosen},
    ]


def test_history_and_undo_say_the_value_a_user_set():
    """A gesture on a value record says the value the user set, in history and in
    the undo offer. The page states no words for a value, so a pick from a
    library's select reads as its option's `value`, not the words the option shows."""
    registry = deepcopy(model_layer())
    value = {"unit": "widget", "record": {"kind": "value", "attr": "value"}}
    for tag, verb in (("lf-select", "choose"), ("lf-level", "set")):
        registry[tag] = {
            "attributes": {
                "properties": {"value": {"type": "string"}},
                "required": ["id"],
            },
            "verbs": {verb: value},
        }
    page = model.leaf_page(
        "Plan",
        """<lf-select id="plan"><demo-select>
  <demo-option value="starter">Starter</demo-option><demo-option value="team">Team</demo-option>
</demo-select></lf-select>
<lf-level id="detail" value="3"></lf-level>
<lf-activity id="feed"></lf-activity>""",
    )
    events = (
        {
            "kind": "action",
            "widget": "plan",
            "verb": "choose",
            "detail": {"value": "team"},
        },
        {
            "kind": "action",
            "widget": "detail",
            "verb": "set",
            "detail": {"value": "7"},
        },
    )

    reading = model.reading(page, events, registry=registry)
    for row in reading["history"]:
        assert served_state_error(row, "HistoryRow") is None
    assert [(row["id"], row["action"]) for row in reading["history"]] == [
        ("e2", {"form": "set", "value": "7"}),
        ("e1", {"form": "set", "value": "team"}),
    ]
    [view] = reading["views"].values()
    assert view["undo"][0]["action"] == {"form": "set", "value": "7"}


def test_history_and_undo_say_what_done_answered_with():
    """Done names no option of its own, so history and the undo offer word it by the
    pick it answered with, as that pick's own document names the options."""
    page = model.leaf_page(
        "Route",
        """<lf-options id="route" multiple>
  <lf-option id="fast" label="Fast path"><strong>Fast path</strong> Ships on Friday.</lf-option>
  <lf-option id="slow">Slow path</lf-option>
</lf-options>
<lf-activity id="feed"></lf-activity>""",
    )
    events = (
        {
            "kind": "action",
            "widget": "route",
            "verb": "choose",
            "detail": {"value": ["fast", "slow"]},
            "answered": False,
        },
        {
            "kind": "action",
            "widget": "route",
            "verb": "answer",
            "detail": {},
            "answered": True,
        },
    )

    reading = model.reading(page, events)
    answered = {"form": "answer", "chosen": ["Fast path", "Slow path"]}
    for row in reading["history"]:
        assert served_state_error(row, "HistoryRow") is None
    assert reading["history"][0]["action"] == answered
    [view] = reading["views"].values()
    assert view["undo"][0]["action"] == answered


def test_a_widget_that_asks_says_on_each_gesture_whether_it_is_answered():
    """A gesture of a widget that asks without its word would answer nothing however
    the user acted, so the door refuses an act or an undo of it that leaves the word
    out, whoever wrote it."""
    page = ModelPage(STATED_KIT)
    pick = {**STATED_PICK, "widget": "live-pick", "detail": {"value": ["live-gps"]}}

    def refusal(log, event):
        with pytest.raises(events_model.EventRefused) as refused:
            event_contracts_model.admitted_event(page, log, event)
        return refused_on(refused.value)

    assert refusal(STATED_LOG, dict(pick)).code == "answered-missing"
    picked = event_contracts_model.admitted_event(
        page, STATED_LOG, {**pick, "answered": True}
    )
    log = [*STATED_LOG, {**picked, "id": "p1", "ts": "2026-09-19T12:01:00+00:00"}]
    undo = {"kind": "undo", "author": "user", "undoes": "p1"}
    assert refusal(log, undo).code == "answered-missing"
    assert event_contracts_model.admitted_event(page, log, {**undo, "answered": False})


@pytest.mark.parametrize(
    ("source", "sent", "told"),
    [
        ({"updated": "2026-09-19T12:02:00+00:00", "value": []}, True, True),
        ({"updated": "2026-09-19T12:00:00+00:00", "value": []}, True, False),
        ({"updated": "2026-09-19T12:02:00+00:00", "error": "gone"}, True, False),
        ({"updated": "2026-09-19T12:02:00+00:00", "value": []}, False, False),
        (None, True, False),
    ],
)
def test_an_undo_tells_the_agent_once_the_widgets_data_was_written(source, sent, told):
    """Data written since the action may hold what it said, which only the agent can
    take back. Data written before it, a source in error and work never sent leave the
    undo as quiet as the action was."""
    lessons = {
        "description": "Lessons that move.",
        "attributes": {
            "properties": {"source": {"type": "string"}},
            "required": ["id", "source"],
        },
        "content": "empty",
        "inputs": {"days": {"contract": "days", "source": "source"}},
        "verbs": {
            "move": {
                "unit": "lesson",
                "unsent": not sent,
                "detail": {
                    "properties": {"lesson": {"type": "string"}},
                    "required": ["lesson"],
                },
            }
        },
    }
    registry = {**model_layer(), "lf-lessons": lessons}
    page = ModelPage(
        '<lf-lessons id="lessons" source="days"></lf-lessons>',
        registry=registry,
        data={"sources": {"days": source}} if source else None,
    )
    move = event_contracts_model.admitted_event(
        page,
        [],
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "lessons",
            "verb": "move",
            "detail": {"lesson": "1"},
        },
    )
    assert move["attention"] is False
    log = [{**move, "ts": "2026-09-19T12:01:00+00:00", "seq": 1}]
    undo = {"kind": "undo", "author": "user", "undoes": move["id"]}
    assert event_contracts_model.admitted_event(page, log, undo)["attention"] is told


def test_a_widget_that_asks_nothing_says_nothing_of_an_answer():
    """`answered` is the word of a widget that asks, so the door refuses it on a
    gesture of one that doesn't, an act or an undo of one alike."""
    page = ModelPage(STATED_QUEUE)
    move = {**STATED_MOVE, "detail": {"unit": "card-a", "value": "keep", "rank": "0i"}}

    def refusal(log, event):
        with pytest.raises(events_model.EventRefused) as refused:
            event_contracts_model.admitted_event(page, log, event)
        return refused_on(refused.value)

    assert refusal([], {**move, "answered": True}).code == "answered-unasked"
    moved = event_contracts_model.admitted_event(page, [], dict(move))
    log = [{**moved, "id": "s1", "ts": "2026-09-19T12:01:00+00:00", "seq": 1}]
    undo = {"kind": "undo", "author": "user", "undoes": "s1", "answered": False}
    assert refusal(log, undo).code == "answered-unasked"


def test_the_move_that_empties_the_queue_answers_its_question():
    """The move the queue says empties it answers the whole queue's question, and
    a move it says leaves cards queued answers nothing.

    A crafted unknown unit must never count as completing the queue.
    """
    page = ModelPage(STATED_QUEUE, registry=queue_board_registry(model_layer()))

    def admit(log, event):
        return event_contracts_model.admitted_event(page, log, dict(event))

    first = admit(
        [],
        {
            **STATED_MOVE,
            "detail": {"unit": "card-a", "value": "keep", "rank": "0i"},
            "answered": False,
        },
    )
    assert first["meaning"]["unit"] == "card-a"
    assert "answer" not in first["meaning"]
    log = [{**first, "id": "s1", "ts": "2026-09-19T12:01:00+00:00", "seq": 1}]
    last = admit(
        log,
        {
            **STATED_MOVE,
            "detail": {"unit": "card-b", "value": "keep", "rank": "0r"},
            "answered": True,
        },
    )
    assert last["meaning"]["answer"] is None

    with pytest.raises(events_model.EventRefused) as refused:
        admit(
            log,
            {
                **STATED_MOVE,
                "detail": {"unit": "not-a-card", "value": "keep", "rank": "0r"},
                "answered": True,
            },
        )
    unknown = refused_on(refused.value)
    assert (unknown.code, unknown.values["unit"]) == ("foreign-unit", "not-a-card")


def test_admission_decides_from_the_markup_and_the_current_log_alone():
    """The door reads a page through `PageView` and reaches past it for nothing.

    What makes an event admissible is the authored document it names, the
    vocabulary that document captured, and the current log in front of it. So a
    page whose revisions are stated rather than stored reaches the same verdicts,
    and a test of one rule can be the markup that rule is about — which is what
    `ModelPage` is. Each verdict below comes from a different gate, so a gate
    that went back to opening a file of its own fails here.
    """
    captured = deepcopy(model_layer())
    # Ownership belongs to the running transport, not the captured vocabulary.
    del captured["$events"]["ownership"]
    page = ModelPage(STATED_KIT, registry=captured)

    def admit(event):
        return event_contracts_model.admitted_event(page, STATED_LOG, dict(event))

    def refusal(event):
        with pytest.raises(events_model.EventRefused) as refused:
            admit(event)
        return refused_on(refused.value)

    choose_live = {
        **STATED_PICK,
        "widget": "live-pick",
        "detail": {"value": ["live-gps"]},
        "answered": True,
    }
    assert admit(choose_live)["meaning"]["unit"] == "live-pick"
    assert refusal({**choose_live, "revision": 2}).values["revisions"] == [1]
    quoted = {
        **STATED_PICK,
        "widget": "quoted-pick",
        "detail": {"value": ["quoted-gps"]},
        "answered": True,
    }
    assert refusal(quoted).code == "quoted-widget"
    answer = {"kind": "reply", "author": "agent", "revision": 1, "text": "The GPS."}
    assert refusal({**answer, "parent": "c9"}) == Finding(
        "unknown-parent", values={"kind": "reply", "parent": "c9"}
    )
    assert admit({**answer, "parent": "c1"})["parent"] == "c1"


def test_server_withdraws_only_an_event_in_force_of_the_users_own(server, page_dir):
    """`undoes` is checked completely where it enters, so nothing downstream asks a
    second time whether it points at something real. What an undo may name is one
    unwithdrawn event of the user's own: an agent's `leaf thread resolve` is not
    theirs to withdraw, an undo is not itself undoable (that would be a redo), and
    one event cannot be withdrawn twice."""
    stamp_version(page_dir)
    posted = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps({"kind": "comment", "revision": 1, "text": "hi"}).encode(),
        )[1]
    )["event"]
    resolved = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps({"kind": "resolve", "thread": posted["id"]}).encode(),
        )[1]
    )["event"]
    agent_closed = append_carried_log_record(
        page_dir, {"kind": "resolve", "author": "agent", "thread": posted["id"]}
    )

    for bad, says in [
        ({"kind": "undo", "undoes": "nope"}, "unknown"),
        # The user's own events only.
        (
            {"kind": "undo", "undoes": agent_closed["id"]},
            "not the user's own event",
        ),
        # The one field it carries, and the door refuses it in any other shape.
        ({"kind": "undo"}, "'undoes' is a required property"),
        (
            {"kind": "undo", "undoes": resolved["id"], "widget": "x"},
            "widget",
        ),
    ]:
        status, body = fetch(f"{server}/api/event", data=json.dumps(bad).encode())
        assert status == 400, bad
        answer = json.loads(body)
        assert answer["ok"] is False and answer["final"] is True, bad
        assert says in answer["error"], body

    undone = {"kind": "undo", "undoes": resolved["id"]}
    status, body = fetch(f"{server}/api/event", data=json.dumps(undone).encode())
    assert status == 200, body
    took_back = json.loads(body)["event"]

    # Once, and never the undo itself: repeated presses walk back through the
    # user's history rather than toggling the last gesture on and off.
    status, body = fetch(f"{server}/api/event", data=json.dumps(undone).encode())
    refusal = json.loads(body)
    assert status == 400 and refused_on(refusal).code == "withdrawn-event"
    # The user reads what happened, not the event's id.
    assert refusal["error"] == "This has already been undone"
    assert took_back in refusal["state"]["events"]
    assert refusal["state"]["browser"]["basis"]["through_seq"] >= took_back["seq"]
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps({"kind": "undo", "undoes": took_back["id"]}).encode(),
    )
    unundoable = refused_on(body)
    assert status == 400 and (unundoable.code, unundoable.values["target"]) == (
        "unundoable",
        "undo",
    )


def test_two_concurrent_undos_cannot_both_take_back_one_gesture(
    server, page_dir, monkeypatch
):
    """Mutable validation and append are one log transaction. Two request threads
    may arrive together, but the second must read the first withdrawal before it can
    validate its own; otherwise both can truthfully validate against a state neither
    is allowed to append beside the other."""
    stamp_version(page_dir)
    comment = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps(
                {"kind": "comment", "revision": 1, "text": "close this"}
            ).encode(),
        )[1]
    )["event"]
    target = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps({"kind": "resolve", "thread": comment["id"]}).encode(),
        )[1]
    )["event"]

    # The old handler validated outside the append transaction. Hold its first
    # validation until the second request states where it is: on that shape both
    # requests read the same current target, so the second validates too, while
    # the transactional handler keeps the second waiting on the log the first holds
    # until the first append is visible.
    real_undo_error = event_contracts_model.undo_error
    validation_lock = threading.Lock()
    second_validation = threading.Event()
    second_held = lock_contention(
        monkeypatch, page_dir, page_dir / schema_model.EVENTS_FILE
    )
    validation_calls = 0

    def expose_validation_gap(event, events):
        nonlocal validation_calls
        error = real_undo_error(event, events)
        with validation_lock:
            validation_calls += 1
            call = validation_calls
        if call == 1:
            wait_for(
                lambda: second_validation.is_set() or second_held.is_set(),
                bool,
                failure="the second undo neither validated nor waited on the log",
            )
        else:
            second_validation.set()
        return error

    monkeypatch.setattr(event_contracts_model, "undo_error", expose_validation_gap)
    start = threading.Barrier(3)
    results = []

    def withdraw(attempt):
        start.wait(timeout=STATED_TIMEOUT)
        results.append(
            fetch(
                f"{server}/api/event",
                data=json.dumps(
                    {
                        "kind": "undo",
                        "undoes": target["id"],
                        "attempt": attempt,
                    }
                ).encode(),
            )
        )

    threads = [
        threading.Thread(target=withdraw, args=(f"concurrent-undo-{at}",))
        for at in range(2)
    ]
    for thread in threads:
        thread.start()
    start.wait(timeout=STATED_TIMEOUT)
    for thread in threads:
        thread.join(timeout=STATED_TIMEOUT)

    assert not any(thread.is_alive() for thread in threads), "an undo never returned"
    assert validation_calls == 2
    assert {status for status, _ in results} == {200, 400}
    refusal = next(json.loads(body) for status, body in results if status == 400)
    assert refusal["final"] is True
    assert refused_on(refusal).code == "withdrawn-event"
    undos = [
        event
        for event in events_model.read_events(page_dir)
        if event.get("undoes") == target["id"]
    ]
    assert len(undos) == 1


def test_an_empty_agent_name_uses_the_harness_default(
    page_dir, sessionless, monkeypatch
):
    stamped(page_dir)
    monkeypatch.setenv("LEAF_SESSION_ID", "worker-1")
    monkeypatch.setenv("LEAF_AGENT", "")

    result = comment(page_dir, "--text", "Which worker said this?")

    assert result.exit_code == 0, result.output
    event = events_model.read_events(page_dir)[-1]
    assert (event["agent"], event["session"]) == ("Codex", "worker-1")


@pytest.mark.parametrize("author", ["user", "agent"])
def test_the_door_takes_any_one_emoji_from_either_side(page_dir, author):
    """Admission holds `emoji` to the form of one emoji, the record schema's pattern
    read as the ECMAScript it is written in (`registry.schema`): a plain, modified or
    joined emoji, a flag or a keycap goes in from either side, and words or two emoji
    are refused."""
    stamp_version(page_dir)
    root = append_command(
        page_dir, {"kind": "comment", "author": "user", "revision": 1, "text": "why?"}
    )
    reply = {"kind": "reply", "author": author, "parent": root["id"]}
    for emoji in ["👍", "✂️", "👍🏽", "🇬🇧", "👨‍👩‍👧‍👦", "1️⃣"]:
        assert append_command(page_dir, {**reply, "emoji": emoji})["emoji"] == emoji
    for emoji in ["ok", "👍👍", "👍 "]:
        with pytest.raises(events_model.EventRefused) as refused:
            append_command(page_dir, {**reply, "emoji": emoji})
        assert "does not match" in str(refused.value), emoji


def test_the_door_admits_a_reaction_only_as_one_emoji(server, page_dir):
    """A reaction is a comment or reply carrying `emoji` in place of `text`: one of
    the two and never both, one emoji, whether or not the layer offers it, and no
    suggestion, hold, or markup riding beside it. What the door lets through it
    also lets the user take back, answered or not."""
    stamp_version(page_dir)
    root = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps(
                {"kind": "comment", "revision": 1, "text": "why?"}
            ).encode(),
        )[1]
    )["event"]
    for bad, says in [
        (
            {"kind": "comment", "revision": 1, "emoji": "ok"},
            "does not match",
        ),
        (
            {"kind": "comment", "revision": 1, "emoji": "👍", "text": "and"},
            "is valid under each of",
        ),
        ({"kind": "comment", "revision": 1}, "is not valid under any of"),
        (
            {"kind": "comment", "revision": 1, "emoji": "👍", "suggestion": True},
            "suggestion",
        ),
        (
            {"kind": "reply", "revision": 1, "parent": root["id"], "emoji": "👍👍"},
            "does not match",
        ),
    ]:
        status, body = fetch(f"{server}/api/event", data=json.dumps(bad).encode())
        assert status == 400, (bad, body)
        assert says in json.loads(body)["error"], (bad, body)

    reaction = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps(
                {
                    "kind": "comment",
                    "revision": 1,
                    "emoji": "🤷🏽‍♀️",
                    "anchor": {"element": "plan", "quote": "Ship dark"},
                }
            ).encode(),
        )[1]
    )["event"]
    assert reaction["author"] == "user" and "text" not in reaction
    nod = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps(
                {"kind": "reply", "revision": 1, "parent": root["id"], "emoji": "👍"}
            ).encode(),
        )[1]
    )["event"]
    assert nod["emoji"] == "👍" and nod["parent"] == root["id"]

    # The mark on the thread comes off with one press.
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps({"kind": "undo", "undoes": nod["id"]}).encode(),
    )
    assert status == 200, body
    # And comes off once, however the second press gets here — the racing tab of the
    # door's own docstring. A withdrawn reaction is gone from `build_threads`, so the
    # kind's thread walk had nothing to find and raised out of the door instead: a 500
    # the browser is told to retry, against a state that will never answer differently.
    # The no-op costs a notice, which is what a final refusal is.
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps({"kind": "undo", "undoes": nod["id"]}).encode(),
    )
    assert status == 400, body
    answer = json.loads(body)
    assert answer["final"] is True, body
    assert refused_on(answer).code == "withdrawn-event", body
    # Nothing stood on it, so every thread fold drops it, and nothing may name it as a
    # parent: a reply to it would open a thread with no root.
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps(
            {"kind": "reply", "revision": 1, "parent": nod["id"], "emoji": "👍"}
        ).encode(),
    )
    assert status == 400 and refused_on(body).code == "withdrawn-parent"
    assert json.loads(body)["error"] == "The message this answers was deleted"
    # A reaction something answered is the user's to take back too, here a reaction to
    # it and the agent's reply. Its thread keeps its place (`events.build_threads`), so
    # the agent may go on answering there.
    mark = json.loads(
        fetch(
            f"{server}/api/event",
            data=json.dumps(
                {
                    "kind": "reply",
                    "revision": 1,
                    "parent": reaction["id"],
                    "emoji": "👍",
                }
            ).encode(),
        )[1]
    )["event"]
    assert mark["parent"] == reaction["id"]
    thread_model.post_reply(page_dir, {"parent": reaction["id"]}, "Which part is long?")
    status, body = fetch(
        f"{server}/api/event",
        data=json.dumps({"kind": "undo", "undoes": reaction["id"]}).encode(),
    )
    assert status == 200, body
    assert thread_model.post_reply(
        page_dir, {"parent": reaction["id"]}, "Keeping it as it is, then."
    )


def test_admission_names_dependencies_and_revendoring_preserves_their_meaning(
    server, page_dir
):
    """Recorded identities become dependencies and keep their admitted fold and effect."""
    from leaf.base.files import latest_revision

    source = PAGE.replace(PAGE_GROUP, '<lf-options id="picks">')
    (page_dir / "index.html").write_text(source)
    stamp_version(page_dir)
    revision = latest_revision(page_dir)
    command = {
        "kind": "action",
        "revision": revision,
        "widget": "picks",
        "verb": "choose",
        "detail": {"value": ["flag-first"]},
        "answered": True,
        "attempt": "named-dependencies",
        "attention": False,
    }
    status, body = fetch(f"{server}/api/event", data=json.dumps(command).encode())
    assert status == 200, body
    events = json.loads(body)["state"]["events"]
    accepted = events[-1]
    assert accepted["attention"] is True
    retried_status, retried = fetch(
        f"{server}/api/event", data=json.dumps(command).encode()
    )
    assert retried_status == 200
    assert json.loads(retried)["event"]["id"] == accepted["id"]
    assert set(accepted["meaning"]["depends"]) == {"picks", "flag-first"}
    within = passages_model.enclosing_ids(structure_model.SourceDocument(source))
    assert revision is not None
    assert event_folds_model.restated_under(
        accepted, {"flag-first": revision + 1}, event_folds_model.contents(within)
    ) == ["flag-first"]
    moved = {**within, "flag-first": ("elsewhere", "flag-first")}
    assert not event_folds_model.restated_under(
        accepted, {"flag-first": revision + 1}, event_folds_model.contents(moved)
    )


def test_several_events_land_together_or_not_at_all(page_dir):
    """`append_all_admitted` admits each event after the ones before it and writes
    none of them where any is refused."""
    from leaf.records.transaction import PageTransaction

    stamp_version(page_dir)
    before = events_model.read_events(page_dir)
    asked = {"kind": "comment", "author": "user", "revision": 1, "text": "One"}
    answers = [
        {"kind": "reply", "author": "user", "parent": parent, "text": "Two"}
        for parent in ("aabb0011", "aabb0012")
    ]
    with PageTransaction(page_dir) as page:
        with pytest.raises(events_model.EventRefused):
            event_contracts_model.append_all_admitted(
                page, [{**asked, "id": "aabb0011"}, *answers]
            )
        assert events_model.read_events(page_dir) == before
        landed = event_contracts_model.append_all_admitted(
            page, [{**asked, "id": "aabb0011"}, answers[0]]
        )
    assert events_model.read_events(page_dir) == [*before, *landed]
