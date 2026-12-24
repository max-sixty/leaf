"""Tasks hold work the agent owes until it ends them, a start takes a move or task in
hand, and the two queues say what is on the user and what is on the agent."""

import json
import threading

import pytest
from interact_support import (
    FLOW_PAGE,
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
    ModelPage,
    _start,
    activity_reading,
    append_carried_log_record,
    append_command,
    check_findings,
    claim_page,
    command_findings,
    delivered,
    found,
    freeze_events,
    leaf,
    model_layer,
    open_own_tasks,
    owed_answers,
    page_state,
    questions_on_user,
    queue_board_registry,
    record_claim,
    response_reference,
    served_own_tasks,
    served_questions,
    served_thread,
    serving,
    stamp,
    stamp_version,
    state_json,
    write_handover,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.base import standing as standing_model
from leaf.base import state as state_model
from leaf.base.findings import Rejected
from leaf.base.state import EVENTS_FILE
from leaf.commands import session as session_model
from leaf.commands import tasks as tasks_model
from leaf.log import event_log as events_model
from leaf.records import activity as activity_model
from leaf.records import event_contracts as contracts_model
from leaf.records import tasks as task_records
from leaf.records import transaction as transaction_model
from leaf.records.event_contracts import append_admitted
from leaf.serving import event_endpoint as endpoint_model


def written(result) -> dict:
    assert result.exit_code == 0, result.output
    return json.loads(result.output.splitlines()[-1])


def due_own_tasks(page_dir) -> list:
    """The tasks a reminder would name."""
    return activity_model.due_own_tasks({"activity": activity_reading(page_dir)})


def kinds(items) -> list:
    return [(item["kind"], item["id"]) for item in items]


def test_page_state_tracks_both_lists_until_they_are_settled(page_dir):
    """Discovery reads the user's actual queue, a widget's question and a message's
    alike, and keeps agent work after Questions reaches zero."""
    asking(page_dir)
    [item] = state_json(page_dir)["work_lists"]["questions"]
    mine = written(
        leaf("task", "create", page_dir, "page", "--title", "Finish the plan")
    )
    question = written(
        leaf(
            "thread",
            "create",
            page_dir,
            "--text",
            "Merge or abandon?",
            "--question",
            "--title",
            "Agent thread",
        )
    )
    queue = state_json(page_dir)
    assert kinds(queue["work_lists"]["questions"]) == [
        ("question", item["id"]),
        ("question", f"message:{question['id']}"),
    ]
    assert kinds(queue["work_lists"]["tasks"]) == [("task", mine["id"])]
    assert queue["source"]["live"] is True

    # An invalid save preserves the last valid document's questions and reports
    # the source error beside them rather than implying the user owes nothing.
    source = (page_dir / "index.html").read_text()
    (page_dir / "index.html").write_text(source.replace('id="choice"', 'id="plan"'))
    invalid = state_json(page_dir)
    assert invalid["source"]["error"] is not None
    assert invalid["work_lists"]["questions"] == queue["work_lists"]["questions"]
    (page_dir / "index.html").write_text(source)

    answer = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "revision": 1,
            "parent": question["id"],
            "text": "Merge.",
        },
    )
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    queue = state_json(page_dir)
    assert queue["work_lists"]["questions"] == []
    assert ("task", answer["id"]) in kinds(queue["work_lists"]["tasks"])
    assert ("task", mine["id"]) in kinds(queue["work_lists"]["tasks"])
    written(leaf("task", "status", page_dir, mine["id"], "done"))
    assert ("task", mine["id"]) not in kinds(
        state_json(page_dir)["work_lists"]["tasks"]
    )


def test_a_task_holds_its_thread_on_the_agent_past_reply_and_resolve(page_dir):
    """A reply that owes work answers the comment and, with `--task`, opens that
    work on its thread under the reply's id in the same write. Resolving the thread
    closes it, but the task stays on the agent's queue until the agent ends it: the
    work a reply opened a task for is no longer owed nowhere."""
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Make the banner quieter.",
        },
    )
    state = state_json(page_dir)
    assert kinds(state["work_lists"]["tasks"]) == [("task", comment["id"])]

    own_task = written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, comment["id"]),
            "--text",
            "Building it now.",
            "--task",
            "Rebuild the banner quieter",
        )
    )
    assert (own_task["kind"], own_task["task"]) == (
        "reply",
        {"title": "Rebuild the banner quieter"},
    )
    state = state_json(page_dir)
    [item] = open_own_tasks(state)
    assert (item["id"], item["source"]["subject"]) == (
        own_task["id"],
        {"kind": "thread", "id": comment["id"]},
    )
    assert kinds(state["work_lists"]["tasks"]) == [("task", own_task["id"])]
    assert state["work_lists"]["questions"] == []
    assert state["threads"][0]["leading"] == own_task["id"]

    append_command(
        page_dir,
        {"kind": "resolve", "author": "user", "thread": comment["id"]},
    )
    # Resolving closes the thread for the user; the task stays the agent's, and the
    # panel names it from its served record.
    state = state_json(page_dir)
    assert state["threads"][0]["leading"] is None
    assert kinds(state["work_lists"]["tasks"]) == [("task", own_task["id"])]
    served = page_state(page_dir)
    assert [item["prompt"]["text"] for item in served_own_tasks(served["browser"])] == [
        "Rebuild the banner quieter"
    ]
    thread = leaf("page", "state", page_dir, comment["id"])
    assert thread.exit_code == 0, thread.output
    assert [item["id"] for item in open_own_tasks(json.loads(thread.output))] == [
        own_task["id"]
    ]

    end = written(
        leaf("task", "status", page_dir, own_task["id"], "done", "--text", "version 2")
    )
    assert (end["kind"], end["item"], end["state"], end["detail"]) == (
        "task_status",
        own_task["id"],
        "done",
        "version 2",
    )
    state = state_json(page_dir)
    assert state["work_lists"]["tasks"] == []
    assert open_own_tasks(state) == []
    # The browser is served the ended task beside the open ones, for the tabbed view's
    # Done list, with its outcome.
    served = page_state(page_dir)
    [ended] = served_own_tasks(served["browser"])
    assert (ended["id"], ended["state"], ended["outcome"], ended["end"]["detail"]) == (
        own_task["id"],
        "ended",
        "done",
        "version 2",
    )

    # Another session can read the result by the reply id without publishing
    # the owner's next edit or mistaking the thread id for the task.
    (page_dir / "index.html").write_text(FLOW_PAGE)
    before = (page_dir / EVENTS_FILE).read_bytes()
    (page_dir / EVENTS_FILE).chmod(0o444)
    shown = written(leaf("task", "show", page_dir, own_task["id"]))
    assert (shown["outcome"], shown["end"]) == (ended["outcome"], ended["end"])
    missing = leaf("task", "show", page_dir, comment["id"])
    assert missing.exit_code != 0 and "no task" in missing.output
    assert (page_dir / EVENTS_FILE).read_bytes() == before


def test_an_answer_says_what_it_leaves_the_thread_with(page_dir):
    """An answer declares whether it delivers (`--done`) or opens a task for work
    (`--task`), not both, unless its markup asks back; progress declares none. A
    refused answer leaves the comment owed."""
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Tighten it."},
    )
    reference = response_reference(page_dir, comment["id"])
    for text, flags in (
        ("On it.", []),
        ("On it.", ["--done", "--task", "Tighten"]),
        # A blank task opens nothing, so it settles nothing either.
        ("On it.", ["--task", "   "]),
        ("On it.", ["--ephemeral", "--done"]),
        # HTML with no question in it asks nothing back, so it declares nothing.
        ('On it.\n\n<figure id="sketch"><p>A sketch.</p></figure>', []),
    ):
        result = leaf(
            "thread",
            "reply",
            reference,
            "--text",
            text,
            *flags,
        )
        assert result.exit_code != 0, (flags, result.output)
    assert kinds(state_json(page_dir)["work_lists"]["tasks"]) == [
        ("task", comment["id"])
    ]
    reply = written(
        leaf(
            "thread",
            "reply",
            reference,
            "--text",
            "Done.",
            "--done",
        )
    )
    assert "task" not in reply
    assert state_json(page_dir)["work_lists"] == {"questions": [], "tasks": []}


def titles(page_dir) -> dict[str, str]:
    """Each task on the page by its id, with its title."""
    return {
        record["id"]: record["prompt"]["text"]
        for record in state_json(page_dir)["tasks"]
        if record["source"]["kind"] == "task"
    }


def test_a_goal_reads_the_records_opened_under_it(page_dir):
    """A record names the task it was opened under in the command that opens it. That
    task, a goal, lists its steps in the order they opened and stands where the open
    records under it do, however deep: with the user while a question under it waits on
    them, else with the strongest of the agent's. A goal nobody has started that only
    waits on a step is on neither list and prompts no reminder, since the step is."""
    claim_page(page_dir)
    stamp_version(page_dir)

    def task(title, *flags) -> str:
        return written(
            leaf("task", "create", page_dir, "page", "--title", title, *flags)
        )["id"]

    def status(item, *args) -> None:
        written(leaf("task", "status", page_dir, item, *args))

    def reads(item) -> tuple:
        [record] = [each for each in state["tasks"] if each["id"] == item]
        return record["steps"], record["leading"]

    goal = task("Improve the chart")
    state = state_json(page_dir)
    assert reads(goal) == ([], None)
    assert kinds(state["work_lists"]["tasks"]) == [("task", goal)]

    draw = task("Draw two versions", "--parent", goal)
    legend = task("Move the legend", "--parent", draw)
    ship = task("Ship it", "--status", "later", "--parent", goal)
    status(legend, "running", "--text", "Moving it")
    state = state_json(page_dir)
    # The running task two levels down speaks for both goals above it.
    assert reads(goal) == ([draw, ship], legend)
    assert reads(draw) == ([legend], legend)
    assert reads(legend) == ([], None)
    assert kinds(state["work_lists"]["tasks"]) == [("task", legend), ("task", ship)]
    assert due_own_tasks(page_dir) == []

    asked = written(
        leaf(
            *("thread", "create", page_dir, "--title", "Which version", "--question"),
            *("--parent", goal, "--text", "Which of the two?"),
        )
    )
    question = f"message:{asked['id']}"
    state = state_json(page_dir)
    assert reads(goal) == ([draw, ship, question], question)
    assert reads(draw) == ([legend], legend)

    # Ending a goal ends nothing under it, and an ended goal stands for itself.
    status(draw, "done", "--text", "Both are on the page")
    state = state_json(page_dir, "--all")
    assert reads(draw) == ([legend], None)
    assert ("task", legend) in kinds(state["work_lists"]["tasks"])
    status(legend, "done")

    # The user's answer leaves nothing open under the goal but work put off, so the goal
    # is the agent's again, on its list and in the next reminder.
    append_command(
        page_dir,
        {"kind": "reply", "author": "user", "parent": asked["id"], "text": "The first"},
    )
    state = state_json(page_dir)
    assert reads(goal) == ([draw, ship, question], None)
    assert ("task", goal) in kinds(state["work_lists"]["tasks"])
    assert [each["id"] for each in due_own_tasks(page_dir)] == [goal]


