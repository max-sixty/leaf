"""The `leaf task` commands, the agent's work on a page: a task of its own
(`cmd_create`), updating a task's status (`cmd_status`: `running`, `waiting`,
`later`, `on_hold`, `done`, `failed`, `dropped`), and the plan (`cmd_plan`).
Each status but `running` is the state or outcome it writes (`records.tasks`).
`cmd_show` reads one task from the active revision. Each write activates
the saved source (`revisioning.activate_source`), then appends through the
append door (`event_contracts`).

What each record means, and what admission accepts of it, is `records.tasks`' and
`plans`'.
"""

from collections.abc import Sequence
from pathlib import Path

from leaf.agents.presence import read_work
from leaf.agents.thread import Activated, revision_advice, valid_source
from leaf.base.findings import Finding, Rejected, note
from leaf.base.harness import message_identity
from leaf.base.leases import contract_writer
from leaf.log.event_log import new_event_id, read_events
from leaf.records.event_contracts import append_admitted, append_all_admitted
from leaf.records.revision_activation import activate_checked_source
from leaf.records.revisioning import activate_source
from leaf.records.tasks import PAGE_SUBJECT, start_event, task_fields
from leaf.records.transaction import PageTransaction
from leaf.records.work import page_element, page_subject
from leaf.source.passages import collapse


@contract_writer
def cmd_create(
    page_dir: Path,
    subject: str,
    title: str,
    *,
    status: str = "waiting",
    text: str | None = None,
    gates: Sequence[str] | None = None,
) -> dict:
    """Create a task titled `title` on what `subject` names: a page widget, thread,
    any other element of the page by its id, or `page` for the page as a whole, in
    initial `status` (`waiting`, `running`, `later`, or `on_hold`, mirroring
    `cmd_status`); the `task` record.

    `text` is required for `running` (the status line; appends `task` and
    `start` atomically in the same transaction) and `on_hold` (`waiting_on`), and
    forbidden for `waiting` and `later`. `gates`, when non-empty, names widget
    questions (`widget:<id>`) gated off On Me until this task ends. A thread
    attachment supplies discussion context without making a reply complete the task."""
    with PageTransaction(page_dir) as page:
        activate_source(page_dir, transaction=page)
        named = (
            {"kind": "page"}
            if subject == PAGE_SUBJECT
            else page_subject(page_dir, page.events, subject)
            or page_element(page_dir, subject)
        )
        if named is None:
            raise Rejected(
                [
                    Finding(
                        "unknown-subject",
                        values={"subject": subject, "page": PAGE_SUBJECT},
                    )
                ]
            )
        state = None if status in {"waiting", "running"} else status
        task_event = {
            "kind": "task",
            "author": "agent",
            "subject": named,
            "title": collapse(title),
            **task_fields(state, None if status == "running" else text, gates),
        }
        if status == "running":
            assert text is not None
            task_id = new_event_id(page.events)
            task_event["id"] = task_id
            record, _ = append_all_admitted(
                page,
                [
                    task_event,
                    start_event(task_id, text, message_identity()),
                ],
            )
            return record
        record, _ = append_admitted(page, task_event)
        return record


def take_in_hand(page, item: str, text: str, identity: dict) -> dict:
    """Append the start taking `item` in hand with `text` as its line, written as
    `identity`, within `page`, an open `transaction.PageTransaction`; the record.

    The start names the turn the command acts in (`sessions.acting_turn`), whether
    or not its session holds the page yet, which ties it to the session's generation
    (`activity.start_holds`). A Claude Code subagent runs as its parent's session, so
    a worker's start is the main thread's.
    `leaf task status ... running` writes this explicit event. Addressed ephemeral replies
    carry their start on the message itself (`thread.post_reply`), and every
    start consumer reads either form through `tasks.start_reading`."""
    record, _ = append_admitted(page, start_event(item, text, identity))
    return record


