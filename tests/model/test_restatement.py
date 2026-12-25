"""What the user's decisions on a question come to across a version, by the three rules
`events.md`, "Widget answers", states:

- each of the user's gestures carries the widget's word on whether its question is
  answered, and the latest gesture in force decides;
- a version marking an element `restated` takes that element out of each of the
  user's decisions resting on it, a set losing it as a member and any other decision
  going, and brings back no decision the user had replaced;
- that version asks the question again, until the user's next gesture on it.

Every reader of what stands agrees: the served projection the browser folds, the
question and the undo list."""

from copy import deepcopy

import model_folds as model
import pytest

from leaf.base import standing as standing_model

CHOOSE = ("choice", "choice", "choose")
DONE = ("choice", "choice", "answer")


def group(
    options: str = "abc", *, multiple: bool = False, restated: tuple[str, ...] = ()
) -> str:
    """A page asking one question of `options`, `restated` marking some of them or the
    group itself (`choice`)."""
    marked = lambda identity: " restated" if identity in restated else ""
    inner = "".join(
        f'<lf-option id="{option}"{marked(option)}>{option.upper()}</lf-option>'
        for option in options
    )
    kind = " multiple" if multiple else ""
    return model.leaf_page(
        "Questions",
        f'<lf-options id="choice"{kind}{marked("choice")}>{inner}</lf-options>',
    )


def picked(*options: str, answered: bool) -> dict:
    return {
        "kind": "action",
        "widget": "choice",
        "verb": "choose",
        "detail": {"value": list(options)},
        "answered": answered,
    }


DONE_PRESS = {
    "kind": "action",
    "widget": "choice",
    "verb": "answer",
    "detail": {},
    "answered": True,
}


def rewrote(*ids: str) -> dict:
    """The note of the version at revision 2, which rewrote `ids`."""
    return {
        "kind": "version",
        "author": "agent",
        "version": 1,
        "revision": 2,
        "text": "Rewrote the question.",
        "restated": list(ids),
    }


def standing(state: dict, coordinate: tuple, revision: int = 2):
    """The value standing at `coordinate` in `revision`'s view, as the browser folds
    the served projection: the entry the server says wins there, with the value it
    says stands. None where no decision stands, so the markup decides."""
    projection = model.projected(state, revision)
    winners = set(projection["desired"])
    [*values] = (
        entry["value"]
        for entry in projection["entries"]
        if entry["event"]["id"] in winners and tuple(entry["coordinate"]) == coordinate
    )
    return values[0] if values else None


def done(state: dict, revision: int = 2) -> bool:
    """Whether the user's Done stands in `revision`'s view."""
    projection = model.projected(state, revision)
    return any(
        tuple(entry["coordinate"]) == DONE
        and entry["event"]["id"] in projection["desired"]
        for entry in projection["entries"]
    )


def question(state: dict, revision: int = 2) -> dict:
    [item] = standing_model.collection(
        [
            item
            for item in state["views"][str(revision)]["questions"]
            if item["source"]["kind"] == "widget"
        ]
    )["all"]
    return item


def asks(state: dict, revision: int = 2) -> bool:
    item = question(state, revision)
    return (item["state"], item["next_actor"]) == ("waiting", "user")


def test_a_rewritten_option_leaves_a_single_choice_unpicked():
    """The user picked a, then b in its place, and a version rewrote b. Nothing is
    picked and the question asks again: the pick of a, which the user replaced, does
    not come back, even where an undo of b crosses that version."""
    documents = {1: group(), 2: group(restated=("b",))}
    events = [picked("a", answered=True), picked("b", answered=True), rewrote("b")]
    state = model.reading(documents, events)
    assert standing(state, CHOOSE) is None
    assert asks(state)
    undone = model.reading(
        documents, [*events, {"kind": "undo", "undoes": "e2", "answered": True}]
    )
    assert standing(undone, CHOOSE) is None
    assert asks(undone)


@pytest.mark.parametrize("before", [(), ("b",)])
def test_undo_leaves_a_pick_the_agent_replaced_alone(before):
    """The user picked a, or b and then a, and said in words to take c. The version that
    marks a `restated` and c `selected` leaves Undo nothing to take back. Undoing a pick
    made since gives back what that version selects."""
    marked = group(restated=("a",)).replace('id="c"', 'id="c" selected')
    documents = {1: group(), 2: marked}
    picks = [picked(option, answered=True) for option in (*before, "a")]

    def reads(*since):
        state = model.reading(documents, [*picks, rewrote("a"), *since])
        undo = [entry["event"]["id"] for entry in state["views"]["2"]["undo"]]
        return question(state)["answer"]["value"], undo

    assert reads() == (["c"], [])
    later = {**picked("b", answered=True), "revision": 2}
    made = f"e{len(picks) + 2}"
    assert reads(later) == (["b"], [made])
    assert reads(later, {"kind": "undo", "undoes": made, "answered": False}) == (
        ["c"],
        [],
    )