def test_a_goal_the_agent_has_in_hand_or_put_off_keeps_its_own_row(page_dir):
    """Only a goal nobody has started gives its row up to its steps. One the agent works
    on, or parked, says so on the agent's list while a question under it waits on the
    user."""
    claim_page(page_dir)
    stamp_version(page_dir)
    goal = written(leaf("task", "create", page_dir, "page", "--title", "Tidy the logs"))
    asked = written(
        leaf(
            *("thread", "create", page_dir, "--title", "Old logs", "--question"),
            *("--parent", goal["id"], "--text", "Can the old ones go?"),
        )
    )

    def rows() -> list:
        return kinds(state_json(page_dir)["work_lists"]["tasks"])

    assert rows() == []
    assert activity_reading(page_dir)["state"] != "waiting"
    for change in (
        ("running", "--text", "Sorting them"),
        ("on_hold", "--text", "the nightly backup"),
        ("later",),
    ):
        written(leaf("task", "status", page_dir, goal["id"], *change))
        assert rows() == [("task", goal["id"])], change
    [record] = [t for t in state_json(page_dir)["tasks"] if t["id"] == goal["id"]]
    assert record["leading"] == f"message:{asked['id']}"


def test_every_record_a_message_opens_takes_the_goal_it_names(page_dir):
    """A reply that owes work, one that asks in words and one whose widget asks each open
    their record under the goal `--parent` names. A question asked again keeps the goal
    it was asked under."""
    asking(page_dir)
    goal = written(leaf("task", "create", page_dir, "page", "--title", "Settle it"))[
        "id"
    ]
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Hm."},
    )

    def reply(*args) -> dict:
        return written(
            leaf("thread", "reply", page_dir, comment["id"], "--parent", goal, *args)
        )

    owed = reply("--text", "On it.", "--task", "Compare them")
    words = reply("--text", "Which one?", "--question")
    picked = reply(
        "--text",
        'Pick.\n\n<lf-options id="which"><lf-option id="which-a">A</lf-option>'
        '<lf-option id="which-b">B</lf-option></lf-options>',
        "--question",
    )
    assert "question" not in picked
    steps = [owed["id"], f"message:{words['id']}", "widget:which"]

    def goal_steps() -> list:
        [record] = [t for t in state_json(page_dir)["tasks"] if t["id"] == goal]
        return record["steps"]

    assert goal_steps() == steps
    again = ("--question", steps[1], "--text", "Still open: which?")
    refused = leaf("thread", "reply", page_dir, comment["id"], *again, "--parent", goal)
    assert refused.exit_code == 2
    assert "asked again keeps the task" in refused.output
    written(leaf("thread", "reply", page_dir, comment["id"], *again))
    assert goal_steps() == steps


def test_a_widget_that_asks_names_its_goal_in_its_markup(page_dir):
    """A question a widget asks is a step of the task its `goal` names, after the steps
    opened by commands, and speaks for that task while it waits on the user. In a
    message the widget's own word stands in place of the message's `--parent`."""
    claim_page(page_dir)
    stamp_version(page_dir)

    def task(title, *flags) -> str:
        return written(
            leaf("task", "create", page_dir, "page", "--title", title, *flags)
        )["id"]

    def reads(item) -> tuple:
        [record] = [t for t in state_json(page_dir)["tasks"] if t["id"] == item]
        return record["steps"], record["leading"]

    goal = task("Choose a plan")
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, f'<lf-options id="choice" goal="{goal}">', 1)
    )
    stamp_version(page_dir)
    step = task("Compare them", "--parent", goal, "--status", "later")
    assert reads(goal) == ([step, "widget:choice"], "widget:choice")
    assert due_own_tasks(page_dir) == []

    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 2,
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    assert reads(goal) == ([step, "widget:choice"], None)
    assert [each["id"] for each in due_own_tasks(page_dir)] == [goal]

    other = task("Name the flag")
    asked = written(
        leaf(
            *("thread", "create", page_dir, "--title", "Flag", "--question"),
            *("--parent", goal, "--text"),
            f'Which?\n\n<lf-options id="flag" goal="{other}">'
            '<lf-option id="flag-a">A</lf-option><lf-option id="flag-b">B</lf-option>'
            "</lf-options>",
        )
    )
    assert asked["parent_task"] == goal
    assert reads(goal) == ([step, "widget:choice"], None)
    assert reads(other) == (["widget:flag"], "widget:flag")


@pytest.mark.parametrize("named", ["", "no-such-task", "comment"])
def test_page_check_names_a_goal_that_is_no_task(page_dir, named):
    """A `goal` naming no task the agent opened leaves its question a step of none, which
    the check says without refusing the page."""
    asking(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Hm."},
    )
    named = comment["id"] if named == "comment" else named
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, f'<lf-options id="choice" goal="{named}">', 1)
    )
    status, findings = check_findings(page_dir)
    [advice] = found(findings, "unknown-goal", "<lf-options id=choice>", goal=named)
    assert (status, advice.severity) == (0, "advice")
    assert [each["id"] for each in questions_on_user(state_json(page_dir))] == [
        "widget:choice"
    ]


def test_a_parent_is_a_task_the_agent_opened_on_the_page(page_dir):
    """The door refuses a parent the log doesn't hold as a task of the agent's: an
    unknown id, the user's own update, or a question. A record it refuses isn't opened.
    A goal that has ended still takes a step."""
    asking(page_dir)
    [question] = state_json(page_dir)["questions"]
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Hm."},
    )
    create = ("task", "create", page_dir, "page", "--title", "A step")
    for parent in ("no-such-task", comment["id"], question["id"]):
        [refused] = command_findings(*create, "--parent", parent)
        assert (refused.code, refused.values["parent"]) == (
            "unknown-parent-task",
            parent,
        )
    assert titles(page_dir) == {}
    goal = written(leaf(*create))["id"]
    written(leaf("task", "status", page_dir, goal, "done"))
    step = written(
        leaf(*create, "--parent", goal, "--status", "running", "--text", "Go")
    )
    assert step["parent_task"] == goal


def test_a_long_task_title_is_preserved_without_truncation(page_dir):
    """A long title is collapsed onto one line and stored whole without truncation or
    advice on `task create` and `thread reply --task`."""
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Hm."},
    )
    words = "Check the snapshot diffs " * 5
    expected = " ".join(words.split())

    created = written(leaf("task", "create", page_dir, "page", "--title", words))
    assert created["title"] == expected
    answered = written(
        leaf(
            "thread",
            "reply",
            page_dir,
            comment["id"],
            "--text",
            "On it.",
            "--task",
            words,
        )
    )
    assert answered["task"] == {"title": expected}


def test_the_door_refuses_a_task_off_the_page_and_an_outcome_twice(page_dir):
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Hm."},
    )
    [missing] = command_findings(
        "task", "create", page_dir, "no-such-thing", "--title", "Anything"
    )
    assert missing.code == "unknown-subject"
    [unknown] = command_findings("task", "status", page_dir, "no-such-task", "done")
    assert unknown.code == "unknown-task"
    threaded = written(
        leaf("task", "create", page_dir, comment["id"], "--title", "Look into it")
    )
    assert threaded["subject"] == {"kind": "thread", "id": comment["id"]}

    own_task = written(
        leaf("task", "create", page_dir, "page", "--title", "Look into it")
    )
    written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "dropped",
            "--text",
            "not needed",
        )
    )
    again = leaf("task", "status", page_dir, own_task["id"], "done")
    assert again.exit_code != 0
    assert "already ended (dropped)" in again.output

    before = events_model.read_events(page_dir)
    for invalid in (
        {"author": "user"},
        {"title": "Two\nlines"},
        {"subject": {"kind": "thread", "id": "missing-thread"}},
    ):
        with pytest.raises(events_model.EventRefused):
            append_command(
                page_dir,
                {
                    "kind": "task",
                    "author": "agent",
                    "agent": "Claude",
                    "session": "task-test",
                    "subject": {"kind": "page"},
                    "title": "Fine",
                    **invalid,
                },
            )
    assert events_model.read_events(page_dir) == before


@pytest.mark.parametrize("answer_kind", ["reply", "reaction"])
def test_an_opening_question_retains_its_answer_in_the_question_inventory(
    page_dir, answer_kind
):
    """A question opening a thread retains its answer across edits and updates."""
    stamp_version(page_dir)
    question = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": "Which colour?",
            "question": True,
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "message": question["id"],
            "text": "Warm or cool?",
        },
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": question["id"],
            "text": "Still checking.",
            "ephemeral": True,
        },
    )
    served = page_state(page_dir)
    assert [
        entry["source"]["id"] for entry in served_questions(served["browser"])["user"]
    ] == [question["id"]]
    answer = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "revision": 1,
            "parent": question["id"],
            **({"text": "Warm."} if answer_kind == "reply" else {"emoji": "👍"}),
        },
    )
    served = page_state(page_dir)
    assert served_own_tasks(served["browser"]) == []
    [ended] = served_questions(served["browser"])["all"]
    assert standing_model.answered(ended)
    assert (ended["source"]["id"], ended["answer"]["event"]["id"]) == (
        question["id"],
        answer["id"],
    )
    if answer_kind == "reaction":
        append_command(
            page_dir, {"kind": "undo", "author": "user", "undoes": answer["id"]}
        )
        served = page_state(page_dir)
        assert [
            entry["source"]["id"]
            for entry in served_questions(served["browser"])["user"]
        ] == [question["id"]]
        assert served_own_tasks(served["browser"]) == []


def test_an_question_ends_at_the_reaction_after_it(page_dir):
    """A reaction is the user's next message, so whatever its emoji it answers the
    question before it, and it is the outcome the ended question records."""
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which colour?"},
    )
    question = written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, comment["id"]),
            "--text",
            "Warm or cool?",
            "--question",
        )
    )
    reaction = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "revision": 1,
            "parent": question["id"],
            "emoji": "🤔",
        },
    )
    served = page_state(page_dir)
    [answered] = served_questions(served["browser"])["all"]
    assert standing_model.answered(answered)
    assert answered["answer"]["event"]["id"] == reaction["id"]


def test_a_thread_is_on_you_once_however_many_moves_it_holds_for_you(page_dir):
    """A message whose reply failed is the user's to send again, a question of its
    own in Questions. A question the agent then leaves in its thread is a second
    question there, listed ahead of it, and the thread reads as that question: `q`
    stops at a thread once (panel/question-walk.js)."""
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Retitle it."},
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "responds": comment["id"],
            "failure": "turn_failed",
            "text": "No answer is coming.",
        },
    )
    state = state_json(page_dir)
    items = [("question", item["id"]) for item in questions_on_user(state)]
    resend = ("task", comment["id"])
    assert [item["task"] for item in state["workflows"]] == [resend[1]]
    assert kinds(state["work_lists"]["questions"]) == items + [resend]

    question = written(
        leaf(
            "thread",
            "reply",
            page_dir,
            comment["id"],
            "--text",
            "Short or long title?",
            "--question",
        )
    )
    state = state_json(page_dir)
    assert [item["task"] for item in state["workflows"]] == [resend[1]]
    assert kinds(state["work_lists"]["questions"]) == items + [
        ("question", f"message:{question['id']}"),
        resend,
    ]
    assert state["work_lists"]["tasks"] == []
    [thread] = state["threads"]
    assert thread["leading"] == f"message:{question['id']}"


