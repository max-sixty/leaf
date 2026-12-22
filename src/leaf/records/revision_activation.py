"""Activate a checked source as the page's next revision, under the page transaction
its caller holds (`activate_checked_source`, `activate_checked_event`).

One event puts a revision live: the reply or `version` event that brings it, or an
`activation` where a read finds the source changed. It names the revision's files, which
are durable before it is appended (`revision_artifact.store_artifact`), and records
everything the revision changes: what the one it replaces held that it doesn't
(`replaced_revisions.replaced`), the ids it marks `restated`, and in `moved` where each
open thread whose words it dropped now stands. So the log holds a revision with all of
that or not at all, and the last such event is the live page.

A thread moves to the section that survives its passage, or is detached. A reply that
moves its thread itself (`--quote`/`--element`/`--part`/`--detach`) takes precedence:
the moves are read against the log with the event and those that follow it, because a
stamp can reopen a thread by retracting the action that settled it.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, NamedTuple

from leaf.base.files import latest_revision
from leaf.base.state import now_iso
from leaf.log.projection import page_reading
from leaf.log.replaced_revisions import replaced
from leaf.records.authored_checks.source_history import revision_reanchors
from leaf.records.event_contracts import (
    OpenTransaction,
    admitted_all,
    append_all_admitted,
)
from leaf.records.page_view import CandidatePageView
from leaf.source.capture_refusals import capture_finding
from leaf.source.revision_artifact import adopt_reading, artifact_name, store_artifact

if TYPE_CHECKING:
    from pathlib import Path

    from leaf.records.authored_checks.source import SourceCheck


class Activation(NamedTuple):
    revision: int | None
    error: str | None
    created: bool


def planned_activation(page_dir: Path, checked: SourceCheck) -> Activation:
    """Read the candidate revision without activating any artifact or transitions."""
    active = latest_revision(page_dir)
    if checked.errors:
        return Activation(active, "; ".join(map(str, checked.errors)), False)
    return Activation(checked.revision.candidate, None, not checked.revision.unchanged)


def replacement(events: list, checked: SourceCheck) -> dict:
    """What the event naming `checked`'s revision records of the live revision it
    replaces, read on `events`; nothing where none is live: `replaced`
    (`replaced_revisions`), and `restated`, the ids the new revision marks rewritten
    (`$restated`), which take back the decisions resting on them whichever command
    activates the revision. A first revision has no decision to take back."""
    if not checked.revision.active:
        return {}
    previous = page_reading(checked.revision.previous, events, checked.revision.active)
    restated = sorted(checked.reading.document.restated)
    return {
        "replaced": replaced(previous, checked.reading),
        **({"restated": restated} if restated else {}),
    }


def _records(page_dir: Path, events: list, checked, event, follow) -> list[dict]:
    """The admitted records that put `checked`'s new revision live, `event` first."""
    revision = checked.revision.candidate
    name = artifact_name(revision, checked.artifact)
    first, *rest = admitted_all(
        CandidatePageView(page_dir, revision, checked.reading, name),
        events,
        [
            {
                **event,
                "revision": revision,
                "activation": name,
                **replacement(events, checked),
            },
            *follow,
        ],
    )
    moved, _advice = revision_reanchors(
        [*events, first, *rest],
        checked.reading,
        checked.revision,
        candidate_revision=revision,
    )
    return [{**first, **({"moved": moved} if moved else {})}, *rest]


_READ = {"kind": "activation", "author": "page"}


def prospective_activation(
    page_dir: Path, events: list, checked: SourceCheck
) -> dict | None:
    """The `activation` that putting `checked`'s new revision live would append to
    `events`, admitted as that append admits it, for a reading that shows the
    candidate as live; None where it is the live revision."""
    if checked.revision.unchanged:
        return None
    [record] = _records(page_dir, events, checked, _READ, ())
    return {"ts": now_iso(), **record}


def _activate_checked(page, checked, event=None, *, follow: Sequence[dict] = ()):
    activation = planned_activation(page.page_dir, checked)
    if activation.error:
        return activation, None
    if not activation.created:
        if event is None:
            return activation, None
        event = {**event, "revision": activation.revision}
        return activation, append_all_admitted(page, [event, *follow])[0]
    records = _records(page.page_dir, page.events, checked, event or _READ, follow)
    try:
        store_artifact(page.page_dir, activation.revision, checked.artifact)
    except OSError as error:
        unstored = capture_finding("revision-unstored", error=str(error.strerror))
        return (
            Activation(latest_revision(page.page_dir), str(unstored), False),
            None,
        )
    accepted, *_ = page._append_records(records)
    adopt_reading(page.page_dir, activation.revision, checked.reading)
    return activation, accepted


def activate_checked_source(page: OpenTransaction, checked: SourceCheck) -> Activation:
    """Activate inputs checked under this same transaction and preserve every quote."""
    return _activate_checked(page, checked)[0]


def activate_checked_event(
    page: OpenTransaction,
    checked: SourceCheck,
    event: dict,
    *,
    follow: Sequence[dict] = (),
) -> dict:
    """Activate checked inputs and their required reply or `version` event (plus any
    atomic follow-up events such as `resolve` or `start`) as one transition."""
    activation, accepted = _activate_checked(page, checked, event, follow=follow)
    if activation.error:
        raise ValueError(activation.error)
    return accepted