def test_a_rewritten_column_never_returns_a_card_to_the_one_before():
    """The user moved a card to doing, then to done, and a version rewrote done. The card
    stands where the version puts it: the move to doing, which the user replaced, does
    not come back."""
    board = lambda marked="": model.leaf_page(
        "Board",
        '<lf-board id="board"><lf-column id="todo" label="To do">'
        '<lf-card id="card" label="Card">Card</lf-card></lf-column>'
        '<lf-column id="doing" label="Doing"></lf-column>'
        f'<lf-column id="done" label="Done"{marked}></lf-column></lf-board>',
    )
    moved = lambda column: {
        "kind": "action",
        "widget": "board",
        "verb": "move",
        "detail": {"unit": "card", "value": column, "rank": "1"},
    }
    state = model.reading(
        {1: board(), 2: board(" restated")},
        [moved("doing"), moved("done"), rewrote("done")],
    )
    assert standing(state, ("board", "card", "move")) is None


def test_a_rewritten_option_the_user_moved_away_from_asks_again_with_the_pick_kept():
    """The user picked a, then b in its place, and a version rewrote a. The pick of b
    stands, and the question asks again: the version marked an element inside the
    widget, which says from the version alone that the user should answer again."""
    documents = {1: group(), 2: group(restated=("a",))}
    state = model.reading(
        documents,
        [picked("a", answered=True), picked("b", answered=True), rewrote("a")],
    )
    assert standing(state, CHOOSE) == ["b"]
    assert asks(state)


@pytest.mark.parametrize(("rewritten", "kept"), [("b", ["a"]), ("c", ["a", "b"])])
def test_a_rewritten_option_leaves_the_rest_of_a_multiple_pick_and_asks_again(
    rewritten, kept
):
    """The user picked a, then a and b, pressed Done, and a version rewrote b, or c,
    which they had left: the other picks stay, and the question asks again. The Done,
    which said the picks were complete with the options as they stood, goes."""
    documents = {
        1: group(multiple=True),
        2: group(multiple=True, restated=(rewritten,)),
    }
    state = model.reading(
        documents,
        [
            picked("a", answered=False),
            picked("a", "b", answered=False),
            DONE_PRESS,
            rewrote(rewritten),
        ],
    )
    assert standing(state, CHOOSE) == kept
    assert not done(state)
    assert asks(state)


@pytest.mark.parametrize("answers", [True, False])
def test_a_rewritten_part_takes_back_an_approval_of_the_whole(answers):
    """The user approved a plan with a note, naming no part of it, so they approved
    every part. A version that rewrites one part takes the approval back and asks again,
    and one that rewrites nothing leaves it standing, whether or not it answered the
    question, as a table's Done with rows left doesn't. A flag they put on another part
    stands either way."""
    registry = deepcopy(model.model_layer())
    registry["lf-approval"] = {
        "attributes": {"required": ["id"]},
        "content": "markup",
        "verbs": {
            "approve": {
                "unit": "widget",
                "detail": {
                    "type": "object",
                    "properties": {"note": {"type": "string"}},
                    "additionalProperties": False,
                },
            },
            "flag": {
                "unit": "part",
                "detail": {
                    "type": "object",
                    "properties": {"part": {"type": "string"}},
                    "required": ["part"],
                    "additionalProperties": False,
                },
            },
        },
        "awaits": {"value": "approve"},
    }
    plan = lambda budget: model.leaf_page(
        "Plan",
        f'<lf-approval id="plan">{budget}<p id="dates">May to July.</p></lf-approval>',
    )
    documents = {
        1: plan('<p id="budget">£4,000.</p>'),
        2: plan('<p id="budget" restated>£6,000.</p>'),
    }
    approval = {
        "kind": "action",
        "widget": "plan",
        "verb": "approve",
        "detail": {"note": "Go ahead."},
        "answered": answers,
    }

    flag = {**approval, "verb": "flag", "detail": {"part": "dates"}, "answered": False}

    def approved(*events):
        state = model.reading(documents, [flag, approval, *events], registry=registry)
        projection = model.projected(state, 2)
        verbs = [
            entry["event"]["verb"]
            for entry in projection["entries"]
            if entry["event"]["id"] in projection["desired"]
        ]
        assert "flag" in verbs
        assert asks(state) != (answers and "approve" in verbs)
        return "approve" in verbs

    assert approved(rewrote())
    assert not approved(rewrote("budget"))
    assert approved(rewrote("budget"), {**approval, "revision": 2})