def test_working_names_a_move_until_its_answer_and_a_task_until_its_end(page_dir):
    """`task start` takes an item on the agent's queue in hand with the status's line:
    the user's move, by its event id, reads Working until the reply that answers it,
    and a task runs until it ends. An id that is neither is refused at the door."""
    claim_page(page_dir)
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Tighten it."},
    )
    [refused] = command_findings(
        "task", "status", page_dir, "no-such-move", "running", "--text", "Reading it"
    )
    assert refused.code == "unowed-start"

    start = written(
        leaf(
            "task",
            "status",
            page_dir,
            comment["id"],
            "running",
            "--text",
            "Tightening the plan section",
        )
    )
    assert (start["kind"], start["item"]) == ("start", comment["id"])
    state = state_json(page_dir)
    [workflow] = state["workflows"]
    assert (workflow["state"], workflow["detail"]) == (
        "running",
        "Tightening the plan section",
    )
    assert state["activity"]["state"] == "running"
    assert state["activity"]["detail"] == "Tightening the plan section"

    # The reply that answers the move ends its start: nothing is in hand.
    written(
        leaf(
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, comment["id"]),
            "--text",
            "Done.",
        )
    )
    state = state_json(page_dir)
    assert state["workflows"] == []
    assert state["activity"]["state"] != "running"
    again = leaf("task", "status", page_dir, comment["id"], "running", "--text", "More")
    assert again.exit_code != 0

    # A task the agent opens on the page, for work no move asked for, runs under its
    # start's line until the task ends; the panel's status shows that line.
    own_task = written(
        leaf("task", "create", page_dir, "page", "--title", "Add a glossary")
    )
    assert own_task["subject"] == {"kind": "page"}
    written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "running",
            "--text",
            "Drafting the glossary",
        )
    )
    state = state_json(page_dir)
    [served] = open_own_tasks(state)
    assert served["start"]["text"] == "Drafting the glossary"
    assert state["activity"]["detail"] == "Drafting the glossary"
    [item] = state["work_lists"]["tasks"]
    assert (item["kind"], item["subject"]) == ("task", {"kind": "page"})
    written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "done",
            "--text",
            "the glossary section",
        )
    )
    state = state_json(page_dir)
    assert open_own_tasks(state) == []
    assert state["activity"]["state"] != "running"


@pytest.mark.parametrize("claim", ["task start", "progress message"])
def test_a_claim_reaching_the_door_as_its_update_settles_takes_nothing_in_hand(
    page_dir, monkeypatch, capsys, claim
):
    """An agent decides to take an update in hand from a delivery it read earlier, so
    the update may settle between that reading and its claim. The door reads whether
    the update is still owed under the same log lock as the append, so a claim that
    reaches the lock while the settlement holds it takes nothing in hand, and the page
    never reads Working on a settled update. A bare start is refused; progress still
    posts in the thread, at the thread's newest input."""
    stamp_version(page_dir)
    comment = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Tighten it."},
    )
    reference = response_reference(page_dir, comment["id"])
    claim_waits = threading.Event()
    take_lock = state_model.acquire

    def acquire(f, path, deadline):
        if threading.current_thread().name == "claim" and path.name == EVENTS_FILE:
            claim_waits.set()
        take_lock(f, path, deadline)

    monkeypatch.setattr(state_model, "acquire", acquire)

    def take_in_hand():
        if claim == "task start":
            tasks_model.cmd_status(page_dir, comment["id"], "running", "Tightening it")
        else:
            thread_model.post_answer(reference, "Tightening it", ephemeral=True)

    refusals = []

    def run_claim():
        try:
            take_in_hand()
        except Rejected as refused:
            refusals.append(refused)

    claiming = threading.Thread(target=run_claim, name="claim")
    with transaction_model.PageTransaction(page_dir) as page:
        claiming.start()
        assert claim_waits.wait(STATED_TIMEOUT)
        # Another session's resolve answers for the thread; the user's own would
        # leave the update owed.
        append_admitted(
            page, {"kind": "resolve", "author": "agent", "thread": comment["id"]}
        )
    claiming.join(STATED_TIMEOUT)
    assert not claiming.is_alive()

    last = events_model.read_events(page_dir)[-1]
    if claim == "task start":
        [refused] = refusals
        assert refused.findings[0].code == "unowed-start"
        assert last["kind"] == "resolve"
    else:
        assert refusals == []
        assert (last["kind"], last["ephemeral"], "start" in last) == (
            "reply",
            True,
            False,
        )
    state = state_json(page_dir)
    assert state["workflows"] == []
    assert state["activity"]["state"] != "running"


@pytest.mark.parametrize(
    "start", ["task start", "progress on the reference", "progress on the task"]
)
def test_a_thread_task_runs_under_its_start_line(page_dir, capsys, start):
    """A thread waits on a started task by its id, and the task's record carries the
    line its start runs under. Progress posted where the task was opened starts it as
    `leaf task status PAGE ID running` does: on the reference whose answer opened the
    task, as a worker briefed with that reference posts it, or on the task's own
    message."""
    claim_page(page_dir)
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Rebuild it."},
    )
    reference = response_reference(page_dir, comment["id"])
    own_task = written(
        leaf(
            "thread",
            "reply",
            reference,
            "--text",
            "On it.",
            "--task",
            "Rebuild the chart",
        )
    )
    line = ("--text", "Waiting on the build")
    if start == "task start":
        written(leaf("task", "status", page_dir, own_task["id"], "running", *line))
    else:
        address = (
            (reference,)
            if start == "progress on the reference"
            else (page_dir, own_task["id"])
        )
        capsys.readouterr()
        progress = written(leaf("thread", "reply", *address, "--ephemeral", *line))
        assert progress["start"] == {"item": own_task["id"]}
    state = state_json(page_dir)
    [thread] = state["threads"]
    assert thread["leading"] == own_task["id"]
    [record] = open_own_tasks(state)
    assert (record["id"], record["start"]["text"]) == (
        own_task["id"],
        "Waiting on the build",
    )


def comment_batch(page_dir) -> dict:
    """Deliver a new user comment and return the batch the agent receives."""
    said = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Picked."},
    )
    [batch] = freeze_events(page_dir, [said])["batches"]
    return batch


def test_a_task_waits_on_what_the_agent_named_until_it_takes_the_work_up(page_dir):
    """A task may name what its work waits on, opened by a reply or by `task
    create`, and carries it until a start takes the work up: a start that lapses or
    is put down later leaves it a task still to do, not waiting again, and an ended
    one, or the plan step naming it, waits on nothing. Only a task
    waits on something, and words too long to stand in a status are fitted rather
    than refused. Each delivery from the page lists the tasks still waiting, so the
    agent meets them again whatever input arrives."""
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Wait for it."},
    )
    reference = response_reference(page_dir, comment["id"])
    lone = leaf(
        "thread",
        "reply",
        reference,
        "--text",
        "Held.",
        "--done",
        "--on-hold",
        "Whose Words",
    )
    assert lone.exit_code != 0, lone.output
    held = written(
        leaf(
            "thread",
            "reply",
            reference,
            "--text",
            "Held.",
            "--task",
            "Take up the card's top line",
            "--on-hold",
            "Whose Words",
        )
    )
    created = written(
        leaf(
            "task",
            "create",
            page_dir,
            "page",
            "--title",
            "Merge the change",
            "--status",
            "on_hold",
            "--text",
            "its review by the release team and then CI",
        )
    )

    def waits() -> dict:
        return {
            record["id"]: record["waiting_on"]
            for record in open_own_tasks(state_json(page_dir))
        }

    full_wait = "its review by the release team and then CI"
    assert waits() == {
        held["id"]: "Whose Words",
        created["id"]: full_wait,
    }

    # Every delivery from the page lists what is on hold, whatever its input, and an
    # input that owes an answer is told how to take one up.
    batch = comment_batch(page_dir)
    assert batch["on_hold"] == [
        {
            "id": held["id"],
            "text": "Take up the card's top line",
            "waiting_on": "Whose Words",
        },
        {
            "id": created["id"],
            "text": "Merge the change",
            "waiting_on": full_wait,
        },
    ]
    [event] = batch["events"]
    assert any("`on_hold`" in batch["handling"][clause] for clause in event["handling"])

    written(
        leaf("task", "status", page_dir, held["id"], "running", "--text", "Building it")
    )
    write_handover(page_dir)
    assert waits() == {
        held["id"]: None,
        created["id"]: full_wait,
    }
    assert [item["id"] for item in comment_batch(page_dir)["on_hold"]] == [
        created["id"]
    ]

    written(leaf("task", "status", page_dir, held["id"], "done"))
    written(leaf("task", "status", page_dir, created["id"], "dropped"))
    assert "on_hold" not in comment_batch(page_dir)
    state = state_json(page_dir, "--all")
    assert {
        record["id"]: (record["state"], record["waiting_on"])
        for record in state["tasks"]
        if record["source"]["kind"] == "task"
    } == {held["id"]: ("ended", None), created["id"]: ("ended", None)}


def test_following_a_task_preserves_its_address_only_while_waiting(page_dir):
    """The agent picking up the wait gets both the reason and the exact address,
    even when the other page is unavailable."""
    stamp_version(page_dir)
    own_task = written(leaf("task", "create", page_dir, "page", "--title", "Ship it"))
    status = ("task", "status", page_dir, own_task["id"])
    peer = "other pages/review-the-release-candidate-for-production"
    hold = (*status, "on_hold", "--text", "Release review")
    follow = ("--follow", peer, "abc123de")
    address = {"page": str(page_dir.parent / peer), "task": "abc123de"}

    def task():
        return next(
            item
            for item in state_json(page_dir, "--all")["tasks"]
            if item["id"] == own_task["id"]
        )

    refused = leaf(*status, "waiting", *follow)
    assert refused.exit_code != 0 and "--follow" in refused.output

    # A pasted browser link would put its access key in the log and deliveries.
    link = "http://localhost:1234/?t=private-key"
    refused = leaf(*hold, "--follow", link, "abc123de")
    assert (
        refused.exit_code != 0
        and "private-key" not in (page_dir / EVENTS_FILE).read_text()
    )

    held = written(leaf(*hold, *follow))
    assert held["following"] == address
    waiting = task()
    [delivered_wait] = comment_batch(page_dir)["on_hold"]
    assert waiting["following"] == delivered_wait["following"] == address
    assert waiting["waiting_on"] == delivered_wait["waiting_on"] == "Release review"

    written(leaf(*status, "on_hold", "--text", "Review"))
    replaced = task()
    assert replaced["waiting_on"] == "Review" and not replaced.get("following")
    for args in (("running", "--text", "Preparing release"), ("done",)):
        written(leaf(*hold, *follow))
        written(leaf(*status, *args))
        assert not task().get("following")


@pytest.fixture
def task_log():
    """Real admission on literal markup, with equal timestamps and explicit voices."""
    page = ModelPage(PAGE)
    log = []

    def append(kind, *, session=None, **fields):
        event = contracts_model.admitted_event(
            page,
            log,
            {
                "kind": kind,
                "id": f"e{len(log) + 1}",
                "seq": len(log) + 1,
                "ts": "2026-10-12T12:00:00+00:00",
                "author": "agent",
                **({"session": session} if session is not None else {}),
                **fields,
            },
        )
        log.append(event)
        return event

    return append, log


