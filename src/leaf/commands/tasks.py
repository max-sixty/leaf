"""The `leaf task` commands, the agent's writes about its own work: a to-do
(`cmd_create`), updating an item's status (`cmd_status`: `running`, `active`,
`later`, `on-hold`, `done`, `failed`, `dropped`), and the plan (`cmd_plan`).
Each activates the page's saved source (`revisioning.activate_source`), then appends
through the append door (`event_contracts`).

What each record means, and what admission accepts of it, is `todos`' and `plans`'.
"""

from collections.abc import Sequence
from pathlib import Path

from leaf.agents.thread import agent_title
from leaf.base.findings import Finding, Rejected, note
from leaf.base.harness import message_identity
from leaf.base.leases import contract_writer
from leaf.log.event_log import new_event_id
from leaf.records.event_contracts import append_admitted, append_all_admitted
from leaf.records.plans import skipped_levels
from leaf.records.revisioning import activate_source
from leaf.records.todos import PAGE_SUBJECT, start_event
from leaf.records.transaction import PageTransaction
from leaf.records.work import page_element, page_subject
from leaf.source.passages import fitted
from leaf.source.registry.kernel import wait_limit


@contract_writer
def cmd_create(
    page_dir: Path,
    subject: str,
    title: str,
    *,
    status: str = "active",
    text: str | None = None,
    gates: Sequence[str] | None = None,
) -> dict:
    """Create a to-do titled `title` on what `subject` names: a page widget, thread,
    any other element of the page by its id, or `page` for the page as a whole, in
    initial `status` (`active`, `running`, `later`, or `on-hold`, mirroring
    `cmd_status`); the `todo` record.

    `text` is required for `running` (the working status line; appends `todo` and
    `start` atomically in the same transaction) and `on-hold` (`waiting_on`, fitted to
    `wait_limit`), and forbidden for `active` and `later`. `gates`, when non-empty,
    names widget obligations (`widget:<id>`) gated off On Me until this to-do ends.
    A thread attachment supplies discussion context without making a reply complete
    the task. A long title or wait is fitted (`thread.agent_title`, `passages.fitted`)."""
    if status not in {"active", "running", "later", "on-hold"}:
        raise ValueError(f"unknown status {status!r}")
    if status in {"running", "on-hold"} and text is None:
        raise ValueError(f"status {status!r} requires text")
    if status in {"active", "later"} and text is not None:
        raise ValueError(f"status {status!r} does not take text")
    durable_state = (
        "later" if status == "later" else ("on_hold" if status == "on-hold" else None)
    )
    gated_ids = list(gates) if gates else None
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
        todo_event = {
            "kind": "todo",
            "author": "agent",
            "subject": named,
            "title": agent_title(title),
            **({"state": durable_state} if durable_state is not None else {}),
            **(
                {"waiting_on": fitted(text, wait_limit())}
                if status == "on-hold" and text is not None
                else {}
            ),
            **({"gates": gated_ids} if gated_ids else {}),
        }
        if status == "running":
            assert text is not None
            todo_id = new_event_id(page.events)
            todo_event["id"] = todo_id
            record, _ = append_all_admitted(
                page,
                [
                    todo_event,
                    start_event(page.claim, todo_id, text, message_identity()),
                ],
            )
            return record
        record, _ = append_admitted(page, todo_event)
        return record


def take_in_hand(page, item: str, text: str, identity: dict) -> dict:
    """Append the start taking `item` in hand with `text` as its line, written as
    `identity`, within `page`, an open `transaction.PageTransaction`; the record.

    The start names the turn the command acts in when the posting session holds the
    page (`sessions.acting_turn`): the claimant's. That is what lets the turn end over the
    update it started, and what ends the start's hold once that turn has ended and no
    background work of the session carries it on (`activity.start_holds`). Another
    session's start names none. A Claude Code subagent runs as its
    parent's session, so a worker's start is the main thread's.
    `leaf task status ... running` writes this explicit event. Addressed ephemeral replies
    carry their start on the message itself (`thread.post_reply`), and every
    start consumer reads either form through `todos.start_reading`. A start on a page
    declared `closed` reopens it (`activity.declaration`)."""
    record, _ = append_admitted(page, start_event(page.claim, item, text, identity))
    return record