def test_a_pick_a_version_rewrote_whole_leaves_what_the_markup_selects():
    """The user picked a, said in words to take b, and a version marked a `restated` and
    b `selected`: b is the answer. Their own words beside the pick, and a pick they
    emptied themselves, are still answers, which the markup doesn't replace."""
    marked = group(multiple=True, restated=("a",)).replace('id="b"', 'id="b" selected')
    documents = {1: group(multiple=True), 2: marked}

    def reads(*picks):
        state = model.reading(documents, [*picks, rewrote("a")])
        return standing(state, CHOOSE), question(state)["answer"]["value"]

    pick = picked("a", answered=True)
    worded = {**pick, "detail": {"value": ["a"], "words": ["Slate"]}}
    assert reads(pick) == (None, ["b"])
    assert reads(worded) == ([], [])
    assert reads(pick, picked(answered=False)) == ([], [])


def test_a_rewritten_option_never_brings_back_an_option_the_user_unpicked():
    """The user picked a, then a and b, then unpicked a, and a version rewrote b.
    Nothing is picked: the pick of a, which the user withdrew, does not come back."""
    documents = {1: group(multiple=True), 2: group(multiple=True, restated=("b",))}
    state = model.reading(
        documents,
        [
            picked("a", answered=False),
            picked("a", "b", answered=False),
            picked("b", answered=False),
            rewrote("b"),
        ],
    )
    assert standing(state, CHOOSE) is None
    assert asks(state)
    assert state["views"]["2"]["undo"] == []


def test_a_pick_changed_after_done_leaves_the_question_answered():
    """Done says the set is whole until the user takes it back, so a pick the user
    changes after it carries the word that the question is answered."""
    documents = {1: group(multiple=True)}
    state = model.reading(
        documents,
        [picked("a", answered=False), DONE_PRESS, picked("a", "b", answered=True)],
    )
    assert standing_model.answered(question(state, 1))


def test_a_step_added_without_restated_leaves_a_checklist_answered():
    """A version that gives an answered checklist a step, and restates nothing, leaves
    the question answered: an edit to a widget's markup asks nothing again."""
    documents = {1: group("ab", multiple=True), 2: group("abc", multiple=True)}
    state = model.reading(
        documents,
        [picked("a", answered=False), DONE_PRESS, rewrote()],
    )
    assert standing_model.answered(question(state))


def test_restating_a_group_asks_again_with_every_pick_kept():
    """To ask an answered question again, as about a checklist given a step, a version
    restates the group. Each pick rests on the group but names its options, so every
    pick stands, while the Done, a decision about the group itself, goes."""
    documents = {
        1: group("ab", multiple=True),
        2: group("abc", multiple=True, restated=("choice",)),
    }
    state = model.reading(
        documents,
        [picked("a", "b", answered=False), DONE_PRESS, rewrote("choice")],
    )
    assert standing(state, CHOOSE) == ["a", "b"]
    assert not done(state)
    assert asks(state)
    assert standing_model.answered(
        question(
            model.reading(
                documents,
                [
                    picked("a", "b", answered=False),
                    DONE_PRESS,
                    rewrote("choice"),
                    {**DONE_PRESS, "revision": 2},
                ],
            )
        )
    )


def test_the_last_of_two_crossing_gestures_says_whether_the_question_is_answered():
    """Tab B picks a and presses Done; tab A, which has seen neither, picks a too, and
    its pick lands last saying the question is open. Its word stands: the question
    asks again, while B's Done still stands in the checklist's state."""
    documents = {1: group(multiple=True)}
    state = model.reading(
        documents,
        [picked("a", answered=False), DONE_PRESS, picked("a", answered=False)],
    )
    assert asks(state, 1)
    assert done(state, 1)


