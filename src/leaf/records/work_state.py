"""Semantic work with the live claim/turn evidence used by every transport.

The durable reading remains separate from activity's liveness.
Delivery and status never need browser serialization or history: they read
it from the page directory (`presence.read_work`). A serving context holds this
result once (`served_state.context.PageRead`); its browser selects the same objects.
"""

from datetime import datetime
from typing import NamedTuple

from leaf.base.standing import strength
from leaf.log.events import updates_to_answer
from leaf.log.projection import ThreadMarkupReading
from leaf.records.activity import (
    Turn,
    canonical_activity,
    claimant_turn,
)
from leaf.records.work_reading import WorkReading, page_work


class WorkState(NamedTuple):
    """`tasks` are what only the page's log and claim decide, standing as `activity`
    reads them: each update's task, and each of the agent's own, open or ended. A view adds the
    questions its own document and frozen threads ask. `answers` are the answers the
    agent owes on the open update tasks (`activity.canonical_activity`)."""

    durable: WorkReading
    activity: dict
    workflows: list[dict]
    tasks: list[dict]
    presence: dict
    # The claimant's turn as activity reads it (`activity.claimant_turn`), used to
    # check whether saved source edits have been handed over (`activity.source_handed_over`).
    turn: Turn

    @property
    def answers(self) -> list[dict]:
        return self.activity["answers"]

    @property
    def answer_by_input(self) -> dict[str, dict]:
        """The answer address of each input that owns one (`tasks.answer_address`).
        An input a newer one in its thread covers opens no task and owns none."""
        return {item["input"]: item["answer"] for item in self.answers}

    def reply_owed(self, thread: str) -> dict | None:
        """The thread's one reply address, even when a later pick on a widget in
        the thread supersedes the message it answers (`workflows.handed_over`)."""
        names = self.durable.thread.thread_by_name
        return next(
            (
                answer
                for item in self.answers
                if (answer := item["answer"])["kind"] == "reply"
                and names[answer["parent"]] == thread
            ),
            None,
        )

    def activity_state(self) -> dict:
        """The combined presence and activity reading that `activity`'s queries of
        what the agent owes (`blocking_answers`, `turn_answers`, `answers_left`,
        `due_own_tasks`, `in_hand`, `marked_running`) take."""
        return {**self.presence, "activity": self.activity}


def lined(threads: dict[str, dict]) -> dict[str, str]:
    """The user's turns the agent owes an answer in `threads` (`events.updates_to_answer`)
    that a progress message of the agent's came after, as the line a line fork posts
    (`forks.py`), each with when the newest such line was said: those older than the
    newest the agent hasn't taken back in their thread, until the agent answers them.
    `activity` reads each as at work while its delivery stands, dated by that line."""
    found: dict[str, str] = {}
    for thread in threads.values():
        owed = updates_to_answer(thread)
        if not owed:
            continue
        working = max(
            (
                message
                for message in thread["msgs"]
                if message["author"] == "agent"
                and message.get("ephemeral")
                and "withdrawn" not in message
            ),
            key=lambda message: message["seq"],
            default=None,
        )
        if working is not None:
            found.update(
                (turn["id"], working["ts"])
                for turn in owed
                if turn["seq"] < working["seq"]
            )
    return found


def served_workflows(
    workflows: list[dict], thread_reading: ThreadMarkupReading, records: dict
) -> list[dict]:
    """The page's workflows as the browser and `page state` read them, strongest
    first, each stamped with the thread it stands in: a thread input's own, a widget
    in a message's thread, or null for a page widget. Whose turn the thread
    is reads the records in it, which `records` (`workflows.handed_over`) holds.

    The order is the one comparator: an update handed back to the user first (its
    record's next actor), then where it stands (`standing.strength`), then the newer
    input. Whatever shows one workflow of several, a message's receipt or a work
    list's row, takes the first. A reader that selects keeps the order; the browser
    places its own unresolved sends against it."""
    by_id = {record["id"]: record for record in records["all"]}
    for workflow in workflows:
        workflow["thread"] = thread_reading.subject_thread(workflow["subject"])

    def order(workflow: dict) -> tuple:
        record = by_id.get(workflow["task"])
        return (
            record is not None and record["next_actor"] == "user",
            strength(workflow),
            workflow["seq"],
        )

    return sorted(workflows, key=order, reverse=True)


def work_state(
    page_dir,
    events,
    source,
    revision,
    present,
    now,
) -> WorkState:
    """Fold exact admitted inputs, then enrich once with claim evidence."""
    durable = page_work(events, source, revision) if source else WorkReading(events, {})
    moment = datetime.fromisoformat(now)
    turn = claimant_turn(present, events, moment)
    activity = canonical_activity(
        page_dir,
        present,
        durable,
        moment,
        turn,
        # With no live claimant, no progress message speaks for the page.
        # TODO(2026-12-12): a line fork's progress message marks its update On it before
        # any turn has taken the message in, and for about 5% of lined messages the
        # pickup comes past `PICKUP_GRACE`, so the label steps back to "Still queued"
        # before reading On it again. Revisit with the progress message and fork work
        # (Max, work-state-check page).
        on_it=lined(durable.threads)
        if source and present["session_alive"] is True
        else {},
    )
    workflows = (
        served_workflows(activity["workflows"], durable.thread, durable.updates)
        if source
        else activity["workflows"]
    )
    # An open own task stands where `activity` read it; one a widget in a message opened
    # stands in that message's thread. An ended one has nobody to speak for it.
    stood = {task["id"]: task for task in activity["own_tasks"]}
    own_tasks = [
        {
            **stood.get(task["id"], {**task, "leading": None}),
            "steps": durable.steps.get(task["id"], []),
            **(
                {"thread": durable.thread.subject_thread(task["source"]["subject"])}
                if source
                else {}
            ),
        }
        for task in durable.log.own_tasks
    ]
    return WorkState(
        durable,
        activity,
        workflows,
        activity["records"] + own_tasks,
        present,
        turn,
    )