def test_any_agent_session_can_end_a_task_another_started(task_log):
    """A start says who is at work, not who may end the task: a session that
    neither opened nor started it ends it."""
    append, log = task_log
    own_task = append("task", session="opener", subject={"kind": "page"}, title="Plan")
    append("start", session="worker", item=own_task["id"], text="Working")
    completed = append(
        "task_status", session="third", item=own_task["id"], state="failed"
    )
    [ended] = task_records.TaskReading(log).own_tasks
    assert (ended["state"], ended["outcome"]) == ("ended", "failed")
    assert ended["end"]["event"]["id"] == completed["id"]


WORK_PAGE = FLOW_PAGE.replace(
    '<lf-diagram id="flow">',
    '<lf-board id="rollout"><lf-column id="rollout-now" label="Now">\n'
    '  <lf-card id="rollout-card" label="Ship the rollout"><strong>Ship the rollout</strong> '
    "Check the fallback before cutover.</lf-card>\n"
    '</lf-column></lf-board>\n<lf-diagram id="flow">',
)


def test_a_widget_task_stands_on_any_live_widget_and_ends_with_task_status(
    page_dir,
):
    """A task stands on any live widget on the page, as on any other element.
    Stamping and dropping its widget both leave it open; `leaf task status … done` ends
    it."""
    claim_page(page_dir)
    (page_dir / "index.html").write_text(WORK_PAGE)
    stamp_version(page_dir)
    drawing = written(
        leaf("task", "create", page_dir, "flow", "--title", "Redraw the graph")
    )
    assert drawing["subject"] == {"kind": "widget", "id": "flow"}
    written(leaf("task", "status", page_dir, drawing["id"], "dropped", "--text", "No"))

    own_task = written(
        leaf("task", "create", page_dir, "rollout-card", "--title", "Check the rollout")
    )
    assert own_task["subject"] == {"kind": "widget", "id": "rollout-card"}
    assert own_task["revision"] == 1
    written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "running",
            "--text",
            "Checking the fallback",
        )
    )
    [served] = open_own_tasks(state_json(page_dir))
    assert served["start"]["text"] == "Checking the fallback"

    # An unrelated version and one that drops its card both leave the task open.
    (page_dir / "index.html").write_text(
        WORK_PAGE.replace("<title>t</title>", "<title>t · v2</title>")
    )
    assert stamp(page_dir, "Elsewhere").exit_code == 0
    assert [item["id"] for item in open_own_tasks(state_json(page_dir))] == [
        own_task["id"]
    ]
    (page_dir / "index.html").write_text(FLOW_PAGE)
    dropped = stamp(page_dir, "Card gone")
    assert dropped.exit_code == 0, dropped.output
    assert [item["id"] for item in open_own_tasks(state_json(page_dir))] == [
        own_task["id"]
    ]

    done = written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "done",
            "--text",
            "Rollout checked",
        )
    )
    assert (done["kind"], done["item"], done["state"], done["detail"]) == (
        "task_status",
        own_task["id"],
        "done",
        "Rollout checked",
    )
    assert open_own_tasks(state_json(page_dir)) == []
    ended = {
        item["id"]: item
        for item in task_records.TaskReading(
            events_model.read_events(page_dir)
        ).own_tasks
    }[own_task["id"]]
    assert (ended["state"], ended["outcome"], ended["end"]["detail"]) == (
        "ended",
        "done",
        "Rollout checked",
    )
    assert (
        own_task["id"]
        not in task_records.TaskReading(events_model.read_events(page_dir)).starts
    )


def test_a_handover_puts_down_every_start_before_it(page_dir):
    """A `handover` leaves feedback available without a task: every start
    written before it is put down. A started move goes back to where its delivery
    stands, and a started task stays open, waiting with no line. A start after the
    handover is in hand again."""
    claim_page(page_dir)
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Tighten it."},
    )
    own_task = written(
        leaf("task", "create", page_dir, "page", "--title", "Draft the plan")
    )
    written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "running",
            "--text",
            "Drafting the plan",
        )
    )
    written(
        leaf(
            "task",
            "status",
            page_dir,
            comment["id"],
            "running",
            "--text",
            "Tightening it",
        )
    )
    assert state_json(page_dir)["activity"]["state"] == "running"

    write_handover(page_dir)
    # The handover is the agent's own word: it asks the agent for nothing.
    handover = events_model.read_events(page_dir)[-1]
    assert (handover["kind"], handover["attention"]) == ("handover", False)
    state = state_json(page_dir)
    assert state["work_lists"]["questions"] == []
    assert state["activity"]["state"] not in {"running", "stalled"}
    assert [(item["state"], item["taken_in"]) for item in state["workflows"]] == [
        ("waiting", False)
    ]
    [served] = open_own_tasks(state)
    assert (served["id"], served["state"], served["start"]) == (
        own_task["id"],
        "waiting",
        None,
    )

    written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "running",
            "--text",
            "Drafting the second plan",
        )
    )
    state = state_json(page_dir)
    assert state["activity"]["detail"] == "Drafting the second plan"


def test_idle_refuses_over_an_open_task(page_dir):
    """Closing the page discharges no task: idle names each open one and how to end
    it, and goes through once they have ended."""
    stamp_version(page_dir)
    own_task = written(
        leaf("task", "create", page_dir, "page", "--title", "Add a glossary")
    )
    refused = leaf("page", "close", page_dir)
    assert refused.exit_code != 0
    assert f"1 open task: {own_task['id']} (Add a glossary)" in refused.output
    assert "leaf task status <page> <id> done" in refused.output
    written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "dropped",
            "--text",
            "not needed",
        )
    )
    written(leaf("page", "close", page_dir))


def test_a_start_on_a_widget_task_holds_the_moves_delivered_before_it(page_dir):
    """A task on a widget answers the moves on it: once started, the move the user
    made there reads Working and lets the turn that started it end over it. A move
    made after the start is not in hand."""
    claim_page(page_dir)
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="choice">', 1)
    )
    stamp_version(page_dir)
    pick = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    own_task = written(
        leaf("task", "create", page_dir, "choice", "--title", "Build the chosen plan")
    )
    start = written(
        leaf(
            "task",
            "status",
            page_dir,
            own_task["id"],
            "running",
            "--text",
            "Building flag first",
        )
    )
    [workflow] = state_json(page_dir)["workflows"]
    assert (workflow["input"], workflow["state"], workflow["detail"]) == (
        pick["id"],
        "running",
        "Building flag first",
    )
    assert [held["item"] for held in workflow["started_by"]] == [own_task["id"]]
    assert workflow["started_by"][0]["seq"] == start["seq"]

    later = append_command(
        page_dir,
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
    [workflow] = state_json(page_dir)["workflows"]
    assert (workflow["input"], workflow["state"], workflow["started_by"]) == (
        later["id"],
        "waiting",
        [],
    )


def test_a_start_line_is_one_sentence(page_dir):
    stamp_version(page_dir)
    own_task = written(
        leaf("task", "create", page_dir, "page", "--title", "Add a glossary")
    )
    for line in ("", "   ", "two\nlines"):
        refused = leaf(
            "task", "status", page_dir, own_task["id"], "running", "--text", line
        )
        assert refused.exit_code != 0
        assert "start event is invalid" in refused.output


def asking(page_dir):
    """Publish the fixture page with its question's widget named, so the question is open."""
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="choice">', 1)
    )
    stamp_version(page_dir)


def done(page_dir, own_task: str) -> tuple[int, dict]:
    """A Done on `own_task` posted to the browser's door, which takes none."""
    return endpoint_model.accept_event(
        page_dir, {"kind": "task_status", "item": own_task, "state": "done"}
    )


def test_the_browser_ends_no_task_or_question_outright(page_dir):
    """The browser can't end a task or a question outright: a task is the agent's
    to end, and a question ends only through its source, a widget's own controls
    or a reply in its thread."""
    asking(page_dir)
    mine = written(
        leaf("task", "create", page_dir, "page", "--title", "Add a glossary")
    )
    [item] = questions_on_user(state_json(page_dir))
    for own_task in (mine["id"], item["id"]):
        status, answer = done(page_dir, own_task)
        assert status == 400, answer
    refused = leaf(
        "task",
        "status",
        page_dir,
        item["id"],
        "running",
        "--text",
        "Answering it myself",
    )
    assert refused.exit_code != 0
    assert open_own_tasks(state_json(page_dir))[-1]["id"] == mine["id"]


def test_a_decision_ends_through_its_state_and_a_question_with_its_thread(page_dir):
    """A decision widget's question follows its state, and a question asked in a
    thread leaves Questions when the agent resolves its thread, as it does once the user
    answered elsewhere, without inventing their answer or listing it under Done, and
    a later reply in the thread doesn't bring it back. `task end` names only tasks,
    and refuses either question."""
    asking(page_dir)
    [item] = questions_on_user(state_json(page_dir))
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which colour?"},
    )
    question = written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, comment["id"]),
            "--text",
            "Warm or cool?",
            "--question",
        )
    )
    asked = f"message:{question['id']}"
    for identity in (item["id"], asked):
        for status_args in (("done", "--text", "In chat"), ("later",)):
            [refused] = command_findings(
                "task", "status", page_dir, identity, *status_args
            )
            assert refused.code == "unknown-task"
    assert kinds(state_json(page_dir)["work_lists"]["questions"]) == [
        ("question", item["id"]),
        ("question", asked),
    ]

    written(leaf("thread", "resolve", page_dir, question["id"]))
    # A later reply reopens the thread and brings back nothing the resolve ended.
    written(leaf("thread", "reply", page_dir, question["id"], "--text", "Warm it is."))
    state = state_json(page_dir)
    assert kinds(state["work_lists"]["questions"]) == [("question", item["id"])]
    [record] = [record for record in state["questions"] if record["id"] == asked]
    assert (record["state"], record["answer"], record["next_actor"]) == (
        "waiting",
        None,
        None,
    )
    served = page_state(page_dir)
    [view] = served["browser"]["views"].values()
    assert asked not in [row["id"] for row in view["work_lists"]["done"]]


def test_a_reply_clears_a_question_until_the_agent_reopens_it(page_dir):
    """The user's reply takes a step out of Questions at once, whatever it says, and its
    delivery names the step in `settled`. Where the reply only asked back, the agent's
    `--question <id>` returns the same item to Questions until their next reply answers
    it."""

    def questions():
        return kinds(state_json(page_dir)["work_lists"]["questions"])

    stamp_version(page_dir)
    asked = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Is it ready?"},
    )
    question = written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, asked["id"]),
            "--question",
            "--text",
            "Can you try the build on your phone?",
        )
    )
    item = f"message:{question['id']}"
    assert questions() == [("question", item)]

    said = append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": question["id"],
            "text": "Where do I get it?",
        },
    )
    assert questions() == []
    [batch] = freeze_events(page_dir, [said])["batches"]
    [delivered] = batch["events"]
    assert delivered["settled"] == [
        {"id": item, "text": "Can you try the build on your phone?"}
    ]
    assert any(
        "--question <id>" in batch["handling"][clause]
        for clause in delivered["handling"]
    )

    again = written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, said["id"]),
            "--question",
            item,
            "--text",
            "It is at /builds. Reply once it opens.",
        )
    )
    assert questions() == [("question", item)]
    [record] = [r for r in state_json(page_dir)["questions"] if r["id"] == item]
    assert record["message"] == again["id"]
    assert record["prompt"]["text"] == "Can you try the build on your phone?"

    append_command(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": again["id"],
            "text": "It opens.",
        },
    )
    assert questions() == []