def test_a_pick_from_a_tab_on_the_older_version_asks_again():
    """A version rewrote the whole question, and the user picked c on it. A tab still
    showing the version before then picks a. The version reads that pick as it reads
    every decision resting on the group, so it stands and wins, and the question asks
    again, since its word was worked out on the question the version rewrote."""
    documents = {1: group(), 2: group(restated=("choice",))}
    state = model.reading(
        documents,
        [
            rewrote("choice"),
            {**picked("c", answered=True), "revision": 2},
            picked("a", answered=True),
        ],
    )
    assert standing(state, CHOOSE) == ["a"]
    assert asks(state)


def test_a_late_pick_holding_a_rewritten_option_keeps_the_rest():
    """A version rewrote b. A tab still showing the version before then picks a and b:
    the pick is taken, and a alone stands."""
    documents = {1: group(multiple=True), 2: group(multiple=True, restated=("b",))}
    state = model.reading(documents, [rewrote("b"), picked("a", "b", answered=False)])
    assert standing(state, CHOOSE) == ["a"]
    assert asks(state)


def test_undoing_every_pick_since_a_question_was_asked_again_leaves_it_asked():
    """The user picked a, a version rewrote b, and the user picked b on it. Undoing that
    pick brings a back, whose word was worked out on the question the version rewrote,
    so the question asks again. The view of the version before still reads it answered."""
    documents = {1: group(), 2: group(restated=("b",))}
    asked_again = [picked("a", answered=True), rewrote("b")]
    pick_b = {**picked("b", answered=True), "revision": 2}
    pick_c = {**picked("c", answered=True), "revision": 2}
    undo = lambda event: {"kind": "undo", "undoes": event, "answered": True}

    events = [*asked_again, pick_b, undo("e3")]
    state = model.reading(documents, events)
    assert standing(state, CHOOSE) == ["a"]
    assert asks(state)
    before = model.reading(documents, events, view_revision=1)
    assert standing_model.answered(question(before, 1))

    # With two picks made since, the first undo brings back the other, an answer to the
    # question as it is now asked, and the second leaves none.
    events = [*asked_again, pick_c, pick_b, undo("e4")]
    state = model.reading(documents, events)
    assert standing(state, CHOOSE) == ["c"]
    assert standing_model.answered(question(state))
    assert asks(model.reading(documents, [*events, undo("e3")]))

    # A pick of c from a tab on the older version stands, and is no answer either.
    late = [*asked_again, pick_b, picked("c", answered=True), undo("e3")]
    state = model.reading(documents, late)
    assert standing(state, CHOOSE) == ["c"]
    assert asks(state)

    # A version that rewrites b again takes back the pick of a that b replaced, so an undo
    # of b that crosses it brings nothing back.
    twice = [*asked_again, pick_b, {**rewrote("b"), "revision": 3}, undo("e3")]
    state = model.reading({**documents, 3: group(restated=("b",))}, twice)
    assert standing(state, CHOOSE, 3) is None
    assert asks(state, 3)


SENT = {"worktop": "quartz", "tap": "brass"}


def form(verb: str, values: dict, revision: int = 1) -> dict:
    """The user's `tune` of the kitchen form, or their `choose`, which sends it."""
    sent = {"changed": list(values), "says": {"summary": "Build it."}}
    return {
        "kind": "action",
        "widget": "choice",
        "verb": verb,
        "revision": revision,
        "detail": {"values": values, **(sent if verb == "choose" else {})},
        "answered": True,
    }


@pytest.mark.parametrize("late", [False, True])
def test_a_rewritten_form_keeps_what_changed_since_it_was_sent(late):
    """The user sent a kitchen, asking for oak in their words, then changed only its
    tap, and a version rewrote the form on oak. The new tap stands and the worktop they
    sent goes, whether the change reached the log before the version or after it, from a
    tab still showing the form it replaced. A change they then send goes with a later
    rewrite like the rest of what they sent, unless they take the send back."""
    page = lambda worktop, restated="": model.leaf_page(
        "Kitchen",
        f'''<lf-playground id="choice"{restated}><form>
<label>Worktop <input name="worktop" value="{worktop}"></label>
<label>Tap <input name="tap" value="brass"></label></form>
<output name="summary">Build it.</output></lf-playground>''',
    )
    documents = {1: page("laminate"), 2: page("oak", " restated")}
    registry = model.model_layer("playground")
    changed = form("tune", {"worktop": "quartz", "tap": "copper"})
    arrivals = [rewrote("choice"), changed] if late else [changed, rewrote("choice")]
    events = [form("tune", SENT), form("choose", SENT), *arrivals]

    def tuned(documents, events):
        projection = model.projected(
            model.reading(documents, events, registry=registry), max(documents)
        )
        return [
            entry["event"]["detail"]["values"]
            for entry in projection["entries"]
            if entry["event"]["id"] in projection["desired"]
            and entry["event"]["verb"] == "tune"
        ]

    assert tuned(documents, events) == [{"tap": "copper"}]
    again = {**rewrote("choice"), "version": 2, "revision": 3}
    sent = form("choose", {"worktop": "oak", "tap": "copper"}, 2)
    documents[3] = documents[2]
    assert tuned(documents, [*events, again]) == [{"tap": "copper"}]
    assert tuned(documents, [*events, sent, again]) == []
    unsent = {"kind": "undo", "undoes": f"e{len(events) + 1}", "answered": True}
    assert tuned(documents, [*events, sent, unsent, again]) == [{"tap": "copper"}]


