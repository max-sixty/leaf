"""Put a checked source live as the page's next revision, under the page transaction
its caller holds (`activate_checked_source`, `activate_checked_event`).

One event does it: the reply or `version` event that brings the revision, or an
`activation` where a read finds the source changed. It names the revision's files, which
are durable before it is appended (`revision_artifact.store_artifact`), and records
everything the revision changes: what the one it replaces held that it doesn't
(`replaced_revisions.replaced`), the ids it marks `restated`, in `moved` where each
open thread whose words it dropped now stands, and in `undrawn` the drawings whose
element it changed. So the log holds a revision with all of
that or not at all, and the last such event names the live page. A refused reply or
stamp appends nothing, its revision included.

A thread moves to the section that survives its passage, or is detached. A reply that
moves its thread itself (`--quote`/`--element`/`--part`/`--detach`) takes precedence:
the moves are read against the log with the event and those that follow it, because a
stamp can also reopen a thread by retracting the action that settled it.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, NamedTuple

from leaf.base.files import latest_revision
from leaf.log.projection import page_reading
from leaf.log.replaced_revisions import replaced
from leaf.records.authored_checks.source_history import revision_moves, undrawn
from leaf.records.event_contracts import (
    OpenTransaction,
    admitted_events,
    append_all_admitted,
)
from leaf.records.page_view import CandidatePageView
from leaf.source.revision_artifact import (
    adopt_reading,
    artifact_name,
    read_revision,
    store_artifact,
)

if TYPE_CHECKING:
    from pathlib import Path

    from leaf.records.authored_checks.source import SourceCheck

# The event of a revision no reply or stamp brings.
_READ = {"kind": "activation", "author": "page"}


class Activation(NamedTuple):
    revision: int | None
    error: str | None
    created: bool


def planned_activation(page_dir: Path, checked: SourceCheck) -> Activation:
    """What activating `checked` answers, where its files can be stored."""
    if checked.errors:
        return Activation(
            latest_revision(page_dir), "; ".join(map(str, checked.errors)), False
        )
    return Activation(checked.revision.candidate, None, not checked.revision.unchanged)


def _replacement(page_dir: Path, events: list, checked: SourceCheck) -> dict:
    """What the event naming `checked`'s revision records of the live revision it
    replaces, read on `events`; nothing where none is live: `replaced`
    (`replaced_revisions`), and `restated`, the ids the new revision marks rewritten
    and the replaced one doesn't (`$restated`), which take back the decisions resting
    on them whichever command activates the revision. A first revision has no decision
    to take back."""
    active = checked.revision.active
    if not active:
        return {}
    previous = page_reading(read_revision(page_dir, active), events, active)
    restated = sorted(checked.reading.document.restated - previous.document.restated)
    return {
        "replaced": replaced(previous, checked.reading),
        **({"restated": restated} if restated else {}),
    }


def _records(
    page_dir: Path,
    log: list,
    checked: SourceCheck,
    name: str,
    event: dict,
    follow: Sequence[dict],
) -> list[dict]:
    """The admitted records that put `checked`'s revision live as `name`: `event`, which
    brings it, and those that follow."""
    revision = checked.revision.candidate
    first, *rest = admitted_events(
        CandidatePageView(page_dir, revision, checked.reading),
        log,
        [
            {
                **event,
                "revision": revision,
                "activation": name,
                **_replacement(page_dir, log, checked),
            },
            *follow,
        ],
    )
    read = page_dir, [*log, first, *rest], checked.reading, checked.revision
    if moved := revision_moves(*read):
        first = {**first, "moved": moved}
    if ended := undrawn(*read):
        first = {**first, "undrawn": ended}
    return [first, *rest]


def prospective_activation(
    page_dir: Path, events: list, checked: SourceCheck
) -> dict | None:
    """The `activation` that putting `checked`'s new revision live would append to
    `events`, for a reading that shows the candidate as live; None where it is the live
    revision already."""
    if checked.revision.unchanged:
        return None
    assert checked.artifact is not None
    name = artifact_name(checked.revision.candidate, checked.artifact)
    return _records(page_dir, events, checked, name, _READ, ())[0]


def activate_checked_source(page: OpenTransaction, checked: SourceCheck) -> Activation:
    """Activate inputs checked under this same transaction and preserve every quote."""
    return _activate(page, checked, _READ)[0]


def activate_checked_event(
    page: OpenTransaction,
    checked: SourceCheck,
    event: dict,
    *,
    follow: Sequence[dict] = (),
) -> dict:
    """Activate checked inputs and their required reply or `version` event (plus any
    atomic follow-up events such as `resolve` or `start`) as one transition."""
    activation, accepted = _activate(page, checked, event, follow)
    if accepted is None:
        accepted, *_ = append_all_admitted(
            page, [{**event, "revision": activation.revision}, *follow]
        )
    return accepted


def _activate(
    page: OpenTransaction,
    checked: SourceCheck,
    event: dict,
    follow: Sequence[dict] = (),
) -> tuple[Activation, dict | None]:
    """The activation of `checked`, and the record of `event` where it put a revision
    live, as it does where the source is no longer the live one."""
    activation = planned_activation(page.page_dir, checked)
    if not activation.created:
        return activation, None
    assert checked.artifact is not None
    name = artifact_name(checked.revision.candidate, checked.artifact)
    records = _records(page.page_dir, page.events, checked, name, event, follow)
    store_artifact(page.page_dir, name, checked.artifact)
    accepted, *_ = page._append_records(records)
    adopt_reading(page.page_dir, checked.revision.candidate, checked.reading)
    return activation, accepted