def test_one_reply_reopens_each_question_the_users_message_answered(page_dir):
    """The user's message answers every question before it in its thread, so the
    agent's reply can reopen each that still stands, and they wait on the user
    again together."""
    stamp_version(page_dir)
    root = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Ready?"},
    )
    first = written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, root["id"]),
            "--question",
            "--text",
            "Can you try the build?",
        )
    )
    second = written(
        leaf(
            "thread",
            "reply",
            page_dir,
            first["id"],
            "--question",
            "--text",
            "And the docs preview?",
        )
    )
    said = append_command(
        page_dir,
        {"kind": "reply", "author": "user", "parent": second["id"], "text": "Where?"},
    )
    asked = [f"message:{first['id']}", f"message:{second['id']}"]
    [delivered] = freeze_events(page_dir, [said])["batches"][0]["events"]
    assert [question["id"] for question in delivered["settled"]] == asked
    written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, said["id"]),
            *[flag for question in asked for flag in ("--question", question)],
            "--text",
            "Both are under /previews. Can you try them?",
        )
    )
    state = state_json(page_dir)
    records = {record["id"]: record for record in state["questions"]}
    assert [(records[q]["state"], records[q]["next_actor"]) for q in asked] == [
        ("waiting", "user"),
        ("waiting", "user"),
    ]
    # One reply answers both, so they share the thread's row in Questions.
    assert len(state["work_lists"]["questions"]) == 1


def test_question_names_a_question_its_own_thread_asks(page_dir):
    """`--question <id>` takes the id a question keeps, from its own thread: a message
    that asked a question again has no id of its own to name, and neither has another
    thread's question, so the writer learns at once rather than putting nothing back in
    Questions. A message asks a new question or asks named ones again, so it can't do
    both."""

    def asked_in_a_thread(text):
        root = append_command(
            page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Ready?"},
        )
        return root, written(
            leaf(
                "thread",
                "reply",
                response_reference(page_dir, root["id"]),
                "--question",
                "--text",
                text,
            )
        )

    stamp_version(page_dir)
    _, elsewhere = asked_in_a_thread("Which store?")
    _, here = asked_in_a_thread("Which queue?")
    said = append_command(
        page_dir,
        {"kind": "reply", "author": "user", "parent": here["id"], "text": "What for?"},
    )
    reference = response_reference(page_dir, said["id"])
    [refused] = command_findings(
        "thread",
        "reply",
        reference,
        "--question",
        f"message:{elsewhere['id']}",
        "--text",
        "Which store?",
    )
    assert refused.code == "unasked-question"
    both = leaf(
        "thread",
        "reply",
        reference,
        "--question",
        "--question",
        f"message:{here['id']}",
        "--text",
        "Which queue?",
    )
    assert both.exit_code != 0
    assert "not both" in both.output
    again = written(
        leaf(
            "thread",
            "reply",
            reference,
            "--question",
            f"message:{here['id']}",
            "--text",
            "For sessions. Which queue?",
        )
    )
    [refused] = command_findings(
        "thread",
        "reply",
        page_dir,
        again["id"],
        "--question",
        f"message:{again['id']}",
        "--text",
        "Which queue, still?",
    )
    assert refused.code == "unasked-question"


def test_the_agent_ends_a_choice_the_user_answered_in_words(page_dir):
    """A choice sent in a reply stays the user's after they answer it in words, since
    no revision can write a thread widget's state. The delivery of their words names
    the choice in `waiting`, and the agent's resolve of the thread takes it out of
    Questions."""
    asking(page_dir)
    asked = append_command(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Which store?"},
    )
    written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, asked["id"]),
            "--question",
            "--text",
            "Which store should own sessions?\n\n"
            '<lf-options id="store">'
            '<lf-option id="store-account" label="Account store"><strong>Account store</strong></lf-option>'
            '<lf-option id="store-own" label="Their own store"><strong>Their own store</strong></lf-option>'
            "</lf-options>",
        )
    )
    said = append_command(
        page_dir,
        {"kind": "reply", "author": "user", "parent": asked["id"], "text": "Account."},
    )
    [delivered_words] = freeze_events(page_dir, [said])["batches"][0]["events"]
    [waiting] = delivered_words["waiting"]
    assert waiting["id"] == "widget:store"
    assert waiting["text"].startswith("Which store should own sessions?")
    # Their words hold the choice out of Questions until the agent answers, which
    # returns it.
    assert delivered_words["discussed"] == [waiting]
    written(
        leaf(
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, said["id"]),
            "--text",
            "Sessions stay in the account store.",
        )
    )
    questions = [item["id"] for item in state_json(page_dir)["work_lists"]["questions"]]
    assert "widget:store" in questions

    written(leaf("thread", "resolve", page_dir, "store"))
    state = state_json(page_dir)
    assert "widget:store" not in [
        item["id"] for item in state["work_lists"]["questions"]
    ]
    [record] = [item for item in state["questions"] if item["id"] == "widget:store"]
    assert (record["state"], record["next_actor"], record["answer"]) == (
        "waiting",
        None,
        None,
    )
    # The user's next words there are delivered with no question waiting on them.
    later = append_command(
        page_dir,
        {"kind": "reply", "author": "user", "parent": asked["id"], "text": "Thanks."},
    )
    [delivered_later] = freeze_events(page_dir, [later])["batches"][0]["events"]
    assert not delivered_later.get("waiting")


def test_a_start_names_the_exact_move_and_not_a_correction_after_it(page_dir):
    """`task start` takes the id a delivery names, which for a reply in a thread is
    that reply's id, and that move reads Working. A correction the user adds keeps its
    own receipt and stays owed, however often the agent restates the earlier start,
    until the agent starts or answers the correction itself (`started_by`)."""
    claim_page(page_dir)
    first = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "first", "author": "user", "text": "Use A."},
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": first["id"],
            "responds": first["id"],
            "text": "Which A?",
        },
    )
    answer = append_carried_log_record(
        page_dir,
        {"kind": "reply", "author": "user", "parent": first["id"], "text": "A1."},
    )
    [workflow] = owed_answers(page_dir)
    assert workflow["answer"]["parent"] == answer["id"]

    started = _start(page_dir, answer["id"], "Answering the comment")
    assert started.exit_code == 0, started.output
    record = json.loads(started.output.splitlines()[-1])
    assert (record["kind"], record["item"]) == ("start", answer["id"])
    [workflow] = page_state(page_dir)["workflows"]
    assert (workflow["input"], workflow["state"], workflow["detail"]) == (
        answer["id"],
        "running",
        "Answering the comment",
    )
    # The thread's answered root is no move the agent owes.
    assert _start(page_dir, first["id"], "Still on it").exit_code != 0

    correction = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": first["id"],
            "text": "Correction: use B.",
        },
    )
    assert _start(page_dir, answer["id"], "Still on it").exit_code == 0
    workflows = page_state(page_dir)["workflows"]
    assert [(item["input"], item["state"]) for item in workflows] == [
        (answer["id"], "running"),
        (correction["id"], "waiting"),
    ]
    newest = workflows[-1]
    assert newest["task"] == correction["id"]
    assert newest["started_by"] == []
    switched = _start(page_dir, correction["id"], "Switching to B")
    assert switched.exit_code == 0, switched.output
    [start] = next(
        item["started_by"]
        for item in page_state(page_dir)["workflows"]
        if item["input"] == correction["id"]
    )
    assert start["seq"] == json.loads(switched.output.splitlines()[-1])["seq"]


def test_a_start_on_a_page_move_holds_that_move_and_not_a_later_one(page_dir):
    """A start on a page widget's move holds that move; a later move on the widget,
    which supersedes it, is not in hand until the agent starts it."""
    claim_page(page_dir)
    version = page_dir / "index.html"
    version.write_text(PAGE.replace(PAGE_GROUP, '<lf-options id="choice">', 1))
    stamp_version(page_dir)
    chosen = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )

    result = _start(page_dir, chosen["id"], "Building the flag")

    assert result.exit_code == 0, result.output
    [workflow] = page_state(page_dir)["workflows"]
    assert (workflow["input"], workflow["subject"], workflow["state"]) == (
        chosen["id"],
        {"kind": "widget", "id": "choice"},
        "running",
    )
    later = append_command(
        page_dir,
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
    assert [
        (item["input"], item["state"], item["taken_in"])
        for item in page_state(page_dir)["workflows"]
        if item["input"] is not None
    ] == [(later["id"], "waiting", False)]


def test_a_start_is_one_log_record_read_at_the_status_and_the_move(
    page_dir, capsys, monkeypatch
):
    """`leaf task status PAGE ID running` writes one record, in the log rather than the
    status file: the page's status reads its line, and so does the receipt on the move
    it names, under the user's own words. A pickup leaves it running, a `waiting`
    declaration puts it down, and the move's answer ends it."""
    claim_page(page_dir)
    append_carried_log_record(
        page_dir, {"kind": "comment", "id": "c1", "author": "user", "text": "why?"}
    )
    [unowed] = command_findings(
        "task", "status", page_dir, "nope", "running", "--text", "reading the traces"
    )
    assert unowed.code == "unowed-start"
    assert _start(page_dir, "c1", "").exit_code != 0

    monkeypatch.setenv("LEAF_AGENT", "Trace reader")
    started = _start(page_dir, "c1", "reading the traces")
    assert started.exit_code == 0, started.output
    record = json.loads(started.output.splitlines()[-1])
    assert (record["item"], record["text"], record["agent"]) == (
        "c1",
        "reading the traces",
        "Trace reader",
    )
    live = page_state(page_dir)
    assert "claims" not in live
    [workflow] = live["workflows"]
    assert (workflow["state"], workflow["detail"], workflow["agent"]) == (
        "running",
        "reading the traces",
        "Trace reader",
    )
    assert live["activity"]["detail"] == "reading the traces"

    # A waiting line answers nothing on the thread, but it puts the start down: the
    # move is no longer in hand until the agent starts it again.
    write_handover(page_dir)
    assert [
        (item["state"], item["taken_in"]) for item in page_state(page_dir)["workflows"]
    ] == [("waiting", False)]
    assert _start(page_dir, "c1", "reading the traces").exit_code == 0

    # Nor does a pickup replace the start: it is a durable transport fact about the
    # exact user events.
    serving(page_dir, 1)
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
    state = page_state(page_dir)
    assert [
        (workflow["input"], workflow["state"], workflow["taken_in"])
        for workflow in state["workflows"]
    ] == [("c1", "running", True), ("c2", "waiting", False)]
    # The thread owes one answer, the newest input's, which no turn has taken in.
    assert state["activity"]["counts"] == {
        "running": 0,
        "waiting": 0,
        "stalled": 0,
        "undelivered": 1,
    }
    claim_page(page_dir)
    assert session_model.cmd_wait(page_dir) == 0
    delivered(capsys)
    *_, pickup = (
        e for e in events_model.read_events(page_dir) if e["kind"] == "pickup"
    )
    assert pickup["kind"] == "pickup"
    assert pickup["events"] == ["c1", "c2"]
    assert [
        (workflow["input"], workflow["state"], workflow["taken_in"])
        for workflow in page_state(page_dir)["workflows"]
    ] == [("c1", "running", True), ("c2", "waiting", True)]

    # The reply that answers the thread ends the start with the moves it answers.
    assert (
        leaf(
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, "c2"),
            "--text",
            "Because.",
        ).exit_code
        == 0
    )
    assert page_state(page_dir)["workflows"] == []


