"""The `leaf task` commands, the agent's work on a page: a task of its own
(`cmd_create`) and updating a task's status (`cmd_status`: `running`, `waiting`,
`later`, `on_hold`, `done`, `failed`, `dropped`).
Each status but `running` is the state or outcome it writes (`records.tasks`).
`cmd_show` reads one task from the active revision. Each write activates
the saved source (`revisioning.activated_page`), then appends through the
append door (`event_contracts`).

What each record means, and what admission accepts of it, is `records.tasks`' and
`goals`'.
"""

from collections.abc import Sequence
from pathlib import Path

from leaf.agents.presence import read_work
from leaf.base.event_reader import read_events
from leaf.base.findings import Finding, Rejected
from leaf.base.harness import message_identity
from leaf.base.leases import contract_writer
from leaf.log.event_log import new_event_id
from leaf.records.event_contracts import append_admitted, append_all_admitted
from leaf.records.revisioning import activated_page
from leaf.records.tasks import PAGE_SUBJECT, start_event, task_fields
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
    parent: str | None = None,
) -> dict:
    """Create a task titled `title` on what `subject` names: a page widget, thread,
    any other element of the page by its id, or `page` for the page as a whole, in
    initial `status` (`waiting`, `running`, `later`, or `on_hold`, mirroring
    `cmd_status`); the `task` record.

    `text` is required for `running` (the status line; appends `task` and
    `start` atomically in the same transaction) and `on_hold` (`waiting_on`), and
    forbidden for `waiting` and `later`. `gates`, when non-empty, names widget
    questions (`widget:<id>`) gated out of Questions until this task ends. `parent`
    names the own task this one is a step of (`goals`). A thread attachment supplies
    discussion context without making a reply complete the task."""
    with activated_page(page_dir) as (page, _activation):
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
            **({"parent_task": parent} if parent is not None else {}),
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
      (`take_in_hand`, promoting a `later`/`on_hold` own task to `waiting`);
      `gates`, when given, replaces the widget questions gated out of Questions by
      appending `task_status` and `start` in one transaction.
    - `waiting` / `later`: move an open own task to `waiting` or `later` (`task_status`),
      clearing any start or on-hold wait; `gates`, when given, replaces the widget
      questions gated out of Questions while the task is open.
    - `on_hold`: park an open own task in `on_hold` with `text` as `waiting_on`
      and an optional `following` reference, clearing any start. `gates`, when
      given, replaces the widget questions gated out of Questions.
    - `done` / `failed` / `dropped`: end an open own task (`task_status`), or — with
      `done` — settle the task a press on a page widget opened, with optional `text`
      as `detail`.
    """
    with activated_page(page_dir) as (page, _activation):
        if status == "running":
            assert text is not None
            if gates:
                _, record = append_all_admitted(
                    page,
                    [
                        {
                            "kind": "task_status",
                            "author": "agent",
                            "item": item,
                            **task_fields("waiting", None, gates),
                        },
                        start_event(item, text, message_identity()),
                    ],
                )
                return record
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
        return record