def cmd_show(page_dir: Path, item: str) -> dict:
    """The same standing the page shows, for an update's task or an own task, even one
    opened in a reply."""
    # A transaction would require write access and could finish an activation.
    for record in read_work(page_dir, read_events(page_dir)).tasks:
        if record["id"] == item:
            return record
    raise Rejected([Finding("unknown-task", values={"task": item})])


@contract_writer
def cmd_status(
    page_dir: Path,
    item: str,
    status: str,
    text: str | None = None,
    *,
    following: dict | None = None,
    gates: Sequence[str] | None = None,
) -> dict:
    """Update `item` to `status`:

    - `running`: take an open task in hand with `text` as its line
      (`take_in_hand`, promoting a `later`/`on_hold` own task to `waiting`).
    - `waiting` / `later`: move an open own task to `waiting` or `later` (`task_status`),
      clearing any start or on-hold wait; `gates`, when given, replaces the widget
      questions gated off On Me while the task is open.
    - `on_hold`: park an open own task in `on_hold` with `text` as `waiting_on`
      and an optional `following` reference, clearing any start. `gates`, when
      given, replaces the widget questions gated off On Me.
    - `done` / `failed` / `dropped`: end an open own task (`task_status`), or — with
      `done` — settle the task a press on a page widget opened, with optional `text`
      as `detail`. `done` checks the saved source as a reply does, so it is refused
      while the source has an error, and says which threads an edit moved.
    """
    with PageTransaction(page_dir) as page:
        edited = None
        # A task can end before its page has a first save.
        if status == "done" and (page_dir / "index.html").is_file():
            events = page.events
            checked = valid_source(page_dir, events, "end a task")
            revision = activate_checked_source(page, checked).revision
            assert revision is not None
            edited = Activated(events, revision, checked)
        else:
            activate_source(page_dir, transaction=page)
        if status == "running":
            assert text is not None
            return take_in_hand(page, item, text, message_identity())
        record, _ = append_admitted(
            page,
            {
                "kind": "task_status",
                "author": "agent",
                "item": item,
                **task_fields(status, text, gates),
                **({"following": following} if following is not None else {}),
            },
        )
    if edited is not None:
        # Read apart from the page lease, as a reply's advice is.
        note(*revision_advice(page_dir, edited))
    return record


@contract_writer
def cmd_plan(page_dir: Path, steps: list) -> dict:
    """Write `steps` as the page's plan; the record. Each step written as `task` opens
    a task with that title on the page in state `later`, which the plan
    names by its id; the tasks and the plan land together or not at all
    (`append_all_admitted`)."""

    # A step naming an item too says two things, so it goes to the door as written,
    # as does a plan that isn't a list, and the door says what is wrong.
    def opens(step) -> bool:
        return (
            isinstance(step, dict)
            and isinstance(step.get("task"), str)
            and "item" not in step
        )

    def written(step, ids) -> dict:
        if opens(step):
            kept = {key: value for key, value in step.items() if key != "task"}
            return {**kept, "item": next(ids)}
        if isinstance(step, dict) and isinstance(step.get("title"), str):
            return {**step, "title": collapse(step["title"])}
        return step

    with PageTransaction(page_dir) as page:
        activate_source(page_dir, transaction=page)
        listed = steps if isinstance(steps, list) else []
        tasks: list[dict] = []
        for step in filter(opens, listed):
            tasks.append(
                {
                    "kind": "task",
                    "author": "agent",
                    "id": new_event_id([*page.events, *tasks]),
                    "subject": {"kind": "page"},
                    "title": collapse(step["task"]),
                    "state": "later",
                }
            )
        named = iter(task["id"] for task in tasks)
        plan = {
            "kind": "plan",
            "author": "agent",
            "steps": [written(step, named) for step in listed]
            if isinstance(steps, list)
            else steps,
        }
        *_, record = append_all_admitted(page, [*tasks, plan])
        return record