def test_a_recordless_receipt_from_a_stale_revision_waits_for_a_later_note(page_dir):
    """A completion move can arrive from a live revision after another is active.

    A version note older than the move cannot answer it. The agent can start the move
    all the same, and the next version that records it settles the move and ends the
    start with it.
    """
    work_page = PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>', 1)
    (page_dir / "index.html").write_text(work_page)
    stamp_version(page_dir)
    (page_dir / "index.html").write_text(
        work_page.replace("<title>t</title>", "<title>t · v2</title>")
    )
    advanced = stamp(page_dir, "Checked the surrounding plan")
    assert advanced.exit_code == 0, advanced.output

    # The user still has r1 open after r2 became active. That move is new work,
    # not something the earlier r2 note could already have answered.
    answer = append_command(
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
    before_state = page_state(page_dir)
    before_pickup = before_state["activity"]
    acknowledgments = before_state["workflows"]
    assert any(receipt["input"] == answer["id"] for receipt in acknowledgments)
    assert before_pickup["presence"] == "gone"
    assert before_pickup["counts"] == {
        "running": 0,
        "waiting": 0,
        "stalled": 0,
        "undelivered": 1,
    }
    assert [item["answer"] for item in owed_answers(page_dir)] == [
        {"kind": "status", "action": answer["id"]}
    ]

    claim = record_claim(page_dir)
    with transaction_model.PageTransaction(page_dir) as transaction:
        delivery_model.record_pickup(
            transaction,
            [answer],
            session=claim["id"],
            turn=claim["turn"],
        )
    after_pickup = activity_reading(page_dir)
    assert after_pickup["state"] == "running"
    assert [item["handling"] for item in after_pickup["answers"]] == [True]
    assert [item["input"] for item in owed_answers(page_dir)] == [answer["id"]]

    claimed = _start(page_dir, answer["id"], "checking the completed choice")
    assert claimed.exit_code == 0, claimed.output
    [working_receipt] = page_state(page_dir)["workflows"]
    assert working_receipt["state"] == "running"
    (page_dir / "index.html").write_text(
        work_page.replace("<title>t</title>", "<title>t · v3</title>")
    )
    stamped = stamp(page_dir, "Stamped revision without settling")
    assert stamped.exit_code == 0, stamped.output
    assert any(
        receipt["input"] == answer["id"]
        for receipt in page_state(page_dir)["workflows"]
    )
    settled = leaf("task", "status", page_dir, answer["id"], "done")
    assert settled.exit_code == 0, settled.output

    acknowledgments = page_state(page_dir)["workflows"]
    assert not any(receipt["input"] == answer["id"] for receipt in acknowledgments)


def test_a_start_is_settled_by_log_order_not_a_second_precision_clock(page_dir):
    """A reply can land in the same timestamp second as the start. The reply that
    answers the move ends the start by the log alone, without asking two equal
    wall-clock strings which happened first."""
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "why?"},
    )
    started = _start(page_dir, comment["id"], "checking")
    assert started.exit_code == 0, started.output
    start = json.loads(started.output.splitlines()[-1])

    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "responds": comment["id"],
            "text": "Because the retry won.",
            "ts": start["ts"],
        },
    )
    assert page_state(page_dir)["workflows"] == []


def test_reopening_a_thread_reveals_its_started_move(page_dir):
    """Resolution hides a thread's moves while reopening restores an unanswered one,
    still in hand under the start that named it."""
    claim_page(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "c1", "author": "user", "text": "why?"},
    )
    assert _start(page_dir, comment["id"], "checking").exit_code == 0
    append_carried_log_record(
        page_dir,
        {"kind": "resolve", "author": "agent", "thread": comment["id"]},
    )
    append_carried_log_record(
        page_dir,
        {"kind": "reopen", "author": "user", "thread": comment["id"]},
    )

    [workflow] = page_state(page_dir)["workflows"]
    assert (workflow["input"], workflow["state"]) == (comment["id"], "running")


