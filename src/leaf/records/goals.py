"""Goals: the agent's own tasks that other records were opened under.

A record names the own task it belongs to in the event that opens it, as `parent_task`:
a `task` event, a reply that owes work, or a message that asks the user something, in
words or through a widget in it. The task named is a goal, and the records under it are
its steps, in the order they opened (`goal_steps`). A step that is a task can have steps
of its own. The log's field isn't `parent`, which on a reply is the message it answers.

The link is written with the record, since agents seldom ran a second command that filed
it, and it is an id, so two goals never merge or split on a spelling. The user chose this
over an outline of the page's records kept in an event of its own, and over free
metadata a session names as it likes.

A goal owns nothing under it. Each step keeps its own owner, rules and end, so ending a
goal ends no step, and a step may open under a goal that has ended. Admission
(`parent_task_error`) takes only an own task the log already holds, so no chain of
parents comes round to itself.

A goal still open reads itself and the open records under it, however deep, as any place
holding several records does (`standing.leading`): the user's move first, then the
strongest of the agent's. `leading` on the goal names the record that speaks for it, and
is None where the goal speaks for itself (`goal_leads`). A goal nobody has started that
one of its steps speaks for only waits on that step (`waits_on_step`), so it is on
neither list, wakes nobody and is no work of the page's own: the step says all that.
Once its last open step ends, it is the agent's again, to end or to go on with.

A widget's question is opened by markup rather than by an event, so the widget names the
goal itself, in its `goal` attribute (`$attributes` in `browser/registry.json`). In a
message, that stands in place of the message's `parent_task`. The log doesn't say when
markup first asked, so these steps come after the ones events opened, in the page's
order.

The browser draws the goals and their steps as the plan (`state/work-list-api.ts`,
`planAtom`).

Experimental, like tasks and the lists; nothing outside this repository depends on it.
"""

from collections.abc import Mapping

from leaf.base.findings import Finding
from leaf.base.standing import leading
from leaf.records.tasks import opens_own_task
from leaf.source.registry.contract import GOAL_ATTRIBUTE


def parent_task_error(event: dict, readings) -> Finding | None:
    """Why the append door refuses the `parent_task` an event names, or None."""
    parent = event.get("parent_task")
    if parent is None or any(task["id"] == parent for task in readings.log.own_tasks):
        return None
    return Finding("unknown-parent-task", values={"parent": parent})


def goal_steps(
    events: list, questions: list[dict], widgets: Mapping[str, dict]
) -> dict[str, list[str]]:
    """Each goal's steps, by its id: the ids of the records opened under it, in the
    order they opened, then those of the questions whose widgets name it. `questions`
    are the page's questions; one a message asks opened with the message that first
    asked it. `widgets` holds each asking widget's record by its id."""
    asked: dict[str, list[str]] = {}
    named: list[tuple[str, str]] = []
    for question in questions:
        source = question["source"]
        message = question["message"]
        if source["kind"] == "message":
            message = source["id"]
        elif goal := widgets[source["id"]]["attrs"].get(GOAL_ATTRIBUTE):
            named.append((goal, question["id"]))
            continue
        if message is not None:
            asked.setdefault(message, []).append(question["id"])
    steps: dict[str, list[str]] = {}
    for event in events:
        if "parent_task" in event:
            task = [event["id"]] if opens_own_task(event) else []
            steps.setdefault(event["parent_task"], []).extend(
                [*task, *asked.get(event["id"], [])]
            )
    for goal, question_id in named:
        steps.setdefault(goal, []).append(question_id)
    return steps


def goal_leads(steps: dict[str, list[str]], records: list[dict]) -> dict[str, str]:
    """The id of the record under each open goal that speaks for it, for each one that
    doesn't speak for itself. `records` are the open own tasks and the questions, as
    `activity` stands them."""
    speaks = {record["id"]: record for record in records}
    leads = {}
    # A goal is a step of the one above it before it has steps itself, so from the last
    # each is read after every goal under it, and hands on the record that speaks for it.
    for goal, under in reversed(steps.items()):
        own = speaks.get(goal)
        lead = leading([speaks[each] for each in (goal, *under) if each in speaks])
        if lead is None:
            continue
        speaks[goal] = lead
        if own is not None and lead is not own:
            leads[goal] = lead["id"]
    return leads


def waits_on_step(record: dict) -> bool:
    """Whether `record` is a goal nobody has started that one of its steps speaks for."""
    return record["state"] == "waiting" and record.get("leading") is not None