def test_a_rewritten_field_takes_back_a_send_and_keeps_its_values():
    """The user set a kitchen and sent it, and a version rewrote one of its fields. The
    form asks again with nothing sent, so one press sends it, and keeps what they set."""
    page = lambda restated="": model.leaf_page(
        "Kitchen",
        f'''<lf-playground id="choice"><form><p id="tops"{restated}>
<label>Worktop <input name="worktop" value="laminate"></label></p>
<label>Tap <input name="tap" value="brass"></label><button>Send</button></form>
<output name="summary">Build it.</output></lf-playground>''',
    )
    state = model.reading(
        {1: page(), 2: page(" restated")},
        [
            {**form("tune", SENT), "answered": False},
            form("choose", SENT),
            rewrote("tops"),
        ],
        registry=model.model_layer("playground"),
    )
    projection = model.projected(state, 2)
    assert [
        (entry["event"]["verb"], entry["event"]["detail"]["values"])
        for entry in projection["entries"]
        if entry["event"]["id"] in projection["desired"]
    ] == [("tune", SENT)]
    assert asks(state)


def test_a_question_rewritten_inside_an_accepted_proposal_leaves_it_accepted():
    """The user accepted a proposal to add a question. A version that rewrites one of
    the question's options takes nothing back: they agreed to add it, and nobody has
    proposed that again."""
    page = lambda restated="": model.leaf_page(
        "Plan",
        f'''<lf-suggestion id="add"><ins><lf-options id="when">
<lf-option id="may"{restated}>May</lf-option><lf-option id="june">June</lf-option>
</lf-options></ins></lf-suggestion>''',
    )
    accepted = {
        "kind": "action",
        "widget": "add",
        "verb": "decide",
        "detail": {"outcome": "accept"},
        "answered": True,
    }
    state = model.reading({1: page(), 2: page(" restated")}, [accepted, rewrote("may")])
    assert model.projected(state, 2)["desired"] == ["e1"]


def test_undoing_a_pick_made_on_an_older_version_leaves_the_question_answered():
    """The user picked a on version 2, opened version 1, where nothing is picked, and
    picked b there. Undoing that pick brings back a in version 2, and with it the
    answer, though the browser worked the undo's word out on version 1."""
    documents = {1: group(), 2: group()}
    pick_a = {**picked("a", answered=True), "revision": 2}
    events = [
        rewrote(),
        pick_a,
        picked("b", answered=True),
        {"kind": "undo", "undoes": "e3", "answered": False},
    ]
    state = model.reading(documents, events)
    assert standing(state, CHOOSE) == ["a"]
    assert standing_model.answered(question(state))
    older = model.reading(documents, events, view_revision=1)
    assert standing(older, CHOOSE, 1) is None
    assert asks(older, 1)
    assert asks(
        model.reading(
            documents, [*events, {"kind": "undo", "undoes": "e2", "answered": False}]
        )
    )


@pytest.mark.parametrize("restated", [False, True])
def test_undoing_both_picks_oldest_first_asks_again(restated):
    """The user picked a, then b, and undid the pick of a and then the pick of b. The
    first undo said the question was answered, as b still stood. Nothing stands after
    the second, so the question asks again."""
    documents = {1: group(), 2: group()}
    revision = 2 if restated else 1
    events = [
        *([rewrote("choice")] if restated else []),
        {**picked("a", answered=True), "id": "first", "revision": revision},
        {**picked("b", answered=True), "id": "second", "revision": revision},
        {"kind": "undo", "undoes": "first", "answered": True},
    ]
    assert not asks(model.reading(documents, events))
    events.append({"kind": "undo", "undoes": "second", "answered": False})
    assert asks(model.reading(documents, events))