def test_a_put_down_start_holds_no_input_in_hand(page_dir):
    """A `waiting` declaration puts down the start before it, so admission no longer
    counts the started move as work in hand: a later edit on its widget stays quiet,
    as it did before the start, and wakes nobody."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>",
            '<lf-draft id="draft"><pre>Blue room.</pre></lf-draft></section>',
        )
    )
    stamp_version(page_dir)

    def edit(text):
        return append_command(
            page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "draft",
                "verb": "edit",
                "detail": {"value": text},
                "answered": bool(text),
            },
        )

    first = edit("Green room.")
    assert not first["attention"]
    assert _start(page_dir, first["id"], "Reading the draft").exit_code == 0
    write_handover(page_dir)
    [workflow] = page_state(page_dir)["workflows"]
    assert (workflow["input"], workflow["state"], workflow["taken_in"]) == (
        first["id"],
        "waiting",
        False,
    )
    assert not edit("Red room.")["attention"]


def test_the_input_a_reply_answers_moves_to_its_lists_done():
    """A reply moves the record of the input it answers from Tasks to its Done,
    answered by the input's first answer in the log, whichever thread that answer
    stands in. The log can hold a second answer to the same input, which adds no row.
    Done reads the answer's instant as Leaf reads any timestamp it admits, a `z`
    suffix included."""
    from model_folds import leaf_page, served_reading

    reading = served_reading(
        leaf_page("Review", "<h1>Review</h1>"),
        (
            {"kind": "comment", "text": "Q"},
            {"kind": "comment", "text": "Another"},
            *(
                {
                    "kind": "reply",
                    "author": "agent",
                    "agent": "Agent",
                    "parent": parent,
                    "responds": "e1",
                    "text": text,
                    "ts": ts,
                }
                for parent, text, ts in (
                    ("e2", "First answer", "2026-10-13T10:00:00z"),
                    ("e1", "Second answer", "2026-10-13T11:00:00+00:00"),
                )
            ),
        ),
    )
    [view] = reading["browser"]["views"].values()
    records = {item["id"]: item for item in [*view["questions"], *view["tasks"]]}
    done = [
        (
            item["owner"],
            item["kind"],
            item["id"],
            item["thread"],
            records[item["id"]]["answer"]["event"]["id"],
            records[item["id"]]["answer"]["event"]["ts"],
        )
        for item in view["work_lists"]["done"]
    ]
    assert done == [("agent", "task", "e1", "e2", "e3", "2026-10-13T10:00:00z")]
    assert [item["id"] for item in view["work_lists"]["tasks"]] == ["e2"]


@pytest.mark.parametrize("route", ["open", "proactive", "addressed"])
def test_explicit_message_questions_need_no_html(page_dir, route):
    """Every author route atomically sends the question and puts it in Questions."""
    stamp_version(page_dir)
    if route == "open":
        command = ["thread", "create", page_dir]
        thread = None
    else:
        root = append_carried_log_record(
            page_dir,
            {
                "kind": "comment",
                "author": "user" if route == "addressed" else "agent",
                "revision": 1,
                "text": "Release notes",
            },
        )
        thread = root["id"]
        command = (
            ["thread", "reply", response_reference(page_dir, thread)]
            if route == "addressed"
            else ["thread", "reply", page_dir, thread]
        )
    message = written(
        leaf(
            *command,
            *(("--title", "Release environment") if route == "open" else ()),
            *("--question", "--text", "Which environment?"),
        )
    )
    identity = f"message:{message['id']}"
    state = state_json(page_dir)
    [item] = [item for item in state["questions"] if item["id"] == identity]
    assert item["source"] == {"kind": "message", "id": message["id"]}
    assert (item["thread"], item["message"], item["prompt"]) == (
        thread or message["id"],
        message["id"],
        {"text": "Which environment?", "target": None},
    )
    assert ("question", identity) in kinds(state["work_lists"]["questions"])
    assert "html" not in message
    answer = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "revision": 1,
            "parent": thread or message["id"],
            "text": "Staging.",
        },
    )
    [item] = [
        item
        for item in state_json(page_dir, "--all")["questions"]
        if item["id"] == identity
    ]
    assert standing_model.answered(item)
    assert item["answer"] == {
        "value": {"text": "Staging."},
        "event": {key: answer[key] for key in ("id", "kind", "seq", "ts", "author")},
    }


@pytest.mark.parametrize("attach_first", [True, False])
def test_thread_task_preserves_its_reaction_root(page_dir, attach_first):
    """A task keeps the thread a reaction opened when the user takes the reaction
    back, its place reading Deleted, and cannot attach after Undo removed it."""
    stamp_version(page_dir)
    root = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "emoji": "👍",
            "anchor": {"element": "plan"},
        },
    )
    task = {
        "kind": "task",
        "author": "agent",
        "subject": {"kind": "thread", "id": root["id"]},
        "title": "Check on a phone",
    }
    undo = {"kind": "undo", "author": "user", "undoes": root["id"]}
    if attach_first:
        opened = append_command(page_dir, task)
        append_command(page_dir, undo)
        [kept] = [
            thread
            for thread in served_thread(page_state(page_dir)["browser"])["threads"]
            if thread["id"] == root["id"]
        ]
        assert kept["msgs"][0]["withdrawn"]["was"] == "👍"
        # The thread stays a thread, so the agent may attach more work to it.
        append_command(page_dir, {**task, "title": "Check on a tablet"})
        assert opened["id"] in {
            item["id"] for item in state_json(page_dir)["work_lists"]["tasks"]
        }
    else:
        append_command(page_dir, undo)
        with pytest.raises(events_model.EventRefused, match="thread"):
            append_command(page_dir, task)


def test_questions_are_not_progress_or_user_authored(page_dir):
    """The admission boundary prevents unanswerable requests on non-agent messages."""
    stamp_version(page_dir)
    root = written(
        leaf(
            "thread", "create", page_dir, "--text", "Status", "--title", "Agent thread"
        )
    )
    before = events_model.read_events(page_dir)
    for extra in (
        {"author": "user"},
        {"ephemeral": True},
        {"task": "Work"},
        {"failure": "failed", "responds": root["id"]},
    ):
        with pytest.raises(events_model.EventRefused):
            append_command(
                page_dir,
                {
                    "kind": "reply",
                    "author": "agent",
                    "parent": root["id"],
                    "text": "Question?",
                    "question": True,
                    **extra,
                },
            )
    assert events_model.read_events(page_dir) == before


def test_task_state_machine_transitions_and_task_status(page_dir):
    """An open task can start, change state or end via `leaf task status`.
    - `running --text`: starts a waiting/later/on_hold task (promoting it to `waiting`)
    - `waiting` / `later`: moves its state (clearing any start or hold)
    - `on_hold --text`: parks in `on_hold` (clearing any start)
    - a `handover`: puts down only the start, preserving durable `later` and `on_hold`
    - `done` / `failed` / `dropped`: `ended` (refuses further transitions)
    - targeting an owed user update with non-`running` status fails with `update-status`."""
    claim_page(page_dir)
    stamp_version(page_dir)
    own_task = written(
        leaf("task", "create", page_dir, "page", "--title", "Cut over wake gate")
    )
    tid = own_task["id"]

    def reading():
        return task_records.TaskReading(events_model.read_events(page_dir))

    # Created with default `--status active` -> `waiting`.
    [served] = open_own_tasks(state_json(page_dir))
    assert (served["state"], served["waiting_on"]) == ("waiting", None)

    # CLI flag validation on `leaf task status` and `leaf task create`
    assert leaf("task", "status", page_dir, tid, "running").exit_code != 0
    assert leaf("task", "status", page_dir, tid, "on_hold").exit_code != 0
    assert (
        leaf("task", "status", page_dir, tid, "later", "--text", "nope").exit_code != 0
    )
    assert (
        leaf("task", "status", page_dir, tid, "waiting", "--text", "nope").exit_code
        != 0
    )
    for bad_create in (
        ("--status", "running"),
        ("--status", "on_hold"),
        ("--status", "waiting", "--text", "nope"),
        ("--status", "later", "--text", "nope"),
    ):
        assert (
            leaf(
                "task", "create", page_dir, "page", "--title", "Bad", *bad_create
            ).exit_code
            != 0
        )

    # waiting -> started
    written(
        leaf("task", "status", page_dir, tid, "running", "--text", "Editing wake.py")
    )
    assert open_own_tasks(state_json(page_dir))[0]["start"]["text"] == "Editing wake.py"

    # started -> on_hold (clears active start lease and sets waiting_on)
    held = written(
        leaf("task", "status", page_dir, tid, "on_hold", "--text", "PR review")
    )
    assert (held["kind"], held["item"], held["state"], held["waiting_on"]) == (
        "task_status",
        tid,
        "on_hold",
        "PR review",
    )
    assert tid not in reading().starts
    [served] = open_own_tasks(state_json(page_dir))
    assert (served["state"], served["waiting_on"], served["start"]) == (
        "on_hold",
        "PR review",
        None,
    )

    # on_hold -> on_hold updates the reason; a `handover` leaves it on_hold
    written(leaf("task", "status", page_dir, tid, "on_hold", "--text", "CI green"))
    write_handover(page_dir)
    assert open_own_tasks(state_json(page_dir))[0]["waiting_on"] == "CI green"

    # on_hold -> later clears waiting_on; a `handover` leaves it in later
    deferred = written(leaf("task", "status", page_dir, tid, "later"))
    assert (deferred["kind"], deferred["item"], deferred["state"]) == (
        "task_status",
        tid,
        "later",
    )
    assert "waiting_on" not in deferred
    write_handover(page_dir)
    [served] = open_own_tasks(state_json(page_dir))
    assert (served["state"], served["waiting_on"]) == ("later", None)

    # later -> waiting
    written(leaf("task", "status", page_dir, tid, "waiting"))
    assert open_own_tasks(state_json(page_dir))[0]["state"] == "waiting"

    # waiting -> later -> started promotes back to waiting and acquires a start lease
    written(leaf("task", "status", page_dir, tid, "later"))
    written(leaf("task", "status", page_dir, tid, "running", "--text", "Merging now"))
    [served] = open_own_tasks(state_json(page_dir))
    assert (served["state"], served["waiting_on"], served["start"]["text"]) == (
        "running",
        None,
        "Merging now",
    )

    # started -> waiting on a `handover` (puts down start lease)
    write_handover(page_dir)
    [served] = open_own_tasks(state_json(page_dir))
    assert (served["state"], served["start"]) == ("waiting", None)

    # waiting -> closed (terminal): further `task status` calls are refused
    written(leaf("task", "status", page_dir, tid, "done", "--text", "Merged"))
    assert not reading().open_own_tasks
    assert (
        leaf("task", "status", page_dir, tid, "on_hold", "--text", "X").exit_code != 0
    )
    assert leaf("task", "status", page_dir, tid, "later").exit_code != 0
    assert (
        leaf("task", "status", page_dir, tid, "running", "--text", "X").exit_code != 0
    )
    assert (
        leaf("task", "status", page_dir, "missing1", "on_hold", "--text", "X").exit_code
        != 0
    )

    # Targeting an owed user update with non-`running` status fails with `update-status`
    # and names its id so the suggested `running` command succeeds as-is.
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Follow up later"},
    )
    for bad_status in ("later", "waiting", "done"):
        [finding] = command_findings(
            "task", "status", page_dir, comment["id"], bad_status
        )
        assert finding.code == "update-status"
        assert f"leaf task status <page> {comment['id']} running" in str(finding)

    # Presses on page widgets accept `running` and `done`, refuse other states with `update-status`, and refuse already-settled or superseded
    # picks with `unowed-update`.
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice">', 1)
    )
    stamp_version(page_dir, "Ask for a pick")
    first_pick = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 2,
            "widget": "plan-choice",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    second_pick = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 2,
            "widget": "plan-choice",
            "verb": "choose",
            "detail": {"value": ["backfill-first"]},
            "answered": True,
        },
    )
    [superseded] = command_findings(
        "task", "status", page_dir, first_pick["id"], "done"
    )
    assert superseded.code == "unowed-update"
    for bad_status in ("later", "waiting", "failed", "dropped"):
        [finding] = command_findings(
            "task", "status", page_dir, second_pick["id"], bad_status
        )
        assert finding.code == "update-status"
        assert f"leaf task status <page> {second_pick['id']} done" in str(finding)
    settled = written(
        leaf(
            "task",
            "status",
            page_dir,
            second_pick["id"],
            "done",
            "--text",
            "Applied backfill-first",
        )
    )
    assert (settled["kind"], settled["item"], settled["state"], settled["detail"]) == (
        "task_status",
        second_pick["id"],
        "done",
        "Applied backfill-first",
    )
    [double_settled] = command_findings(
        "task", "status", page_dir, second_pick["id"], "done"
    )
    assert double_settled.code == "unowed-update"

    # `reply --task --later` starts in `later`; moving to `on_hold` flows into delivery
    # `on_hold`; `running` clears `on_hold`; `done` closes and clears active start.
    reply_todo = written(
        leaf(
            "thread",
            "reply",
            response_reference(page_dir, comment["id"]),
            "--text",
            "Queued it for later.",
            "--task",
            "Follow up after review",
            "--later",
        )
    )
    rtid = reply_todo["id"]
    assert reply_todo["task"]["state"] == "later"
    written(
        leaf("task", "status", page_dir, rtid, "on_hold", "--text", "Upstream merge")
    )
    follow = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Ping"},
    )
    with transaction_model.PageTransaction(page_dir) as txn:
        batch = delivery_model.batch_data(page_dir, txn, [follow])
    assert batch["on_hold"] == [
        {"id": rtid, "text": "Follow up after review", "waiting_on": "Upstream merge"}
    ]
    written(
        leaf("task", "status", page_dir, rtid, "running", "--text", "Finishing in v2")
    )
    assert rtid in reading().starts
    with transaction_model.PageTransaction(page_dir) as txn:
        assert "on_hold" not in delivery_model.batch_data(page_dir, txn, [follow])
    written(leaf("task", "status", page_dir, rtid, "done", "--text", "Landed"))
    assert not reading().open_own_tasks
    assert rtid not in reading().starts


def test_task_status_starts_an_update_and_reports_ended_task_on_start(page_dir):
    """`leaf task status ... running` takes an update's task by the id `leaf page state`
    gives its record, and starting an already-ended task returns `ended-task` rather
    than `unowed-start`."""
    stamp_version(page_dir)
    own_task = written(leaf("task", "create", page_dir, "page", "--title", "Ship fix"))
    tid = own_task["id"]
    written(leaf("task", "status", page_dir, tid, "done", "--text", "Done"))

    [ended_finding] = command_findings(
        "task", "status", page_dir, tid, "running", "--text", "Again"
    )
    assert ended_finding.code == "ended-task"
    assert "already ended (done)" in str(ended_finding)

    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Fix this"},
    )
    started = written(
        leaf(
            "task",
            "status",
            page_dir,
            comment["id"],
            "running",
            "--text",
            "Investigating",
        )
    )
    assert started["kind"] == "start" and started["item"] == comment["id"]


def test_coalesced_page_batch_refuses_older_unit_naming_batch_head():
    """When two owed units on one page widget coalesce onto the newest action's
    record, settling with the older unit's id returns `update-status` naming the
    batch head rather than thread-reply advice."""
    board = (
        '<lf-board id="q">'
        '<lf-column id="todo" label="To do">'
        '<lf-card id="c-a" label="Card A">Card A</lf-card>'
        '<lf-card id="c-b" label="Card B">Card B</lf-card>'
        "</lf-column>"
        '<lf-column id="done" label="Done"></lf-column>'
        "</lf-board>"
    )
    page = ModelPage(
        PAGE.replace("</section>", f"{board}</section>"),
        registry=queue_board_registry(model_layer()),
    )
    log: list[dict] = []

    def admit(command: dict) -> dict:
        event = contracts_model.admitted_event(
            page,
            log,
            {
                "id": f"e{len(log) + 1}",
                "seq": len(log) + 1,
                "ts": "2026-10-12T12:00:00+00:00",
                **command,
            },
        )
        log.append(event)
        return event

    first = admit(
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "q",
            "verb": "move",
            "detail": {"unit": "c-a", "value": "done", "rank": "i"},
            "answered": True,
        }
    )
    second = admit(
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "q",
            "verb": "move",
            "detail": {"unit": "c-b", "value": "done", "rank": "q"},
            "answered": True,
        }
    )
    with pytest.raises(Rejected) as refused:
        admit(
            {
                "kind": "task_status",
                "author": "agent",
                "item": first["id"],
                "state": "done",
            }
        )
    [finding] = refused.value.findings
    assert finding.code == "update-status"
    assert f"leaf task status <page> {second['id']} done" in str(finding)
    assert "reply" not in str(finding)
    settled = admit(
        {
            "kind": "task_status",
            "author": "agent",
            "item": second["id"],
            "state": "done",
        }
    )
    assert settled["item"] == second["id"]


def test_task_gates_cli_and_admission_contract(page_dir):
    """`--gates widget:<id>` on `thread reply --task`, `task create`, and `task status`
    gates named widget questions out of Questions until the task ends, and refuses
    unknown, bare, or non-widget ids."""
    markup = (
        '<lf-group id="grp-a" label="Pick A">'
        '<lf-options id="decide-a">'
        '<lf-option id="a1">One</lf-option>'
        '<lf-option id="a2">Two</lf-option>'
        "</lf-options>"
        "</lf-group>"
        '<lf-group id="grp-b" label="Pick B">'
        '<lf-options id="decide-b">'
        '<lf-option id="b1">Yes</lf-option>'
        '<lf-option id="b2">No</lf-option>'
        "</lf-options>"
        "</lf-group>"
    )
    from model_folds import leaf_page

    (page_dir / "index.html").write_text(leaf_page("Two decisions", markup))
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "grp-a"},
            "text": "Audit this first.",
        },
    )
    ref = response_reference(page_dir, comment["id"])

    # CLI usage guards: `--gates` requires `--task` and is forbidden with `--no-reply`.
    assert (
        leaf(
            "thread",
            "reply",
            ref,
            "--done",
            "--gates",
            "widget:decide-a",
            "--text",
            "Done",
        ).exit_code
        != 0
    )
    assert (
        leaf(
            "thread", "reply", ref, "--no-reply", "--gates", "widget:decide-a"
        ).exit_code
        != 0
    )

    # Admission refuses bare widget ids, unknown widget ids, and non-widget prefixes
    # on both `task create` and `thread reply --task`.
    [bare_finding] = command_findings(
        "task", "create", page_dir, "page", "--title", "Audit", "--gates", "decide-a"
    )
    assert bare_finding.code == "unknown-gate-target"
    [reply_bare_finding] = command_findings(
        "thread",
        "reply",
        ref,
        "--task",
        "Audit",
        "--gates",
        "decide-a",
        "--text",
        "Auditing.",
    )
    assert reply_bare_finding.code == "unknown-gate-target"
    [non_widget_finding] = command_findings(
        "task", "create", page_dir, "page", "--title", "Audit", "--gates", "message:x"
    )
    assert non_widget_finding.code == "unknown-gate-target"

    # Reply with `--task --on-hold --gates widget:decide-a` gates only decide-a, and
    # moving the lane without `--gates` preserves it while `--gates` on `done` is refused.
    replied = written(
        leaf(
            "thread",
            "reply",
            ref,
            "--task",
            "Audit A",
            "--on-hold",
            "subagent auditing",
            "--gates",
            "widget:decide-a",
            "--text",
            "Subagent is auditing A.",
        )
    )
    assert replied["task"]["gates"] == ["widget:decide-a"]
    assert [row["id"] for row in state_json(page_dir)["work_lists"]["questions"]] == [
        "widget:decide-b"
    ]
    written(leaf("task", "status", page_dir, replied["id"], "later"))
    assert [row["id"] for row in state_json(page_dir)["work_lists"]["questions"]] == [
        "widget:decide-b"
    ]
    assert (
        leaf(
            "task",
            "status",
            page_dir,
            replied["id"],
            "done",
            "--gates",
            "widget:decide-a",
        ).exit_code
        != 0
    )
    written(leaf("task", "status", page_dir, replied["id"], "done", "--text", "Posted"))

    # `task create --status later --gates widget:decide-b` gates decide-b.
    created = written(
        leaf(
            "task",
            "create",
            page_dir,
            "page",
            "--title",
            "Defer B",
            "--status",
            "later",
            "--gates",
            "widget:decide-b",
        )
    )
    assert created["gates"] == ["widget:decide-b"]
    assert [row["id"] for row in state_json(page_dir)["work_lists"]["questions"]] == [
        "widget:decide-a"
    ]


def test_task_status_adds_a_gate_to_a_task_a_reply_opened(page_dir):
    """A `--task` reply without `--gates` answers a thread that was gating a widget
    decision, so the decision is back in Questions; `leaf task status ... --gates`
    puts it behind the task already open."""
    markup = (
        '<lf-group id="grp-m1" label="Pick M1">'
        '<lf-options id="decide-m1">'
        '<lf-option id="a">Ship</lf-option>'
        '<lf-option id="b">Hold</lf-option>'
        "</lf-options>"
        "</lf-group>"
    )
    from model_folds import leaf_page

    (page_dir / "index.html").write_text(leaf_page("M1", markup))
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "grp-m1"},
            "text": "Have a subagent review this process.",
        },
    )
    ref = response_reference(page_dir, comment["id"])

    result = leaf(
        "thread",
        "reply",
        ref,
        "--task",
        "Review process",
        "--on-hold",
        "subagent auditing",
        "--text",
        "Subagent is reviewing.",
    )
    replied = written(result)
    assert [row["id"] for row in state_json(page_dir)["work_lists"]["questions"]] == [
        "widget:decide-m1"
    ]

    # Running `task status ... on-hold --text ... --gates widget:decide-m1` attaches
    # the gate to the existing task without opening a second one.
    updated = written(
        leaf(
            "task",
            "status",
            page_dir,
            replied["id"],
            "on_hold",
            "--text",
            "subagent auditing",
            "--gates",
            "widget:decide-m1",
        )
    )
    assert updated["gates"] == ["widget:decide-m1"]
    state = state_json(page_dir)
    assert state["work_lists"]["questions"] == []
    assert [item["id"] for item in open_own_tasks(state)] == [replied["id"]]
    by_id = {item["id"]: item for item in state["tasks"]}
    assert by_id[replied["id"]]["gates"] == ["widget:decide-m1"]


def test_thread_reply_task_running_and_task_create_status_mirror(page_dir):
    """`leaf thread reply --task ... --running LINE` starts the task it opens
    atomically in the same transaction; `leaf task create --status
    active|running|later|on-hold` + `--text` mirrors `leaf task status` 1-for-1 and
    rolls back atomically if `start` is refused."""
    claim_page(page_dir)
    markup = (
        '<lf-group id="grp-r" label="Pick R">'
        '<lf-options id="decide-r">'
        '<lf-option id="r1">Ship</lf-option>'
        '<lf-option id="r2">Wait</lf-option>'
        "</lf-options>"
        "</lf-group>"
    )
    from model_folds import leaf_page

    (page_dir / "index.html").write_text(leaf_page("Running flags", markup))
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Rebuild it."},
    )
    ref = response_reference(page_dir, comment["id"])

    # CLI validation on `thread reply --running`
    for bad in (
        ("--done", "--running", "Working", "--text", "Done."),
        ("--task", "Build", "--running", "Go", "--later", "--text", "On it."),
        (
            "--task",
            "Build",
            "--running",
            "Go",
            "--on-hold",
            "CI",
            "--text",
            "On it.",
        ),
    ):
        assert leaf("thread", "reply", ref, *bad).exit_code == 2, bad

    # Multiline `--running` fails admission atomically (no orphan reply appended).
    before = events_model.read_events(page_dir)
    multiline = leaf(
        "thread",
        "reply",
        ref,
        "--task",
        "Rebuild chart",
        "--running",
        "Line one\nLine two",
        "--text",
        "Starting now.",
    )
    assert multiline.exit_code != 0
    assert events_model.read_events(page_dir) == before

    # Valid `--task --running` appends `reply` + `start` atomically.
    started_reply = written(
        leaf(
            "thread",
            "reply",
            ref,
            "--task",
            "Rebuild chart",
            "--running",
            "Parsing series",
            "--text",
            "Starting now.",
        )
    )
    events = events_model.read_events(page_dir)
    assert [e["kind"] for e in events[-2:]] == ["reply", "start"]
    assert (events[-1]["item"], events[-1]["text"]) == (
        started_reply["id"],
        "Parsing series",
    )
    by_id = {rec["id"]: rec for rec in open_own_tasks(state_json(page_dir))}
    assert (
        by_id[started_reply["id"]]["state"],
        by_id[started_reply["id"]]["start"]["text"],
    ) == ("running", "Parsing series")

    # Old `--later` / `--on-hold` flags on `task create` are removed.
    assert (
        leaf("task", "create", page_dir, "page", "--title", "Old", "--later").exit_code
        == 2
    )
    assert (
        leaf(
            "task", "create", page_dir, "page", "--title", "Old", "--on-hold", "CI"
        ).exit_code
        == 2
    )

    # Multiline `--status running --text` on `task create` appends neither `task` nor `start`.
    before_create = events_model.read_events(page_dir)
    bad_create = leaf(
        "task",
        "create",
        page_dir,
        "page",
        "--title",
        "Build index",
        "--status",
        "running",
        "--text",
        "First\nSecond",
    )
    assert bad_create.exit_code != 0
    assert events_model.read_events(page_dir) == before_create

    # Valid `task create --status running --text ... --gates widget:decide-r` appends `task` + `start` atomically.
    created = written(
        leaf(
            "task",
            "create",
            page_dir,
            "page",
            "--title",
            "Build index",
            "--status",
            "running",
            "--text",
            "Scanning files",
            "--gates",
            "widget:decide-r",
        )
    )
    events = events_model.read_events(page_dir)
    assert [e["kind"] for e in events[-2:]] == ["task", "start"]
    assert (events[-1]["item"], events[-1]["text"]) == (created["id"], "Scanning files")
    state = state_json(page_dir)
    assert state["work_lists"]["questions"] == []
    by_id = {rec["id"]: rec for rec in open_own_tasks(state)}
    assert (by_id[created["id"]]["state"], by_id[created["id"]]["start"]["text"]) == (
        "running",
        "Scanning files",
    )


def test_task_status_running_with_gates(page_dir):
    """`leaf task status ... running --text LINE --gates widget:<id>` writes
    `task_status` and `start` atomically, preserves the gates across later `running`
    updates, rolls back if `start` is refused, and refuses update tasks."""
    claim_page(page_dir)
    markup = (
        '<lf-group id="grp-rg" label="Pick RG">'
        '<lf-options id="decide-rg">'
        '<lf-option id="a">Ship</lf-option>'
        '<lf-option id="b">Hold</lf-option>'
        "</lf-options>"
        "</lf-group>"
    )
    from model_folds import leaf_page

    (page_dir / "index.html").write_text(leaf_page("Running gates", markup))
    stamp_version(page_dir)
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "grp-rg"},
            "text": "Rework this first.",
        },
    )
    task = written(
        leaf(
            "task",
            "create",
            page_dir,
            "page",
            "--title",
            "Rework",
            "--status",
            "waiting",
        )
    )

    # An invalid start line with --gates rolls back both events atomically.
    before = events_model.read_events(page_dir)
    bad = leaf(
        "task",
        "status",
        page_dir,
        task["id"],
        "running",
        "--text",
        "Line 1\nLine 2",
        "--gates",
        "widget:decide-rg",
    )
    assert bad.exit_code != 0
    assert events_model.read_events(page_dir) == before

    # Update tasks cannot hold gates, so running --gates on one is refused atomically.
    bad_update = leaf(
        "task",
        "status",
        page_dir,
        comment["id"],
        "running",
        "--text",
        "Checking",
        "--gates",
        "widget:decide-rg",
    )
    assert bad_update.exit_code != 0
    assert events_model.read_events(page_dir) == before

    # Valid running --gates appends task_status + start atomically and hides the widget.
    started = written(
        leaf(
            "task",
            "status",
            page_dir,
            task["id"],
            "running",
            "--text",
            "Prototyping options",
            "--gates",
            "widget:decide-rg",
        )
    )
    assert started["kind"] == "start"
    events = events_model.read_events(page_dir)
    assert [e["kind"] for e in events[-2:]] == ["task_status", "start"]
    state = state_json(page_dir)
    assert state["work_lists"]["questions"] == []
    by_id = {rec["id"]: rec for rec in open_own_tasks(state)}
    assert by_id[task["id"]]["state"] == "running"
    assert by_id[task["id"]]["start"]["text"] == "Prototyping options"
    assert by_id[task["id"]]["gates"] == ["widget:decide-rg"]

    # A follow-up running update without --gates keeps the existing gates intact.
    written(
        leaf(
            "task",
            "status",
            page_dir,
            task["id"],
            "running",
            "--text",
            "Running tests",
        )
    )
    after = state_json(page_dir)
    assert after["work_lists"]["questions"] == []
    assert {rec["id"]: rec for rec in open_own_tasks(after)}[task["id"]]["gates"] == [
        "widget:decide-rg"
    ]