@contract_writer
def cmd_status(
    page_dir: Path,
    item: str,
    status: str,
    text: str | None = None,
    *,
    gates: Sequence[str] | None = None,
) -> dict:
    """Update `item` to `status`:

    - `running`: take an owed update or open to-do in hand with `text` as its line
      (`take_in_hand`, promoting `later`/`on_hold` to-dos to `waiting`).
    - `active` / `later`: move an open to-do to `waiting` or `later` (`task_status`),
      clearing any active start or on-hold wait; `gates`, when given, replaces the
      widget obligations gated off On Me while the to-do is open.
    - `on-hold`: park an open to-do in `on_hold` with `text` as `waiting_on`,
      clearing any active start; `gates`, when given, replaces the widget obligations
      gated off On Me.
    - `done` / `failed` / `dropped`: end an open to-do (`task_status`), or — with
      `done` — settle an owed page action, with optional `text` as `detail`.
    """
    gated_ids = list(gates) if gates else None
    if gated_ids is not None and status not in {"active", "later", "on-hold"}:
        raise ValueError(f"status {status!r} does not take gates")
    target = item.removeprefix("update:")
    with PageTransaction(page_dir) as page:
        activate_source(page_dir, transaction=page)
        if status == "running":
            if text is None:
                raise ValueError("status 'running' requires text")
            return take_in_hand(page, target, text, message_identity())
        if status in {"active", "later"}:
            if text is not None:
                raise ValueError(f"status {status!r} does not take text")
            record, _ = append_admitted(
                page,
                {
                    "kind": "task_status",
                    "author": "agent",
                    "item": target,
                    "state": "waiting" if status == "active" else "later",
                    **({"gates": gated_ids} if gated_ids is not None else {}),
                },
            )
            return record
        if status == "on-hold":
            if text is None:
                raise ValueError("status 'on-hold' requires text")
            record, _ = append_admitted(
                page,
                {
                    "kind": "task_status",
                    "author": "agent",
                    "item": target,
                    "state": "on_hold",
                    "waiting_on": fitted(text, wait_limit()),
                    **({"gates": gated_ids} if gated_ids is not None else {}),
                },
            )
            return record
        if status in {"done", "failed", "dropped"}:
            record, _ = append_admitted(
                page,
                {
                    "kind": "task_status",
                    "author": "agent",
                    "item": target,
                    "state": status,
                    **({"detail": text} if text is not None else {}),
                },
            )
            return record
        raise ValueError(f"unknown status {status!r}")


@contract_writer
def cmd_plan(page_dir: Path, steps: list) -> dict:
    """Write `steps` as the page's plan; the record. Each step written as `todo` opens
    a to-do with that title on the page in state `later`, which the plan
    names by its id; the to-dos and the plan land together or not at all
    (`append_all_admitted`). A long title is fitted (`thread.agent_title`), and a step
    that skips a level is noted (`plans.skipped_levels`)."""

    # A step naming an item too says two things, so it goes to the door as written,
    # as does a plan that isn't a list, and the door says what is wrong.
    def opens(step) -> bool:
        return (
            isinstance(step, dict)
            and isinstance(step.get("todo"), str)
            and "item" not in step
        )

    def written(step, ids) -> dict:
        if opens(step):
            kept = {key: value for key, value in step.items() if key != "todo"}
            return {**kept, "item": next(ids)}
        if isinstance(step, dict) and isinstance(step.get("title"), str):
            return {**step, "title": agent_title(step["title"])}
        return step

    with PageTransaction(page_dir) as page:
        activate_source(page_dir, transaction=page)
        listed = steps if isinstance(steps, list) else []
        todos: list[dict] = []
        for step in filter(opens, listed):
            todos.append(
                {
                    "kind": "todo",
                    "author": "agent",
                    "id": new_event_id([*page.events, *todos]),
                    "subject": {"kind": "page"},
                    "title": agent_title(step["todo"]),
                    "state": "later",
                }
            )
        named = iter(todo["id"] for todo in todos)
        plan = {
            "kind": "plan",
            "author": "agent",
            "steps": [written(step, named) for step in listed]
            if isinstance(steps, list)
            else steps,
        }
        *_, record = append_all_admitted(page, [*todos, plan])
        note(*skipped_levels(record["steps"]))
        return record
